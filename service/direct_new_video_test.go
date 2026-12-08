package service

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/tigerowo/infinite-canvas/config"
	gm "github.com/tigerowo/infinite-canvas/gateway/model"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

func TestDirectNewUsageContract(t *testing.T) {
	snapshot := gatewayTaskSnapshot{Request:gm.Request{Model:"custom-video",Parameters:gm.Parameters{Duration:5}}, gatewayBilling:gatewayBilling{Unit:"token",TokenMode:gm.TokenModeInputOutput,InputUnitPrice:10.35,OutputUnitPrice:20.70}}
	for _, tt := range []struct { name, body, status, billing string; amount float64 }{
		{"split", `{"id":"v1","status":"completed","video_url":"https://example.com/v.mp4","usage":{"input_tokens":200000,"output_tokens":300000,"total_tokens":500000}}`, "completed", "usage_available", 8.28},
		{"late usage", `{"id":"v1","status":"in_progress","generation_status":"succeeded","billing_status":"pending_usage","video_url":"https://example.com/v.mp4","usage":null}`, "completed", "pending_usage", 0},
		{"missing input", `{"id":"v1","status":"completed","video_url":"https://example.com/v.mp4","usage":{"output_tokens":300000,"total_tokens":500000}}`, "completed", "pending_usage", 0},
		{"conflict", `{"id":"v1","status":"completed","video_url":"https://example.com/v.mp4","usage":{"input_tokens":200000,"output_tokens":300000,"total_tokens":500001}}`, "completed", "pending_usage", 0},
		{"host failure is not upstream failure", `{"id":"v1","status":"failed","generation_status":"processing","billing_status":"pending_usage"}`, "processing", "pending", 0},
		{"host timeout keeps reservation", `{"id":"v1","status":"failed","generation_status":"unknown","billing_status":"submission_unknown"}`, "unknown", "submission_unknown", 0},
		{"failure with usage", `{"id":"v1","status":"failed","billing_status":"usage_available","usage":{"input_tokens":200000,"output_tokens":300000}}`, "failed", "usage_available", 8.28},
		{"explicit rejection", `{"id":"v1","status":"failed","billing_status":"not_billable","usage":null}`, "failed", "not_billable", 0},
		{"unknown failure", `{"id":"v1","status":"failed"}`, "failed", "pending_usage", 0},
	} {
		t.Run(tt.name, func(t *testing.T) {
			var response directNewVideoResponse; if err:=json.Unmarshal([]byte(tt.body),&response);err!=nil{t.Fatal(err)}
			result,err:=normalizeDirectNewVideo("local",snapshot,response)
			if err!=nil||result.Status!=tt.status||result.BillingStatus!=tt.billing{t.Fatalf("result %+v, %v",result,err)}
			if tt.billing=="usage_available"{amount,err:=snapshot.actualAmount(result.Usage);if err!=nil||amount!=tt.amount{t.Fatalf("amount %v, %v",amount,err)}}
		})
	}
	for _, tt:=range []struct{unit,source,raw string; want int64}{{"call","successful_task","",1},{"second","request_duration","",5},{"second","response_duration",`"8"`,8}}{
		snapshot.Unit,snapshot.QuantitySource=tt.unit,tt.source
		result,err:=normalizeDirectNewVideo("local",snapshot,directNewVideoResponse{ID:"v1",Status:"completed",VideoURL:"https://example.com/v.mp4",Duration:json.RawMessage(tt.raw)})
		if err!=nil||result.Usage==nil||result.Usage.Units==nil||*result.Usage.Units!=tt.want{t.Fatalf("units %+v, %v",result,err)}
	}
	snapshot.Unit,snapshot.QuantitySource="second","response_duration"
	result,err:=normalizeDirectNewVideo("local",snapshot,directNewVideoResponse{ID:"v1",Status:"completed",VideoURL:"https://example.com/v.mp4"})
	if err!=nil||result.BillingStatus!="pending_usage"{t.Fatalf("missing actual seconds: %+v %v",result,err)}
}

