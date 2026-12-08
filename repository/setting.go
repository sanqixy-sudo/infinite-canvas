package repository

import (
	"bytes"
	"encoding/json"
	"errors"

	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrGatewaySettingsChanged = errors.New("模型配置已更新，请刷新后重试")
var ErrStorageProviderChanged = errors.New("存储配置或容量统计已更新，请重新统计")

// Rendering locks this same row before registering an upload or its resulting file.
func lockPrivateSettings(tx *gorm.DB) (model.PrivateSetting, error) {
	row := model.Setting{Key: model.SettingKeyPrivate, Value: json.RawMessage(`{}`)}
	if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&row).Error; err != nil {
		return model.PrivateSetting{}, err
	}
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where(map[string]any{"key": model.SettingKeyPrivate}).First(&row).Error; err != nil {
		return model.PrivateSetting{}, err
	}
	var settings model.PrivateSetting
	err := json.Unmarshal(row.Value, &settings)
	return settings, err
}

func protectStorageDestinations(tx *gorm.DB, saved, incoming model.PrivateStorageSetting) error {
	for _, old := range saved.Providers {
		unchanged := false
		for _, next := range incoming.Providers {
			if model.ProductionRenderProviderIdentity(old, "") == model.ProductionRenderProviderIdentity(next, "") {
				unchanged = true
				break
			}
		}
		if unchanged {
			continue
		}
		var files, uploads int64
		if err := tx.Model(&model.StorageObject{}).Where("provider_id = ? AND (delete_completed_at = '' OR delete_completed_at IS NULL)", old.ID).Count(&files).Error; err != nil {
			return err
		}
		// A tombstone for a previous destination must not block restoring that destination.
		if err := tx.Model(&model.ProductionRenderUpload{}).Where("provider_id = ? AND provider_identity = ? AND state IN ?", old.ID, model.ProductionRenderProviderIdentity(old, ""), []string{"pending", "cleaning"}).Count(&uploads).Error; err != nil {
			return err
		}
		if files > 0 || uploads > 0 {
			return errors.New("该存储仍有文件或未完成的成片上传，请保留地址和存储桶；可以停用上传或更新凭据")
		}
	}
	return nil
}

// GetSettings 返回 public 和 private 两行配置。
func GetSettings() (model.Settings, error) {
	db, err := DB()
	if err != nil {
		return model.Settings{}, err
	}
	var items []model.Setting
	if err := db.Find(&items).Error; err != nil {
		return model.Settings{}, err
	}
	result := model.Settings{}
	for _, item := range items {
		if item.Key == model.SettingKeyPrivate {
			_ = json.Unmarshal(item.Value, &result.Private)
		} else if item.Key == model.SettingKeyPublic {
			_ = json.Unmarshal(item.Value, &result.Public)
		}
	}
	return result, nil
}

// SaveSettings 保存 public 和 private 两行配置。
func SaveSettings(settings model.Settings, now string) (model.Settings, error) {
	return saveSettings(settings,now,false)
}

func SaveGeneralSettings(settings model.Settings, now string) (model.Settings,error) {
	return saveSettings(settings,now,true)
}

func saveSettings(settings model.Settings, now string, preserveModels bool) (model.Settings, error) {
	db, err := DB()
	if err != nil {
		return settings, err
	}
	err = db.Transaction(func(tx *gorm.DB) error {
		saved, err := lockPrivateSettings(tx)
		if err != nil {
			return err
		}
		if err := protectStorageDestinations(tx, saved.Storage, settings.Private.Storage); err != nil {
			return err
		}
		if preserveModels { settings.Private.ModelAccess=saved.ModelAccess;channels:=[]model.ModelChannel{};for _,ch:=range settings.Private.Channels{if model.IsWorkflowChannelProtocol(ch.Protocol){channels=append(channels,ch)}};for _,ch:=range saved.Channels{if !model.IsWorkflowChannelProtocol(ch.Protocol){channels=append(channels,ch)}};settings.Private.Channels=channels;settings.Private.Gateway=saved.Gateway }
		publicValue, _ := json.Marshal(settings.Public)
		privateValue, _ := json.Marshal(settings.Private)
		items := []model.Setting{
			{Key: model.SettingKeyPublic, Value: publicValue, CreatedAt: now, UpdatedAt: now},
			{Key: model.SettingKeyPrivate, Value: privateValue, CreatedAt: now, UpdatedAt: now},
		}
		return tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "key"}},
			DoUpdates: clause.AssignmentColumns([]string{"value", "updated_at"}),
		}).Create(&items).Error
	})
	return settings, err
}

