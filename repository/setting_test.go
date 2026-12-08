package repository

import (
	"encoding/json"
	"errors"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm"
)

func partialSettingsDatabase(t *testing.T, settings model.Settings) *gorm.DB {
	t.Helper()
	database,err := gorm.Open(dialector("sqlite",filepath.Join(t.TempDir(),"settings.db")+"?_txlock=immediate"),&gorm.Config{})
	if err != nil { t.Fatal(err) }
	connection,err := database.DB(); if err != nil { t.Fatal(err) }; t.Cleanup(func(){ _ = connection.Close() })
	if err := database.AutoMigrate(&model.Setting{}); err != nil { t.Fatal(err) }
	for key,value := range map[model.SettingKey]any{model.SettingKeyPublic:settings.Public,model.SettingKeyPrivate:settings.Private} {
		encoded,err := json.Marshal(value); if err != nil { t.Fatal(err) }
		if err := database.Create(&model.Setting{Key:key,Value:encoded}).Error; err != nil { t.Fatal(err) }
	}
	return database
}

func storedSettings(t *testing.T, database *gorm.DB) model.Settings {
	t.Helper()
	var rows []model.Setting; if err := database.Find(&rows).Error; err != nil { t.Fatal(err) }
	var result model.Settings
	for _,row := range rows {
		var target any = &result.Private; if row.Key == model.SettingKeyPublic { target = &result.Public }
		if err := json.Unmarshal(row.Value,target); err != nil { t.Fatal(err) }
	}
	return result
}

func TestGatewayPartialSavePreservesOtherSettingsAndRejectsStaleCatalog(t *testing.T) {
	expected := model.GatewaySettings{BaseURL:"https://old.example.invalid",APIKey:"old-test-key"}
	// These unrelated settings were saved after a slow gateway synchronization began.
	latest := model.Settings{Private:model.PrivateSetting{Gateway:expected,Channels:[]model.ModelChannel{{ID:"channel",APIKey:"new-channel-key"}},Storage:model.PrivateStorageSetting{Mode:"r2",Providers:[]model.StorageProvider{{ID:"r2",SecretAccessKey:"new-storage-secret"}}}},Public:model.PublicSetting{Storage:model.PublicStorageSetting{Mode:"r2"}}}
	database := partialSettingsDatabase(t,latest)
	next := model.GatewaySettings{BaseURL:"https://new.example.invalid",APIKey:"new-test-key"}
	if err := saveGatewaySettings(database,expected,next,"gateway-save"); err != nil { t.Fatal(err) }
	want := latest; want.Private.Gateway = next
	if got := storedSettings(t,database); !reflect.DeepEqual(got,want) { t.Fatalf("partial gateway save replaced unrelated settings: %+v",got) }
	if err := saveGatewaySettings(database,expected,expected,"stale-sync"); !errors.Is(err,ErrGatewaySettingsChanged) { t.Fatalf("stale synchronization accepted: %v",err) }
	if got := storedSettings(t,database); !reflect.DeepEqual(got,want) { t.Fatal("stale synchronization changed stored settings") }
}

func TestStorageCapacitySaveUsesCurrentLimitAndPreservesConcurrentConfiguration(t *testing.T) {
	expected := model.StorageProvider{ID:"r2",Type:"s3",Endpoint:"https://storage.example.invalid",Bucket:"media",AccessKeyID:"old-test-key",SecretAccessKey:"old-test-secret",Enabled:true}
	current := expected; current.Name,current.AccessKeyID,current.SecretAccessKey = "renamed","rotated-test-key","rotated-test-secret"
	other := model.StorageProvider{ID:"other",Type:"s3",Bucket:"other",Enabled:true}
	latest := model.Settings{Private:model.PrivateSetting{Gateway:model.GatewaySettings{APIKey:"new-model-key"},Storage:model.PrivateStorageSetting{Mode:"r2",CapacityLimitBytes:15,Providers:[]model.StorageProvider{other,current}}},Public:model.PublicSetting{Storage:model.PublicStorageSetting{Mode:"r2"}}}
	database := partialSettingsDatabase(t,latest)
	provider,limit,err := saveStorageProviderCapacity(database,expected,20,"same-time",100)
	if err != nil || limit != 15 || !provider.CapacityExceeded || provider.Enabled { t.Fatalf("current limit was ignored: %+v limit=%d err=%v",provider,limit,err) }
	want := latest; want.Private.Storage.Providers = append([]model.StorageProvider{},latest.Private.Storage.Providers...)
	want.Private.Storage.Providers[1] = provider
	if got := storedSettings(t,database); !reflect.DeepEqual(got,want) { t.Fatal("capacity save replaced credentials, provider order, gateway or public settings") }
	if _,_,err := saveStorageProviderCapacity(database,expected,5,"same-time",100); !errors.Is(err,ErrStorageProviderChanged) { t.Fatalf("older capacity snapshot replaced newer statistics: %v",err) }
	// Even equal timestamp strings must not let an older result overwrite a different capacity.
	if _,_,err := saveStorageProviderCapacity(database,provider,21,"same-time",100); err != nil { t.Fatal(err) }
	if _,_,err := saveStorageProviderCapacity(database,provider,22,"same-time",100); !errors.Is(err,ErrStorageProviderChanged) { t.Fatalf("equal timestamps bypassed capacity comparison: %v",err) }
}

func TestStorageCapacityRejectsChangedDestinationsAndKeepsAdminDisabled(t *testing.T) {
	expected := model.StorageProvider{ID:"r2",Type:"s3",Endpoint:"https://storage.example.invalid",Bucket:"media",Enabled:true}
	for _,change := range []string{"removed","endpoint","bucket","webdav-path","webdav-user","disabled"} {
		t.Run(change,func(t *testing.T){
			current := expected
			switch change { case "endpoint": current.Endpoint="https://different.example.invalid"; case "bucket": current.Bucket="other"; case "webdav-path": current.PathPrefix="other"; case "webdav-user": current.Username="other"; case "disabled": current.Enabled=false }
			providers := []model.StorageProvider{current}; if change == "removed" { providers=nil }
			initial := model.Settings{Private:model.PrivateSetting{Storage:model.PrivateStorageSetting{CapacityLimitBytes:100,Providers:providers}}}
			database := partialSettingsDatabase(t,initial)
			provider,_,err := saveStorageProviderCapacity(database,expected,10,"checked",100)
			if change == "disabled" {
				if err != nil || provider.Enabled || provider.CapacityExceeded { t.Fatalf("capacity check reenabled an admin-disabled provider: %+v %v",provider,err) }
			} else {
				if !errors.Is(err,ErrStorageProviderChanged) { t.Fatalf("changed destination accepted: %v",err) }
				if got := storedSettings(t,database); !reflect.DeepEqual(got,initial) { t.Fatal("rejected measurement modified settings") }
			}
		})
	}
}
