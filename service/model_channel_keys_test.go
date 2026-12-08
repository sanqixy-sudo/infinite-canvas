package service

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/tigerowo/infinite-canvas/config"
	gm "github.com/tigerowo/infinite-canvas/gateway/model"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

func TestChannelKeyDispatchConcurrency(t *testing.T) {
	channel:=model.ModelChannel{ID:"concurrent-keys",Protocol:"new-api",BaseURL:"https://supplier.invalid",Keys:[]model.ModelChannelKey{{ID:"a",APIKey:"alpha",Enabled:true},{ID:"off",APIKey:"disabled"},{ID:"b",APIKey:"beta",Enabled:true}}}
	var mu sync.Mutex;counts:=map[string]int{};var workers sync.WaitGroup
	for i:=0;i<200;i++ { workers.Add(1);go func(){defer workers.Done();selected:=SelectModelChannelDispatch(channel);again:=SelectModelChannelDispatch(selected);if again.APIKey!=selected.APIKey||len(selected.Keys)!=0{t.Error("execution did not freeze one key")};mu.Lock();counts[selected.APIKey]++;mu.Unlock()}() }
	workers.Wait();if counts["alpha"]!=100||counts["beta"]!=100||len(counts)!=2{t.Fatalf("concurrent rotation: %+v",counts)}
	channel.KeyStrategy="random"
	for i:=0;i<100;i++ { selected:=SelectModelChannelDispatch(channel);if selected.APIKey!="alpha"&&selected.APIKey!="beta"{t.Fatal("random selected disabled key")} }
}

