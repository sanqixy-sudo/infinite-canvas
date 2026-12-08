package repository

import (
	"errors"
	"strings"

	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrImageTaskConflict = errors.New("任务标识已被使用，请保留原任务或新建一次生成")

func SaveCanvasImageTask(task model.CanvasImageTask, storageIDs ...string) (model.CanvasImageTask, error) {
	db, err := DB()
	if err != nil {
		return task, err
	}
	err = withUserStorageLock(db, task.UserID, storageIDs, func(tx *gorm.DB) error {
		if err := rejectProductionTaskReplay(tx, task.UserID, task.ID); err != nil { return err }
		insert := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&task)
		if insert.Error != nil { return insert.Error }
		if insert.RowsAffected == 0 { return ErrImageTaskConflict }
		return captureProductionTask(tx, &task, true)
	})
	return task, err
}

func UpdateCanvasImageTask(task model.CanvasImageTask, storageIDs ...string) (model.CanvasImageTask, error) {
	db, err := DB()
	if err != nil {
		return task, err
	}

	err = withUserStorageLock(db, task.UserID, storageIDs, func(tx *gorm.DB) error {
		result := tx.Model(&model.CanvasImageTask{}).
			Where("user_id = ? AND id = ? AND status <> ?", task.UserID, task.ID, "cancelled").
			Select("*").
			Updates(&task)
		if result.Error != nil { return result.Error }
		return RefreshProductionTask(tx, "image", task.UserID, task.ID)
	})
	return task, err
}

func GetUserCanvasImageTask(userID string, id string) (model.CanvasImageTask, bool, error) {
	db, err := DB()
	if err != nil {
		return model.CanvasImageTask{}, false, err
	}
	var task model.CanvasImageTask
	err = db.First(&task, "user_id = ? AND id = ?", userID, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return model.CanvasImageTask{}, false, nil
	}
	if err != nil {
		return model.CanvasImageTask{}, false, err
	}
	return task, true, nil
}

func ListUserCanvasImageTasks(userID string, sources []string, limit int) ([]model.CanvasImageTask, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	if limit <= 0 {
		limit = 100
	}
	var tasks []model.CanvasImageTask
	query := db.Where("user_id = ?", userID)
	if len(sources) > 0 {
		query = query.Where("source IN ?", sources)
	}
	err = query.
		Where("status IN ?", []string{"queued", "processing", "running", "in_progress"}).
		Order("created_at DESC").
		Limit(limit).
		Find(&tasks).Error
	return tasks, err
}

func BatchUserCanvasImageTasks(userID string, ids []string) ([]model.CanvasImageTask, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	keys := uniqueTrimmedValues(ids...)
	if len(keys) == 0 {
		return []model.CanvasImageTask{}, nil
	}
	var tasks []model.CanvasImageTask
	err = db.Where("user_id = ? AND id IN ?", userID, keys).Find(&tasks).Error
	return tasks, err
}

func DeleteUserCanvasImageTask(userID string, id string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Where("user_id = ? AND id = ?", userID, strings.TrimSpace(id)).Delete(&model.CanvasImageTask{}).Error
}

func HasActiveCanvasImageTasks() (bool, error) {
	db, err := DB()
	if err != nil {
		return false, err
	}
	var count int64
	err = db.Model(&model.CanvasImageTask{}).
		Where("status IN ?", []string{"queued", "processing", "running", "in_progress"}).
		Count(&count).Error
	return count > 0, err
}

func DeleteFinishedCanvasImageTasksBefore(before string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Where("completed_at <> ? AND completed_at < ?", "", before).
		Where("status IN ?", []string{"completed", "failed", "cancelled"}).
		Delete(&model.CanvasImageTask{}).Error
}

func uniqueTrimmedValues(values ...string) []string {
	result := make([]string, 0, len(values))
	seen := map[string]bool{}
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value != "" && !seen[value] {
			result = append(result, value)
			seen[value] = true
		}
	}
	return result
}
