package service

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/tigerowo/infinite-canvas/config"
	gm "github.com/tigerowo/infinite-canvas/gateway/model"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

func TestUnifiedModelAccessVideoSnapshots(t *testing.T){
	const marker="MODEL_ACCESS_VIDEO_CHILD"
	if os.Getenv(marker)!="1"{cmd:=exec.Command(os.Args[0],"-test.run=^TestUnifiedModelAccessVideoSnapshots$","-test.timeout=45s");cmd.Env=append(os.Environ(),marker+"=1");if output,err:=cmd.CombinedOutput();err!=nil{t.Fatalf("isolated video model access: %v\n%s",err,output)};return}
	config.Cfg=config.Config{StorageDriver:"sqlite",DatabaseDSN:filepath.Join(t.TempDir(),"video.db"),JWTSecret:"fixture-signing-secret"}
	db,err:=repository.DB();if err!=nil{t.Fatal(err)};connection,_:=db.DB();defer connection.Close()
	if err:=db.Create(&model.User{ID:"admin",Username:"admin",AffCode:"admin",Role:model.UserRoleAdmin,Status:model.UserStatusActive,Credits:100}).Error;err!=nil{t.Fatal(err)}
	ctx:=WithUser(context.Background(),model.AuthUser{ID:"admin",Role:model.UserRoleAdmin});posts:=map[string]int{}
	server:=func(id,key string)*httptest.Server{return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter,r *http.Request){if r.Header.Get("Authorization")!="Bearer "+key{t.Errorf("task lost frozen credentials on %s",id);http.Error(w,"auth",401);return};if r.Method=="POST"{posts[id]++;var body map[string]any;if json.NewDecoder(r.Body).Decode(&body)!=nil||body["model"]!="same-upstream"||r.URL.Path!="/v1/videos"{t.Errorf("wrong upstream model/path: %+v %s",body,r.URL.Path)}};w.Header().Set("Content-Type","application/json");_=json.NewEncoder(w).Encode(map[string]any{"id":"task-"+id,"model":"same-upstream","status":"completed","video_url":"https://media.invalid/"+id+".mp4","usage":map[string]any{"total_tokens":100000}})}))}
	a,b:=server("a","key-a"),server("b","key-b");defer a.Close();defer b.Close()
	video:=genericVideoTestSettings();makeModel:=func(id,channel string,multiplier float64)model.PublishedModel{def:=video.Catalog[0];policy:=video.Models[0];policy.Multiplier=multiplier;return model.PublishedModel{ID:id,Name:id,Kind:"video",ChannelID:channel,UpstreamModel:"same-upstream",Enabled:true,APIMode:"video",Video:&model.ModelAccessVideo{Definition:def,Policy:policy}}}
	cfg:=model.ModelAccessConfig{ModelAccessSetting:model.ModelAccessSetting{Enabled:true,Models:[]model.PublishedModel{makeModel("video-a","a",1),makeModel("video-b","b",2)}},Channels:[]model.ModelChannel{{ID:"a",Name:"New A",Protocol:"new-api",BaseURL:a.URL,APIKey:"key-a",Enabled:true},{ID:"b",Name:"New B",Protocol:"new-api",BaseURL:b.URL,APIKey:"key-b",Enabled:true}}}
	saved,err:=SaveModelAccess(ctx,cfg);if err!=nil{t.Fatal(err)}
	request:=func(modelID,id string)gm.Request{settings,e:=repository.GetSettings();if e!=nil{t.Fatal(e)};gateway,_,_,e:=modelAccessVideoConfig(settings,modelID);if e!=nil{t.Fatal(e)};return gm.Request{RequestID:id,Model:modelID,Revision:gateway.Catalog[0].Revision,Prompt:"fixture",Parameters:gm.Parameters{Resolution:"720p",Ratio:"9:16",Duration:5},Inputs:[]gm.Input{}}}
	quote:=func(req gm.Request)string{q,e:=QuoteGatewayTask(ctx,req);if e!=nil{t.Fatal(e)};return q["quoteId"].(string)}
	submit:=func(req gm.Request,q string)model.VideoTask{result,e:=SubmitGatewayTask(ctx,GatewaySubmit{Request:req,QuoteID:q,Source:"canvas"});if e!=nil{t.Fatal(e)};task,found,e:=repository.GetUserVideoTask("admin",result["id"].(string));if e!=nil||!found{t.Fatal("task missing")};return task}
	reqA,reqB,staleReq:=request("video-a","request-a"),request("video-b","request-b"),request("video-a","stale")
	taskA,taskB:=submit(reqA,quote(reqA)),submit(reqB,quote(reqB));staleQuote:=quote(staleReq)
	if taskA.ChannelID!="a"||taskB.ChannelID!="b"||taskA.ReservedCredits!=18.5||taskB.ReservedCredits!=37{t.Fatalf("channel/price conflated: %+v %+v",taskA,taskB)}
	if replay:=submit(reqA,quote(reqA));replay.ID!=taskA.ID{t.Fatal("idempotent request created another task")}
	// Configuration changes affect new quotes, never accepted tasks.
	saved.Channels[0].APIKey="new-key";saved.Models[0].UpstreamModel="new-upstream";saved.Models[0].Video.Policy.Multiplier=20
	if _,err=SaveModelAccess(ctx,saved);err==nil{t.Fatal("video binding changed while still published")}
	saved.Models[0].Enabled=false;saved,err=SaveModelAccess(ctx,saved);if err!=nil{t.Fatal(err)};if saved.Models[0].Video!=nil{t.Fatal("new upstream inherited old video pricing and capability")}
	if _,err:=SubmitGatewayTask(ctx,GatewaySubmit{Request:staleReq,QuoteID:staleQuote});err==nil{t.Fatal("stale quote survived route/price change")}
	saved.Channels[0].Enabled=false;saved,err=SaveModelAccess(ctx,saved);if err!=nil{t.Fatal(err)}
	for _,task:=range []model.VideoTask{taskA,taskB}{update,e:=PollGatewayVideoTask(ctx,task);if e!=nil{t.Fatal(e)};if e:=applyGatewayPoll(task,update);e!=nil{t.Fatal(e)};if e:=applyGatewayPoll(task,update);e!=nil{t.Fatal(e)}}
	if posts["a"]!=1||posts["b"]!=1{t.Fatalf("wrong dispatch count: %+v",posts)}
	var user model.User;if err:=db.First(&user,"id = ?","admin").Error;err!=nil||user.Credits!=88.9{t.Fatalf("frozen independent settlement: %v %v",user.Credits,err)}
	serialized,_:=json.Marshal(VideoTaskResponse(taskA));if strings.Contains(string(serialized),"key-a")||strings.Contains(string(serialized),a.URL){t.Fatal("private task snapshot leaked")}
	public,err:=PublicSettings();if err!=nil||len(public.ModelChannel.AvailableModels)!=1||public.ModelChannel.AvailableModels[0]!="video-b"{t.Fatal("disabled video channel remains public")}
	// Middleware discovery keeps the provider revision, while browser quotes use
	// the platform revision; dispatch must restore the provider pair exactly.
	def:=genericVideoTestSettings().Catalog[0];def.ID,def.Revision="middleware-upstream","middleware-v7";gatewayPosts:=0
	middleware:=httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter,r *http.Request){
		if r.Header.Get("Authorization")!="Bearer middleware-key"{t.Error("wrong middleware key");http.Error(w,"auth",401);return}
		w.Header().Set("Content-Type","application/json")
		if r.Method=="GET"&&r.URL.Path=="/v1/models"{_=json.NewEncoder(w).Encode(map[string]any{"code":0,"data":[]gm.ModelDefinition{def}});return}
		if r.Method=="GET"&&strings.HasPrefix(r.URL.Path,"/v1/tasks/by-request/"){http.Error(w,"missing",404);return}
		if r.Method!="POST"||r.URL.Path!="/v1/tasks"{t.Errorf("wrong middleware path: %s %s",r.Method,r.URL.Path);http.NotFound(w,r);return}
		gatewayPosts++;var body gm.Request;if json.NewDecoder(r.Body).Decode(&body)!=nil||body.Model!=def.ID||body.Revision!=def.Revision{t.Errorf("wrong middleware binding: %+v",body)}
		_=json.NewEncoder(w).Encode(map[string]any{"code":0,"data":gm.TaskResult{ID:"middleware-task",RequestID:body.RequestID,Model:def.ID,Status:"completed",BillingStatus:"usage_available",VideoURL:"https://media.invalid/middleware.mp4",Usage:&gm.Usage{TotalTokens:100000}}})
	}));defer middleware.Close()
	saved.Channels=append(saved.Channels,model.ModelChannel{ID:"middleware",Name:"Middleware",Protocol:"gateway",BaseURL:middleware.URL+"/v1/",APIKey:"middleware-key",Enabled:true})
	if _,err:=SaveModelAccess(ctx,saved);err==nil{t.Fatal("middleware /v1 suffix accepted and would be duplicated")}
	saved.Channels[len(saved.Channels)-1].BaseURL=middleware.URL;saved,err=SaveModelAccess(ctx,saved);if err!=nil{t.Fatal(err)}
	catalog,err:=AdminModelAccessChannelCatalog(ctx,"middleware");if err!=nil||len(catalog)!=1||catalog[0].Revision!=def.Revision{t.Fatalf("middleware catalog: %+v %v",catalog,err)}
	offer:=makeModel("middleware-published","middleware",1);offer.UpstreamModel=def.ID;offer.Video.Definition=catalog[0];saved.Models=append(saved.Models,offer);saved,err=SaveModelAccess(ctx,saved);if err!=nil{t.Fatal(err)}
	req:=request(offer.ID,"middleware-request");if req.Revision==def.Revision||req.Model==def.ID{t.Fatal("provider identity leaked into published quote")}
	middlewareTask:=submit(req,quote(req));update,err:=PollGatewayVideoTask(ctx,middlewareTask);if err!=nil{t.Fatal(err)};if err:=applyGatewayPoll(middlewareTask,update);err!=nil{t.Fatal(err)}
	if gatewayPosts!=1{t.Fatalf("middleware submitted %d times",gatewayPosts)}
}