func TestModelAccessKeyPoolVideoSnapshots(t *testing.T) {
	const marker="MODEL_KEY_POOL_CHILD"
	if os.Getenv(marker)!="1"{cmd:=exec.Command(os.Args[0],"-test.run=^TestModelAccessKeyPoolVideoSnapshots$","-test.timeout=45s");cmd.Env=append(os.Environ(),marker+"=1");if out,err:=cmd.CombinedOutput();err!=nil{t.Fatalf("isolated key pool: %v\n%s",err,out)};return}
	config.Cfg=config.Config{StorageDriver:"sqlite",DatabaseDSN:filepath.Join(t.TempDir(),"pool.db"),JWTSecret:"fixture-signing-secret"}
	db,err:=repository.DB();if err!=nil{t.Fatal(err)};connection,_:=db.DB();defer connection.Close()
	for _,u:=range []model.User{{ID:"admin",Username:"admin",AffCode:"admin",Role:model.UserRoleAdmin,Status:model.UserStatusActive,Credits:100},{ID:"poor",Username:"poor",AffCode:"poor",Role:model.UserRoleAdmin,Status:model.UserStatusActive}}{if err:=db.Create(&u).Error;err!=nil{t.Fatal(err)}}
	ctx:=WithUser(context.Background(),model.AuthUser{ID:"admin",Role:model.UserRoleAdmin})
	var mu sync.Mutex;submitted:=map[string]string{};posts,queries,metadata:=0,0,0
	upstream:=httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter,r *http.Request){
		mu.Lock();defer mu.Unlock();w.Header().Set("Content-Type","application/json");key:=strings.TrimPrefix(r.Header.Get("Authorization"),"Bearer ")
		if r.Method=="GET"&&r.URL.Path=="/v1/models"{metadata++;if key!="secret-a"{t.Error("metadata changed key")};_=json.NewEncoder(w).Encode(map[string]any{"data":[]any{map[string]string{"id":"up-video"}}});return}
		if r.Method=="POST"&&r.URL.Path=="/v1/videos" { posts++;var body map[string]any;if json.NewDecoder(r.Body).Decode(&body)!=nil||body["model"]!="up-video"{t.Error("published model mapping changed")};id:=fmt.Sprintf("up-%d",posts);submitted[id]=key;_=json.NewEncoder(w).Encode(map[string]any{"id":id,"status":"in_progress"});return }
		if r.Method=="GET"&&strings.HasPrefix(r.URL.Path,"/v1/videos/"){queries++;id:=strings.TrimPrefix(r.URL.Path,"/v1/videos/");if submitted[id]!=key{t.Error("poll changed frozen key")};_=json.NewEncoder(w).Encode(map[string]any{"id":id,"status":"completed","video_url":"https://media.invalid/result.mp4","usage":map[string]any{"total_tokens":100000}});return}
		t.Errorf("unexpected request %s %s",r.Method,r.URL.Path);http.NotFound(w,r)
	}));defer upstream.Close()
	video:=genericVideoTestSettings()
	cfg:=model.ModelAccessConfig{ModelAccessSetting:model.ModelAccessSetting{Models:[]model.PublishedModel{{ID:"video",Name:"video",Kind:"video",APIMode:"video",UpstreamModel:"up-video",ChannelID:"pool",Enabled:true,Video:&model.ModelAccessVideo{Definition:video.Catalog[0],Policy:video.Models[0]}}}},Channels:[]model.ModelChannel{{ID:"pool",Name:"pool",Protocol:"new-api",BaseURL:upstream.URL,Enabled:true,Keys:[]model.ModelChannelKey{{ID:"a",Name:"A",APIKey:"secret-a",Enabled:true},{ID:"b",Name:"B",APIKey:"secret-b",Enabled:true},{ID:"off",Name:"Off",APIKey:"secret-off"}}}}}
	saved,err:=SaveModelAccess(ctx,cfg);if err!=nil{t.Fatal(err)}
	general,err:=AdminSettings();if err!=nil{t.Fatal(err)};public,err:=PublicSettings();if err!=nil{t.Fatal(err)}
	for _,value:=range []any{saved,general,public}{raw,_:=json.Marshal(value);if strings.Contains(string(raw),"secret-"){t.Fatal("key pool secret leaked")}}
	if !saved.Channels[0].HasAPIKey||!saved.Channels[0].Keys[2].HasAPIKey||len(public.ModelChannel.AvailableModels)!=1{t.Fatal("key status/public catalog lost")}
	stale:=saved;saved,err=SaveModelAccess(ctx,saved);if err!=nil{t.Fatal(err)}
	if _,err=SaveModelAccess(ctx,stale);err==nil{t.Fatal("stale pool overwrite succeeded")}
	if _,err=SaveSettings(general);err!=nil{t.Fatal(err)}
	stored,err:=repository.GetSettings();if err!=nil||stored.Private.Channels[0].Keys[0].APIKey!="secret-a"{t.Fatal("masked or general save lost pool key")}
	makeReq:=func(id string)gm.Request{return gm.Request{RequestID:id,Model:"video",Revision:public.ModelChannel.Channels[0].GatewayModels[0].Revision,Prompt:"fixture",Parameters:gm.Parameters{Resolution:"720p",Ratio:"9:16",Duration:5}}}
	quote:=func(context context.Context,request gm.Request)string{q,e:=QuoteGatewayTask(context,request);if e!=nil{t.Fatal(e)};return q["quoteId"].(string)}
	for i:=0;i<3;i++{if _,err:=PublicSettings();err!=nil{t.Fatal(err)};quote(ctx,makeReq("preview"));if _,err:=AdminChannelModels(nil,saved.Channels[0]);err!=nil{t.Fatal(err)}}
	submit:=func(request gm.Request)model.VideoTask{out,e:=SubmitGatewayTask(ctx,GatewaySubmit{Request:request,QuoteID:quote(ctx,request)});if e!=nil{t.Fatal(e)};task,found,e:=repository.GetUserVideoTask("admin",out["id"].(string));if e!=nil||!found{t.Fatal("task missing")};return task}
	a:=submit(makeReq("a"));if replay:=submit(makeReq("a"));replay.GatewaySnapshot!=a.GatewaySnapshot{t.Fatal("replay changed key")};b:=submit(makeReq("b"))
	poor:=WithUser(context.Background(),model.AuthUser{ID:"poor",Role:model.UserRoleAdmin});req:=makeReq("insufficient")
	if _,err:=SubmitGatewayTask(poor,GatewaySubmit{Request:req,QuoteID:quote(poor,req)});err==nil{t.Fatal("insufficient balance accepted")}
	c:=submit(makeReq("c"));tasks:=[]model.VideoTask{a,b,c}
	for i,task:=range tasks{var snapshot gatewayTaskSnapshot;_=json.Unmarshal([]byte(task.GatewaySnapshot),&snapshot);want:=[]string{"secret-a","secret-b","secret-a"}[i];if snapshot.APIKey!=want||snapshot.KeyID!=strings.TrimPrefix(want,"secret-")||strings.Contains(task.GatewaySnapshot,"secret-off"){t.Fatalf("dispatch consumed by metadata/replay/rejection: %s",snapshot.KeyID)}}
	// Remove every original credential and close the channel before first dispatch.
	// Accepted tasks must still POST and poll with their individual frozen keys.
	saved.Channels[0].Keys=[]model.ModelChannelKey{{ID:"new",Name:"New",APIKey:"replacement",Enabled:true}};saved.Channels[0].Enabled=false
	if _,err=SaveModelAccess(ctx,saved);err!=nil{t.Fatal(err)}
	for _,task:=range tasks{for i:=0;i<2;i++{update,e:=PollGatewayVideoTask(ctx,task);if e!=nil{t.Fatal(e)};if e=applyGatewayPoll(task,update);e!=nil{t.Fatal(e)};task,_,e=repository.GetUserVideoTask("admin",task.ID);if e!=nil{t.Fatal(e)}}}
	if posts!=3||queries!=3||metadata!=3{t.Fatalf("extra requests: post=%d query=%d metadata=%d",posts,queries,metadata)}
	var user model.User;if err=db.First(&user,"id = ?","admin").Error;err!=nil||user.Credits!=88.9{t.Fatalf("pool changed independent billing: %v %v",user.Credits,err)}
}
