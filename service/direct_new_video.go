package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	gm "github.com/tigerowo/infinite-canvas/gateway/model"
	gs "github.com/tigerowo/infinite-canvas/gateway/service"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

type directNewVideoResponse struct {
	ID string `json:"id"`
	Model string `json:"model"`
	Status string `json:"status"`
	GenerationStatus string `json:"generation_status"`
	BillingStatus string `json:"billing_status"`
	Progress int `json:"progress"`
	VideoURL string `json:"video_url"`
	URL string `json:"url"`
	Usage json.RawMessage `json:"usage"`
	Seconds json.RawMessage `json:"seconds"`
	Duration json.RawMessage `json:"duration"`
}

var directNewMissingReference = regexp.MustCompile(`(?i)(images|videos|audios)\[[0-9]{1,3}\]`)
var directNewReferenceNotFound = regexp.MustCompile(`(?i)\bHTTP\s*[:=]?\s*404\b`)

// Only canonical diagnostics leave the server; upstream messages may contain signed URLs or keys.
func directNewResponseError(response *http.Response) error {
	var body struct {
		Code string `json:"code"`
		Message string `json:"message"`
		Error struct { Code string `json:"code"`; Message string `json:"message"` } `json:"error"`
	}
	hint:=""
	if json.NewDecoder(io.LimitReader(response.Body,64<<10)).Decode(&body)==nil {
		code,message:=firstVideoTaskValue(body.Error.Code,body.Code),firstVideoTaskValue(body.Error.Message,body.Message)
		switch code {
		case "invalid_upstream_parameters","invalid_request_error","invalid_parameters": hint="：参数或参考素材被拒绝，请核对模型限制与素材公开链接"
		case "insufficient_quota": hint="：New渠道额度不足，请管理员核对"
		}
		if reference:=directNewMissingReference.FindStringSubmatch(message);len(reference)>0 && directNewReferenceNotFound.MatchString(message) {
			kind:=map[string]string{"images":"图片","videos":"视频","audios":"音频"}[strings.ToLower(reference[1])]
			hint="：上游无法读取参考"+kind+"（HTTP 404），请检查素材公开直链"
		}
	}
	return fmt.Errorf("New 返回 HTTP %d%s",response.StatusCode,hint)
}

func directNewVideoCall(ctx context.Context, snapshot gatewayTaskSnapshot, method, id string) (directNewVideoResponse, error) {
	var result directNewVideoResponse
	var body io.Reader
	if method == http.MethodPost {
		mode := snapshot.TokenMode
		if snapshot.Unit != "token" { mode = gm.TokenModeTotal }
		request := snapshot.Request
		if snapshot.UpstreamModel!=""{request.Model=snapshot.UpstreamModel}
		if request.Inputs == nil { request.Inputs = []gm.Input{} }
		no := false
		if request.Parameters.GenerateAudio == nil { request.Parameters.GenerateAudio = &no }
		if request.Parameters.Watermark == nil { request.Parameters.Watermark = &no }
		payload, err := json.Marshal(map[string]any{"model":request.Model, "prompt":request.Prompt, "inputs":request.Inputs, "parameters":request.Parameters, "billing_mode":mode})
		if err != nil { return result, err }; body = bytes.NewReader(payload)
	}
	base := strings.TrimSuffix(strings.TrimRight(snapshot.BaseURL, "/"), "/v1")
	path := "/v1/videos"
	if id != "" { path += "/" + url.PathEscape(id) }
	request, err := http.NewRequestWithContext(ctx, method, base+path, body)
	if err != nil { return result, errors.New("New 连接地址无效") }
	request.Header.Set("Authorization", "Bearer "+snapshot.APIKey)
	request.Header.Set("Content-Type", "application/json")
	response, err := gatewayHTTP.Do(request)
	if err != nil { return result, errors.New("未能确认 New 响应") }
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 { return result, directNewResponseError(response) }
	if json.NewDecoder(io.LimitReader(response.Body, 4<<20)).Decode(&result) != nil { return result, errors.New("New 响应不是有效视频任务") }
	expectedModel:=snapshot.Request.Model;if snapshot.UpstreamModel!=""{expectedModel=snapshot.UpstreamModel}
	if strings.TrimSpace(result.ID) == "" || len(result.ID) > 256 || (id != "" && result.ID != id) || (result.Model != "" && result.Model != expectedModel) { return result, errors.New("New 返回的任务标识或模型不一致") }
	return result, nil
}

func directNewUnknown(task model.VideoTask, reason string) VideoTaskPollUpdate {
	if reason=="" { reason="提交结果待确认，已暂停自动重发并保留预扣。请管理员在 New 核对任务后处理。" }
	return VideoTaskPollUpdate{GatewayResult:&gm.TaskResult{RequestID:task.ID, Status:"unknown", BillingStatus:"submission_unknown", Error:reason}}
}