func TestDirectNewCompletedWithoutVideoDoesNotSettle(t *testing.T) {
	for _,unit:=range []string{"token","second","call"} {
		snapshot:=gatewayTaskSnapshot{Request:gm.Request{Model:"video",Parameters:gm.Parameters{Duration:5}},gatewayBilling:gatewayBilling{Unit:unit,TokenMode:gm.TokenModeTotal,UnitPrice:10}}
		response:=directNewVideoResponse{ID:"new-task",Status:"completed",BillingStatus:"usage_available",Usage:json.RawMessage(`{"total_tokens":300000}`)}
		if result,err:=normalizeDirectNewVideo("local-task",snapshot,response);err==nil || result!=nil { t.Fatalf("%s settled a completed task without an artifact: %+v %v",unit,result,err) }
	}
}

func TestDirectNewRejectionDiagnosticsNeverExposeUpstreamDetails(t *testing.T) {
	for _,tt:=range []struct{body,want string}{
		{`{"error":{"code":"invalid_upstream_parameters","message":"参考素材 images[0] 无法访问 (HTTP 404): https://private.example/input?token=secret-fixture"}}`,"参考图片（HTTP 404）"},
		{`{"code":"invalid_upstream_parameters","message":"videos[2] HTTP 404 Bearer secret-fixture"}`,"参考视频（HTTP 404）"},
		{`{"error":{"code":"invalid_upstream_parameters","message":"audios[0] HTTP 404"}}`,"参考音频（HTTP 404）"},
		{`{"error":{"code":"invalid_request_error","message":"private upstream details secret-fixture"}}`,"参数或参考素材被拒绝"},
		{`{"error":{"code":"unrecognized-secret-fixture","message":"private upstream details secret-fixture"}}`,"New 返回 HTTP 400"},
		{`not json secret-fixture`,"New 返回 HTTP 400"},
	} {
		response:=&http.Response{StatusCode:400,Body:io.NopCloser(strings.NewReader(tt.body))}
		message:=directNewResponseError(response).Error()
		if !strings.Contains(message,tt.want) || strings.Contains(message,"secret-fixture") || strings.Contains(message,"private.example") { t.Fatalf("unsafe or missing diagnostic: %s",message) }
	}
}

