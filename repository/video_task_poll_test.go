package repository

import (
	"path/filepath"
	"testing"

	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm"
)

func TestDueVideoTasksPauseOnlyUnqueryableGatewaySubmissions(t *testing.T) {
	database,err := gorm.Open(dialector("sqlite",filepath.Join(t.TempDir(),"video-poll.db")+"?_txlock=immediate"),&gorm.Config{})
	if err != nil { t.Fatal(err) }
	connection,err := database.DB(); if err != nil { t.Fatal(err) }; t.Cleanup(func(){ _ = connection.Close() })
	if err := database.AutoMigrate(&model.VideoTask{}); err != nil { t.Fatal(err) }
	cases := []struct { task model.VideoTask; due bool }{
		{model.VideoTask{ID:"unknown-no-id",GatewaySnapshot:"{}",Status:"unknown",BillingStatus:"submission_unknown",ReservedCredits:5},false},
		{model.VideoTask{ID:"unknown-null-ids",GatewaySnapshot:"{}",Status:"unknown",BillingStatus:"submission_unknown",ReservedCredits:5},false},
		{model.VideoTask{ID:"unknown-task-id",GatewaySnapshot:"{}",Status:"unknown",BillingStatus:"submission_unknown",UpstreamTaskID:"new-123",ReservedCredits:5},true},
		{model.VideoTask{ID:"unknown-video-id",GatewaySnapshot:"{}",Status:"unknown",BillingStatus:"submission_unknown",UpstreamVideoID:"video-123",ReservedCredits:5},true},
		{model.VideoTask{ID:"claimed-submit",GatewaySnapshot:"{}",Status:"submitting",BillingStatus:"reserved",ReservedCredits:5},true},
		{model.VideoTask{ID:"queued",GatewaySnapshot:"{}",Status:"queued",BillingStatus:"reserved",ReservedCredits:5},true},
		{model.VideoTask{ID:"late-usage",GatewaySnapshot:"{}",Status:"completed",BillingStatus:"pending_usage",UpstreamTaskID:"new-usage",ReservedCredits:5},true},
		{model.VideoTask{ID:"pending-balance",GatewaySnapshot:"{}",Status:"completed",BillingStatus:"pending_balance",UpstreamTaskID:"new-balance",ReservedCredits:5},true},
		{model.VideoTask{ID:"legacy-null-billing",Status:"processing"},true},
		{model.VideoTask{ID:"legacy-unknown",Status:"unknown",UpstreamTaskID:"legacy-unknown-123"},true},
		{model.VideoTask{ID:"finished",GatewaySnapshot:"{}",Status:"completed",BillingStatus:"settled",UpstreamTaskID:"new-finished"},false},
	}
	for _,tc := range cases { if err := database.Create(&tc.task).Error; err != nil { t.Fatal(err) } }
	if err := database.Model(&model.VideoTask{}).Where("id = ?","unknown-null-ids").Updates(map[string]any{"upstream_task_id":nil,"upstream_video_id":nil}).Error; err != nil { t.Fatal(err) }
	if err := database.Model(&model.VideoTask{}).Where("id = ?","legacy-null-billing").Updates(map[string]any{"billing_status":nil,"gateway_snapshot":nil,"upstream_task_id":nil,"upstream_video_id":nil}).Error; err != nil { t.Fatal(err) }
	tasks,err := listDueVideoTasks(database,100); if err != nil { t.Fatal(err) }
	seen := map[string]bool{}; for _,task := range tasks { seen[task.ID]=true }
	for _,tc := range cases { if seen[tc.task.ID] != tc.due { t.Errorf("task %s due=%t, want %t",tc.task.ID,seen[tc.task.ID],tc.due) } }
	var held model.VideoTask
	if err := database.First(&held,"id = ?","unknown-no-id").Error; err != nil { t.Fatal(err) }
	if held.Status != "unknown" || held.BillingStatus != "submission_unknown" || held.ReservedCredits != 5 || held.SettledCredits != 0 { t.Fatalf("pausing query changed the billing hold: %+v",held) }
}