func pollDirectNewVideo(ctx context.Context, task model.VideoTask, snapshot gatewayTaskSnapshot) (VideoTaskPollUpdate, error) {
	method := http.MethodGet
	if task.UpstreamTaskID == "" {
		if task.Status != "queued" {
			started, _ := time.Parse(time.RFC3339Nano, task.StartedAt)
			if task.Status == "submitting" && time.Since(started) < 2*time.Minute { return VideoTaskPollUpdate{}, nil }
			return directNewUnknown(task,task.Error), nil
		}
		claimed, err := repository.ClaimDirectVideoSubmission(task.ID, now())
		if err != nil || !claimed { return VideoTaskPollUpdate{}, err }
		method = http.MethodPost
	}
	response, err := directNewVideoCall(ctx, snapshot, method, task.UpstreamTaskID)
	if err != nil {
		if method == http.MethodGet { return VideoTaskPollUpdate{}, err }
		// Even 403 can follow an accepted upstream task (New's quota adjustment).
		// A retrying New may also return a later validation error after accepting
		// an earlier attempt. HTTP status alone is not evidence for a refund.
		return directNewUnknown(task,err.Error()+"。未取得 New 任务 ID，已暂停自动查询与重发，保留预扣等待管理员核对。"), nil
	}
	if method == http.MethodPost {
		if err := repository.BindDirectVideoSubmission(task.ID, response.ID, now()); err != nil { return VideoTaskPollUpdate{}, err }
	}
	result, err := normalizeDirectNewVideo(task.ID, snapshot, response)
	return VideoTaskPollUpdate{GatewayResult:result}, err
}

func normalizeDirectNewVideo(requestID string, snapshot gatewayTaskSnapshot, response directNewVideoResponse) (*gm.TaskResult, error) {
	// New's OpenAI renderer may keep status=in_progress while the plugin waits
	// for usage. Generation and billing are separate states in our contract.
	status := NormalizeVideoTaskStatus(firstVideoTaskValue(response.GenerationStatus, response.Status))
	if status == "unknown" && response.BillingStatus == "submission_unknown" {
		return &gm.TaskResult{ID:response.ID,RequestID:requestID,Model:snapshot.Request.Model,Status:"unknown",BillingStatus:"submission_unknown",Error:"New 已结束查询，但上游生成结果未确认；已保留预扣，请管理员核对原任务，不要重复生成。"},nil
	}
	if status != "completed" && status != "failed" && status != "processing" && status != "queued" { return nil, errors.New("New 返回未知任务状态") }
	result := &gm.TaskResult{ID:response.ID, RequestID:requestID, Model:snapshot.Request.Model, Status:status, Progress:response.Progress, BillingStatus:"pending", VideoURL:firstVideoTaskValue(response.VideoURL,response.URL)}
	if result.VideoURL != "" {
		u, err := url.Parse(result.VideoURL)
		if err != nil || u.Hostname() == "" || u.User != nil || (u.Scheme != "https" && u.Scheme != "http") { return nil, errors.New("New 返回无效的视频地址") }
	}
	if status == "completed" && result.VideoURL == "" { return nil, errors.New("New 标记任务完成但未返回视频地址，继续查询原任务") }
	if status != "completed" && status != "failed" { return result, nil }
	result.BillingStatus = "pending_usage"
	if status == "failed" { result.Error = "视频生成失败，请在 New 查看任务详情" }
	if snapshot.Unit == "second" || snapshot.Unit == "call" {
		if status == "completed" {
			units := int64(snapshot.Request.Parameters.Duration)
			if snapshot.Unit == "call" { units = 1 } else if snapshot.QuantitySource == "response_duration" {
				raw := response.Duration; if len(raw) == 0 { raw = response.Seconds }
				var value json.Number
				if json.Unmarshal(raw, &value) != nil { return result, nil }
				var err error; units, err = value.Int64(); if err != nil { return result, nil }
			}
			usage := &gm.Usage{Units:&units}
			if _, err := snapshot.actualAmount(usage); err == nil { result.Usage, result.BillingStatus = usage, "usage_available" }
		}
	} else if response.BillingStatus == "usage_available" || response.BillingStatus == "" {
		usage, err := gs.ParseTokenUsage(snapshot.TokenMode, response.Usage)
		if err == nil { result.Usage, result.BillingStatus = usage, "usage_available" }
	}
	if status == "failed" && response.BillingStatus == "not_billable" && (len(response.Usage) == 0 || string(response.Usage) == "null") { result.BillingStatus = "not_billable" }
	return result, nil
}