func TestDirectNewDurableDispatch(t *testing.T) {
	const child="DIRECT_NEW_DISPATCH_CHILD"
	if os.Getenv(child)!="1" {
		cmd:=exec.Command(os.Args[0],"-test.run=^TestDirectNewDurableDispatch$","-test.timeout=30s")
		cmd.Env=append(os.Environ(),child+"=1"); if output,err:=cmd.CombinedOutput();err!=nil{t.Fatalf("isolated dispatch: %v\n%s",err,output)};return
	}
	config.Cfg=config.Config{StorageDriver:"sqlite",DatabaseDSN:filepath.Join(t.TempDir(),"direct.db")}
	db,err:=repository.DB();if err!=nil{t.Fatal(err)}
	connection,err:=db.DB();if err!=nil{t.Fatal(err)};t.Cleanup(func(){_ = connection.Close()})
	if err=db.Create(&model.User{ID:"direct-user",Username:"direct-user",Credits:100,Status:model.UserStatusActive}).Error;err!=nil{t.Fatal(err)}
	posts,gets:=0,0
	mode:="success"
	server:=httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter,r *http.Request){
		if r.Header.Get("Authorization")!="Bearer fixture-key"{t.Error("missing server-only key")}
		if r.Method==http.MethodPost{
			posts++
			if r.URL.Path!="/v1/videos"{t.Error(r.URL.Path)}
			var body struct{Model string `json:"model"`; Inputs []gm.Input `json:"inputs"`; Parameters gm.Parameters `json:"parameters"`; Mode string `json:"billing_mode"`}
			if json.NewDecoder(r.Body).Decode(&body)!=nil||body.Model!="my-video"||body.Parameters.Ratio!="9:16"||len(body.Inputs)!=3||body.Mode!=gm.TokenModeTotal{t.Errorf("generic body: %+v",body)}
			if mode=="uncertain"{w.WriteHeader(502);return};if mode=="reject"{w.WriteHeader(422);return}
			if mode=="reference-error"{w.WriteHeader(400);_,_=w.Write([]byte(`{"error":{"code":"invalid_upstream_parameters","message":"images[0] HTTP 404 https://private.example/input?token=secret-fixture"}}`));return}
		}else{gets++;if mode=="missing"{w.WriteHeader(404);return};if mode=="query-timeout"{w.WriteHeader(504);return}}
		w.Header().Set("Content-Type","application/json")
		if mode=="waiting"{_,_=w.Write([]byte(`{"id":"new-1","model":"my-video","status":"in_progress","generation_status":"processing"}`));return}
		if mode=="host-timeout"{_,_=w.Write([]byte(`{"id":"new-1","model":"my-video","status":"failed","generation_status":"unknown","billing_status":"submission_unknown"}`));return}
		_,_=w.Write([]byte(`{"id":"new-1","model":"my-video","status":"completed","generation_status":"succeeded","billing_status":"usage_available","video_url":"https://example.com/v.mp4","usage":{"total_tokens":300000}}`))
	}));defer server.Close()
	create:=func(id string)model.VideoTask{
		snapshot:=gatewayTaskSnapshot{ConnectionType:"new-api",BaseURL:server.URL+"/v1",APIKey:"fixture-key",Request:gm.Request{Model:"my-video",Prompt:"fixture",Parameters:gm.Parameters{Resolution:"720p",Ratio:"9:16",Duration:5},Inputs:[]gm.Input{{Kind:"image",URL:"https://example.com/i.png",Role:"reference_image"},{Kind:"video",URL:"https://example.com/v.mp4",Role:"reference_video"},{Kind:"audio",URL:"https://example.com/a.mp3",Role:"reference_audio"}}},gatewayBilling:gatewayBilling{Unit:"token",TokenMode:gm.TokenModeTotal,ReserveTokens:500000,UnitPrice:10}}
		data,_:=json.Marshal(snapshot)
		task:=model.VideoTask{ID:id,UserID:"direct-user",Model:"my-video",Status:"queued",BillingStatus:"reserved",ReservedCredits:5,GatewaySnapshot:string(data),GatewayRequestHash:id,CreatedAt:now(),UpdatedAt:now()}
		saved,created,err:=repository.ReserveGatewayTask(task,model.CreditLog{ID:id+"-reserve",UserID:task.UserID,Amount:-5,CreatedAt:now()});if err!=nil||!created{t.Fatalf("reserve: %v",err)};return saved
	}
	load:=func(id string)model.VideoTask{task,found,err:=repository.GetUserVideoTask("direct-user",id);if err!=nil||!found{t.Fatal("task missing")};return task}
	balance:=func()float64{var user model.User;if err:=db.First(&user,"id = ?","direct-user").Error;err!=nil{t.Fatal(err)};return user.Credits}
	task:=create("success")
	update,err:=PollGatewayVideoTask(t.Context(),task);if err!=nil{t.Fatal(err)}
	if load(task.ID).UpstreamTaskID!="new-1"{t.Fatal("New id must be durable before settlement")}
	// Replaying a stale queued task cannot dispatch twice.
	if _,err:=PollGatewayVideoTask(t.Context(),task);err!=nil{t.Fatal(err)}
	if posts!=1{t.Fatal("duplicate New POST")}
	if err=applyGatewayPoll(task,update);err!=nil{t.Fatal(err)}
	if err=applyGatewayPoll(task,update);err!=nil{t.Fatal(err)}
	if balance()!=97{t.Fatalf("settlement not idempotent: %v",balance())}
	mode="missing"
	if _,err:=PollGatewayVideoTask(t.Context(),load(task.ID));err==nil{t.Fatal("GET error missing")}
	if posts!=1||gets!=1{t.Fatal("GET failure must not resubmit")}
	mode="uncertain";task=create("uncertain")
	update,err=PollGatewayVideoTask(t.Context(),task);if err!=nil{t.Fatal(err)}
	if err=applyGatewayPoll(task,update);err!=nil{t.Fatal(err)}
	saved:=load(task.ID)
	if saved.BillingStatus!="submission_unknown"||saved.Status!="unknown"||balance()!=92{t.Fatalf("unknown submission: %+v balance=%v",saved,balance())}
	if _,err=PollGatewayVideoTask(t.Context(),saved);err!=nil{t.Fatal(err)}
	if posts!=2{t.Fatal("ambiguous submission was retried")}
	mode="reject";task=create("rejected")
	update,err=PollGatewayVideoTask(t.Context(),task);if err!=nil{t.Fatal(err)}
	if err=applyGatewayPoll(task,update);err!=nil{t.Fatal(err)}
	if balance()!=87||load(task.ID).BillingStatus!="submission_unknown"{t.Fatal("HTTP status alone must not release a reservation")}
	mode="success";task=create("failed-upstream")
	update,err=PollGatewayVideoTask(t.Context(),task);if err!=nil{t.Fatal(err)}
	update.GatewayResult.Status="failed";update.GatewayResult.Usage=nil;update.GatewayResult.BillingStatus="not_billable"
	if err=applyGatewayPoll(task,update);err!=nil{t.Fatal(err)}
	if balance()!=87||load(task.ID).BillingStatus!="released"{t.Fatal("confirmed non-billable failure was not refunded")}
	// A two-hour-old task must remain queryable; a 504 is not generation failure.
	mode="waiting";task=create("long-running")
	update,err=PollGatewayVideoTask(t.Context(),load(task.ID));if err!=nil{t.Fatal(err)}
	if err=applyGatewayPoll(load(task.ID),update);err!=nil{t.Fatal(err)}
	stamp:=time.Now().Add(-2*time.Hour).UTC().Format(time.RFC3339Nano)
	if err=db.Model(&model.VideoTask{}).Where("id = ?",task.ID).Updates(map[string]any{"created_at":stamp,"started_at":stamp}).Error;err!=nil{t.Fatal(err)}
	update,err=PollGatewayVideoTask(t.Context(),load(task.ID));if err!=nil{t.Fatal(err)}
	if err=applyGatewayPoll(load(task.ID),update);err!=nil{t.Fatal(err)}
	beforePosts:=posts
	mode="query-timeout"
	if _,err=PollGatewayVideoTask(t.Context(),load(task.ID));err==nil{t.Fatal("query timeout missing")}
	if err=applyGatewayPoll(load(task.ID),VideoTaskPollUpdate{});err!=nil{t.Fatal(err)}
	if saved:=load(task.ID);saved.Status!="processing"||saved.BillingStatus!="reserved"||balance()!=82{t.Fatalf("long wait released or failed: %+v",saved)}
	mode="host-timeout"
	update,err=PollGatewayVideoTask(t.Context(),load(task.ID));if err!=nil{t.Fatal(err)}
	if err=applyGatewayPoll(load(task.ID),update);err!=nil{t.Fatal(err)}
	if saved:=load(task.ID);saved.Status!="unknown"||saved.BillingStatus!="submission_unknown"||saved.UpstreamTaskID!="new-1"||balance()!=82{t.Fatalf("host timeout lost reservation or task: %+v",saved)}
	mode="success"
	update,err=PollGatewayVideoTask(t.Context(),load(task.ID));if err!=nil{t.Fatal(err)}
	if err=applyGatewayPoll(load(task.ID),update);err!=nil{t.Fatal(err)}
	if posts!=beforePosts||balance()!=84||load(task.ID).BillingStatus!="settled"{t.Fatal("recovery must query the original task and settle once")}
	mode="reference-error";task=create("reference-error")
	update,err=PollGatewayVideoTask(t.Context(),task);if err!=nil{t.Fatal(err)}
	if err=applyGatewayPoll(task,update);err!=nil{t.Fatal(err)}
	saved=load(task.ID)
	if balance()!=79 || saved.BillingStatus!="submission_unknown" || saved.UpstreamTaskID!="" || !strings.Contains(saved.Error,"参考图片（HTTP 404）") || strings.Contains(saved.Error,"secret-fixture") { t.Fatalf("rejection lost safe diagnostic or reservation: %+v",saved) }
	reason,postCount,getCount:=saved.Error,posts,gets
	update,err=PollGatewayVideoTask(t.Context(),saved);if err!=nil{t.Fatal(err)}
	if err=applyGatewayPoll(saved,update);err!=nil{t.Fatal(err)}
	if load(task.ID).Error!=reason || posts!=postCount || gets!=getCount || balance()!=79 { t.Fatal("restart-style recovery rewrote rejection, called New again, or changed the reservation") }
}
