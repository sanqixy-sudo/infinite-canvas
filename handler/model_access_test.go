package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
	"github.com/tigerowo/infinite-canvas/service"
)

func TestUnifiedModelAccessProxyAndConfig(t *testing.T){
	const marker="UNIFIED_MODEL_ACCESS_CHILD"
	if os.Getenv(marker)!="1"{cmd:=exec.Command(os.Args[0],"-test.run=^TestUnifiedModelAccessProxyAndConfig$","-test.timeout=45s");cmd.Env=append(os.Environ(),marker+"=1");if output,err:=cmd.CombinedOutput();err!=nil{t.Fatalf("isolated model access: %v\n%s",err,output)};return}
	config.Cfg=config.Config{StorageDriver:"sqlite",DatabaseDSN:filepath.Join(t.TempDir(),"models.db"),JWTSecret:"isolated-test-secret"}
	db,err:=repository.DB();if err!=nil{t.Fatal(err)};conn,_:=db.DB();defer conn.Close();conn.SetMaxOpenConns(1)
	user:=model.User{ID:"admin",Username:"admin",AffCode:"admin",Role:model.UserRoleAdmin,Status:model.UserStatusActive,Credits:100};if err:=db.Create(&user).Error;err!=nil{t.Fatal(err)}
	identity:=model.AuthUser{ID:user.ID,Username:user.Username,Role:user.Role};ctx:=service.WithUser(context.Background(),identity)
	var mu sync.Mutex;calls:=[]map[string]any{}
	upstream:=func(key string)*httptest.Server{return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter,r *http.Request){
		if r.Header.Get("Authorization")!="Bearer "+key{t.Errorf("wrong channel credential: %s",r.Header.Get("Authorization"));http.Error(w,"auth",401);return}
		body:=map[string]any{};if strings.HasPrefix(r.Header.Get("Content-Type"),"multipart/"){if err:=r.ParseMultipartForm(1<<20);err!=nil{t.Error(err);return};defer r.MultipartForm.RemoveAll();for k,v:=range r.MultipartForm.Value{if len(v)!=1{t.Errorf("duplicated multipart field %s",k)};body[k]=v[0]};body["files"]=len(r.MultipartForm.File["image"])}else if err:=json.NewDecoder(r.Body).Decode(&body);err!=nil{t.Error(err);return}
		body["path"],body["credential"]=r.URL.Path,key;mu.Lock();calls=append(calls,body);mu.Unlock()
		switch r.URL.Path{case "/v1/chat/completions":w.Header().Set("Content-Type","application/json");_,_=io.WriteString(w,`{"choices":[{"message":{"content":"ok"}}]}`);case "/v1/responses":w.Header().Set("Content-Type","application/json");_,_=io.WriteString(w,`{"output":[{"content":[{"type":"output_text","text":"ok"}]}]}`);case "/v1/images/generations","/v1/images/edits":w.Header().Set("Content-Type","application/json");_,_=io.WriteString(w,`{"data":[{"url":"https://media.invalid/result.png"}]}`);case "/v1/audio/speech":w.Header().Set("Content-Type","audio/wav");_,_=w.Write([]byte("RIFF-test-wave"));default:t.Errorf("wrong endpoint %s",r.URL.Path);http.NotFound(w,r)}
	}))}
	a,b:=upstream("key-a"),upstream("key-b");defer a.Close();defer b.Close();no:=false
	cfg:=model.ModelAccessConfig{ModelAccessSetting:model.ModelAccessSetting{Enabled:true,Defaults:model.ModelAccessDefaults{Text:"text-a",Image:"image-a",Audio:"audio-a"},Models:[]model.PublishedModel{
		{ID:"text-a",Name:"文字",Kind:"text",ChannelID:"a",UpstreamModel:"up-text",Enabled:true,APIMode:"chat",Credits:1},
		{ID:"text-response",Name:"Responses",Kind:"text",ChannelID:"b",UpstreamModel:"up-response",Enabled:true,APIMode:"responses",Credits:2},
		{ID:"image-a",Name:"Grok A",Kind:"image",ChannelID:"a",UpstreamModel:"grok-imagine-image-2.0",Enabled:true,APIMode:"images",Credits:3,RequestOptions:model.ModelRequestOptions{ResponseFormat:"url",SendQuality:&no,Size:"1024x1024"}},
		{ID:"image-b",Name:"Grok B",Kind:"image",ChannelID:"b",UpstreamModel:"grok-imagine-image-2.0",Enabled:true,APIMode:"images",Credits:4,Capabilities:model.ModelAccessCapabilities{ImageEdit:true,MaxImages:1},RequestOptions:model.ModelRequestOptions{ResponseFormat:"url",SendQuality:&no}},
		{ID:"audio-a",Name:"配音",Kind:"audio",ChannelID:"a",UpstreamModel:"up-speech",Enabled:true,APIMode:"speech",Credits:5},
	}},Channels:[]model.ModelChannel{{ID:"a",Name:"New A",Protocol:"new-api",BaseURL:a.URL,APIKey:"key-a",Enabled:true},{ID:"b",Name:"OpenAI B",Protocol:"openai",BaseURL:b.URL,APIKey:"key-b",Enabled:true}}}
	saved,err:=service.SaveModelAccess(ctx,cfg);if err!=nil{t.Fatal(err)}
	encoded,_:=json.Marshal(saved);if strings.Contains(string(encoded),"key-a")||!saved.Channels[0].HasAPIKey{t.Fatal("administrator read leaked or lost credential status")}
	public,err:=service.PublicSettings();if err!=nil||len(public.ModelChannel.AvailableModels)!=5||public.ModelChannel.DefaultAudioModel!="audio-a"||public.ModelChannel.DefaultModel!="text-a"{t.Fatalf("incomplete catalog: %+v %v",public,err)}
	encoded,_=json.Marshal(public);if strings.Contains(string(encoded),"key-a")||strings.Contains(string(encoded),a.URL){t.Fatal("public catalog exposed connection secrets or address")}
	call:=func(endpoint,body,channel string)*httptest.ResponseRecorder{req:=httptest.NewRequest("POST",endpoint,strings.NewReader(body));req=req.WithContext(ctx);req.Header.Set("Content-Type","application/json");if channel!=""{req.Header.Set("X-Model-Channel-ID",channel)};w:=httptest.NewRecorder();proxyAIRequest(w,req,endpoint);return w}
	for _,tc:=range []struct{endpoint,body string}{{"/chat/completions",`{"model":"text-a","messages":[{"role":"user","content":"hi"}]}`},{"/responses",`{"model":"text-response","input":"hi"}`},{"/images/generations",`{"model":"image-a","prompt":"city","quality":"auto","size":"2048x2048"}`},{"/images/generations",`{"model":"image-b","prompt":"city"}`},{"/audio/speech",`{"model":"audio-a","input":"你好","voice":"alloy"}`}}{w:=call(tc.endpoint,tc.body,"");if w.Code!=200||strings.Contains(w.Body.String(),`"code":1`){t.Fatalf("%s: %s",tc.endpoint,w.Body.String())}}
	if calls[0]["model"]!="up-text"||calls[1]["model"]!="up-response"||calls[2]["model"]!="grok-imagine-image-2.0"||calls[2]["response_format"]!="url"||calls[2]["size"]!="1024x1024"||calls[2]["quality"]!=nil||calls[3]["credential"]!="key-b"||calls[4]["model"]!="up-speech"{t.Fatalf("routing/parameters: %+v",calls)}
	for _,tc:=range []struct{endpoint,body,channel string}{{"/chat/completions",`{"model":"image-a","messages":[]}`,""},{"/images/edits",`{"model":"image-a","image":"https://image.invalid/a"}`,""},{"/chat/completions",`{"model":"text-a","messages":[],"tools":[{"type":"function"}]}`,""},{"/chat/completions",`{"model":"text-a","messages":[{"role":"user","content":[{"type":"image_url","image_url":{"url":"https://image.invalid/a"}}]}]}`,""},{"/chat/completions",`{"model":"text-a","response_format":{"type":"json_object"}}`,""},{"/images/generations",`{"model":"image-a"}`,"b"}}{w:=call(tc.endpoint,tc.body,tc.channel);if !strings.Contains(w.Body.String(),`"code":1`){t.Fatalf("unsupported request accepted: %s",w.Body.String())}}
	if len(calls)!=5{t.Fatal("invalid request reached supplier")}
	var form bytes.Buffer;writer:=multipart.NewWriter(&form);_=writer.WriteField("model","image-b");_=writer.WriteField("quality","auto");_=writer.WriteField("prompt","edit");file,_:=writer.CreateFormFile("image","ref.png");_,_=file.Write([]byte("test-reference"));_=writer.Close();req:=httptest.NewRequest("POST","/images/edits",&form).WithContext(ctx);req.Header.Set("Content-Type",writer.FormDataContentType());w:=httptest.NewRecorder();proxyAIRequest(w,req,"/images/edits");if w.Code!=200||len(calls)!=6||calls[5]["model"]!="grok-imagine-image-2.0"||calls[5]["quality"]!=nil||calls[5]["files"]!=1{t.Fatalf("multipart: %s %+v",w.Body.String(),calls)}
	if err:=db.First(&user,"id = ?",user.ID).Error;err!=nil||user.Credits!=81{t.Fatalf("per-offer billing: %v %v",user.Credits,err)}
	stale:=saved;general,err:=service.AdminSettings();if err!=nil{t.Fatal(err)}
	saved.Models[0].Credits=7;saved,err=service.SaveModelAccess(ctx,saved);if err!=nil{t.Fatal(err)}
	if _,err:=service.SaveModelAccess(ctx,stale);err==nil{t.Fatal("stale model save overwrote changes")}
	if _,err:=service.SaveSettings(general);err!=nil{t.Fatal(err)};current,err:=service.AdminModelAccess(ctx);if err!=nil||current.Revision!=saved.Revision||current.Models[0].Credits!=7{t.Fatalf("general settings overwrote model access: %+v %v",current,err)}
	current.Channels[0].BaseURL="https://other.invalid";if _,err:=service.SaveModelAccess(ctx,current);err==nil{t.Fatal("credential followed a changed origin")}
	discoveryCalls:=0;discovery:=httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter,r *http.Request){discoveryCalls++;_,_=io.WriteString(w,`{"data":[]}`)}));defer discovery.Close()
	changed:=current.Channels[0];changed.BaseURL=discovery.URL;if _,err:=service.AdminChannelModels(nil,changed);err==nil||discoveryCalls!=0{t.Fatal("model discovery sent saved credentials to a changed origin")}
	current,err=service.AdminModelAccess(ctx);if err!=nil{t.Fatal(err)};current.Enabled=false;current.Channels[1].Enabled=false;current.Defaults.Text="text-a";if _,err:=service.SaveModelAccess(ctx,current);err!=nil{t.Fatal(err)}
	public,err=service.PublicSettings();if err!=nil||len(public.ModelChannel.AvailableModels)!=3||*public.ModelChannel.AllowUserRemoteChannel{t.Fatal("channel disable/user access projection incorrect")}
	if service.UserCanUseRemoteModelChannel(model.AuthUser{ID:"reader",Role:model.UserRoleUser})||!service.UserCanUseRemoteModelChannel(identity){t.Fatal("administrator test and ordinary user switch conflated")}
	if w:=call("/chat/completions",`{"model":"text-a","messages":[]}`,"");strings.Contains(w.Body.String(),`"code":1`){t.Fatal("administrator cannot test while user access disabled")}
	nativeCalls:=0
	native:=httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter,r *http.Request){nativeCalls++;if r.URL.Path!="/v1beta/models/gemini-native-tts:generateContent"||r.Header.Get("x-goog-api-key")!="gemini-secret"{t.Errorf("native audio routing: %s",r.URL.Path)};var body map[string]any;_=json.NewDecoder(r.Body).Decode(&body);if body["model"]!=nil||body["contents"]==nil||body["generationConfig"].(map[string]any)["speechConfig"]==nil{t.Errorf("native audio body: %+v",body)};w.Header().Set("Content-Type","application/json");_,_=io.WriteString(w,`{"candidates":[{"content":{"parts":[{"inlineData":{"mimeType":"audio/l16;rate=24000","data":"AQIDBA=="}}]}}]}`)}));defer native.Close()
	current,err=service.AdminModelAccess(ctx);if err!=nil{t.Fatal(err)};current.Channels=append(current.Channels,model.ModelChannel{ID:"native",Name:"Gemini",Protocol:"gemini",BaseURL:native.URL,APIKey:"gemini-secret",Enabled:true});current.Models=append(current.Models,model.PublishedModel{ID:"native-audio",Name:"Gemini语音",Kind:"audio",APIMode:"speech",ChannelID:"native",UpstreamModel:"gemini-native-tts",Enabled:true})
	if _,err=service.SaveModelAccess(ctx,current);err!=nil{t.Fatal(err)}
	nativeResponse:=call("/audio/speech",`{"model":"native-audio","contents":[{"parts":[{"text":"你好"}]}],"generationConfig":{"responseModalities":["AUDIO"],"speechConfig":{"voiceConfig":{"prebuiltVoiceConfig":{"voiceName":"Kore"}}}}}`,"")
	if nativeCalls!=1{t.Fatalf("Gemini speech was not dispatched: %s",nativeResponse.Body.String())};if _,mime,_,ok:=canvasInlineAudio(nativeResponse.Body.Bytes());!ok||mime!="audio/l16;rate=24000"{t.Fatalf("Gemini audio could not be restored: %s",nativeResponse.Body.String())}
}