func SaveModelAccess(expected string, next model.ModelAccessConfig, stamp string) error {
	database,err:=DB();if err!=nil{return err}
	return database.Transaction(func(tx *gorm.DB)error{
		settings,err:=lockPrivateSettings(tx);if err!=nil{return err}
		if settings.ModelAccess.Revision!=expected{return ErrGatewaySettingsChanged}
		channels:=append([]model.ModelChannel{},next.Channels...);for _,ch:=range settings.Channels{if model.IsWorkflowChannelProtocol(ch.Protocol){channels=append(channels,ch)}}
		settings.ModelAccess,settings.Channels=next.ModelAccessSetting,channels
		return savePrivateSettings(tx,settings,stamp)
	})
}

func savePrivateSettings(tx *gorm.DB, settings model.PrivateSetting, stamp string) error {
	value, err := json.Marshal(settings)
	if err != nil { return err }
	return tx.Model(&model.Setting{}).Where(map[string]any{"key":model.SettingKeyPrivate}).Updates(map[string]any{"value":json.RawMessage(value),"updated_at":stamp}).Error
}

// Gateway edits never write a stale copy of storage, channels, auth, or public settings.
func SaveGatewaySettings(expected, next model.GatewaySettings, stamp string) error {
	database, err := DB(); if err != nil { return err }
	return saveGatewaySettings(database, expected, next, stamp)
}

func saveGatewaySettings(database *gorm.DB, expected, next model.GatewaySettings, stamp string) error {
	return database.Transaction(func(tx *gorm.DB) error {
		settings, err := lockPrivateSettings(tx); if err != nil { return err }
		before, err := json.Marshal(expected); if err != nil { return err }
		current, err := json.Marshal(settings.Gateway); if err != nil { return err }
		if !bytes.Equal(before,current) { return ErrGatewaySettingsChanged }
		settings.Gateway = next
		return savePrivateSettings(tx,settings,stamp)
	})
}

func SaveStorageProviderCapacity(expected model.StorageProvider, used int64, checkedAt string, defaultLimit int64) (model.StorageProvider, int64, error) {
	database, err := DB(); if err != nil { return model.StorageProvider{},0,err }
	return saveStorageProviderCapacity(database,expected,used,checkedAt,defaultLimit)
}

func saveStorageProviderCapacity(database *gorm.DB, expected model.StorageProvider, used int64, checkedAt string, defaultLimit int64) (model.StorageProvider, int64, error) {
	var provider model.StorageProvider
	var limit int64
	if used < 0 || checkedAt == "" || defaultLimit <= 0 { return provider,limit,errors.New("容量统计无效") }
	err := database.Transaction(func(tx *gorm.DB) error {
		settings, err := lockPrivateSettings(tx); if err != nil { return err }
		for i,current := range settings.Storage.Providers {
			if current.ID != expected.ID { continue }
			if model.ProductionRenderProviderIdentity(current,"") != model.ProductionRenderProviderIdentity(expected,"") || current.PathPrefix != expected.PathPrefix || current.Username != expected.Username || current.CapacityCheckedAt != expected.CapacityCheckedAt || current.CapacityBytes != expected.CapacityBytes || current.CapacityExceeded != expected.CapacityExceeded { return ErrStorageProviderChanged }
			limit = settings.Storage.CapacityLimitBytes; if limit <= 0 { limit = defaultLimit }
			current.CapacityBytes,current.CapacityCheckedAt,current.CapacityExceeded = used,checkedAt,used >= limit
			if current.CapacityExceeded { current.Enabled = false }
			settings.Storage.Providers[i],provider = current,current
			return savePrivateSettings(tx,settings,checkedAt)
		}
		return ErrStorageProviderChanged
	})
	return provider,limit,err
}