func TestPublishedWorkflowResponsesText(t *testing.T){
	for _,body:=range []string{`{"output":[{"content":[{"type":"output_text","text":"{\"title\":\"test\"}"}]}]}`,"data: {\"type\":\"response.output_text.delta\",\"delta\":\"{\\\"title\\\":\\\"test\\\"}\"}\n\ndata: [DONE]\n"}{if got:=publishedWorkflowText([]byte(body));got!=`{"title":"test"}`{t.Fatalf("text parser: %q",got)}}
}

func TestPublishedModelNativeParameterContracts(t *testing.T){
	no:=false
	for _,tc:=range []struct{name,protocol,kind,mode,endpoint,body string;options model.ModelRequestOptions;check func(map[string]any)bool}{
		{"Gemini text","gemini","text","chat","/chat/completions",`{"model":"alias","contents":[],"max_tokens":1}`,model.ModelRequestOptions{MaxTokens:1024},func(v map[string]any)bool{return v["max_tokens"]==nil&&v["generationConfig"].(map[string]any)["maxOutputTokens"]==float64(1024)}},
		{"Gemini image","gemini","image","images","/images/generations",`{"model":"alias","contents":[],"quality":"auto","size":"999x999","response_format":"url","generationConfig":{"responseFormat":{"image":{"aspectRatio":"4:3"}}}}`,model.ModelRequestOptions{Size:"1024x1024",Quality:"medium",ResponseFormat:"url"},func(v map[string]any)bool{generation:=v["generationConfig"].(map[string]any);image:=generation["responseFormat"].(map[string]any)["image"].(map[string]any);return v["size"]==nil&&v["quality"]==nil&&v["response_format"]==nil&&generation["imageConfig"]==nil&&image["aspectRatio"]=="1:1"&&image["imageSize"]=="2K"}},
		{"Responses image","openai","image","responses","/responses",`{"model":"alias","input":"city","tools":[{"type":"image_generation","quality":"auto"}],"quality":"auto","size":"999x999"}`,model.ModelRequestOptions{Size:"1024x1024",SendQuality:&no,ResponseFormat:"url"},func(v map[string]any)bool{tool:=v["tools"].([]any)[0].(map[string]any);return v["size"]==nil&&v["quality"]==nil&&v["response_format"]==nil&&tool["size"]=="1024x1024"&&tool["quality"]==nil}},
		{"Chat image","openai","image","chat","/chat/completions",`{"model":"alias","messages":[]}`,model.ModelRequestOptions{Size:"2048x1024",Quality:"medium",ResponseFormat:"url"},func(v map[string]any)bool{image:=v["image_config"].(map[string]any);return v["size"]==nil&&v["response_format"]==nil&&image["aspect_ratio"]=="2:1"&&image["image_size"]=="2K"}},
	}{t.Run(tc.name,func(t *testing.T){m:=model.PublishedModel{ID:"alias",Kind:tc.kind,APIMode:tc.mode,UpstreamModel:"upstream",RequestOptions:tc.options};body,_,_,err:=PreparePublishedModelRequest(model.ModelChannel{Protocol:tc.protocol,PublishedModel:&m},tc.endpoint,[]byte(tc.body),"application/json");if err!=nil{t.Fatal(err)};var request map[string]any;_=json.Unmarshal(body,&request);if request["model"]!="upstream"||!tc.check(request){t.Fatalf("bad protocol options: %s",body)}})}
	m:=model.PublishedModel{Kind:"text",APIMode:"chat",UpstreamModel:"gemini-text"}
	if _,_,_,err:=PreparePublishedModelRequest(model.ModelChannel{Protocol:"gemini",PublishedModel:&m},"/chat/completions",[]byte(`{"contents":[],"generationConfig":{"responseMimeType":"application/json"}}`),"application/json");err==nil{t.Fatal("native structured output bypassed capability check")}
	m.Kind,m.APIMode="image","images"
	if _,_,_,err:=PreparePublishedModelRequest(model.ModelChannel{Protocol:"gemini",PublishedModel:&m},"/images/generations",[]byte(`{"contents":[{"parts":[{"inlineData":{"mimeType":"image/png","data":"AQID"}}]}],"generationConfig":{"responseFormat":{"image":{"aspectRatio":"1:1"}}}}`),"application/json");err==nil{t.Fatal("native reference image bypassed disabled image editing")}
}
