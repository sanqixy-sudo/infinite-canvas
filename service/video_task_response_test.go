package service

import (
	"testing"

	"github.com/tigerowo/infinite-canvas/model"
)

func TestVideoTaskResponsePausesOnlyGatewaySubmissionWithoutUpstreamID(t *testing.T) {
	for _,tc := range []struct { name string; task model.VideoTask; paused bool }{
		{"no upstream ID",model.VideoTask{GatewaySnapshot:"{}",Status:"unknown",BillingStatus:"submission_unknown",ReservedCredits:5,Error:"参考图片无法访问；请核对原任务"},true},
		{"known New ID",model.VideoTask{GatewaySnapshot:"{}",Status:"unknown",BillingStatus:"submission_unknown",UpstreamTaskID:"new-123"},false},
		{"known video ID",model.VideoTask{GatewaySnapshot:"{}",Status:"unknown",BillingStatus:"submission_unknown",UpstreamVideoID:"video-123"},false},
		{"still submitting",model.VideoTask{GatewaySnapshot:"{}",Status:"submitting",BillingStatus:"reserved"},false},
		{"waiting for usage",model.VideoTask{GatewaySnapshot:"{}",Status:"completed",BillingStatus:"pending_usage"},false},
		{"ordinary video",model.VideoTask{Status:"unknown",BillingStatus:"submission_unknown"},false},
	} {
		t.Run(tc.name,func(t *testing.T){
			response := VideoTaskResponse(tc.task)
			if response["pollingPaused"] != tc.paused { t.Fatalf("pollingPaused=%v, want %t",response["pollingPaused"],tc.paused) }
			if tc.paused && (response["billingStatus"] != "submission_unknown" || response["reservedCredits"] != float64(5) || response["notice"] != tc.task.Error) { t.Fatalf("paused response lost billing state or diagnostic: %+v",response) }
			if _,exposed := response["gatewaySnapshot"]; exposed { t.Fatal("private gateway snapshot exposed") }
		})
	}
}
