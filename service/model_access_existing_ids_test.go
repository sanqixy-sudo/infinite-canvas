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
	"reflect"
	"strings"
	"sync"
	"testing"

	"github.com/tigerowo/infinite-canvas/config"
	gm "github.com/tigerowo/infinite-canvas/gateway/model"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

func TestPublishedExistingVideoIDs(t *testing.T) {
	const marker = "EXISTING_VIDEO_IDS_CHILD"
	if os.Getenv(marker) != "1" {
		cmd := exec.Command(os.Args[0], "-test.run=^TestPublishedExistingVideoIDs$", "-test.timeout=45s")
		cmd.Env = append(os.Environ(), marker+"=1")
		if output, err := cmd.CombinedOutput(); err != nil { t.Fatalf("isolated existing IDs: %v\n%s", err, output) }
		return
	}
	config.Cfg = config.Config{StorageDriver:"sqlite", DatabaseDSN:filepath.Join(t.TempDir(), "existing.db"), JWTSecret:"fixture-secret"}
	db, err := repository.DB(); if err != nil { t.Fatal(err) }
	connection, _ := db.DB(); defer connection.Close()
	if err := db.Create(&model.User{ID:"admin", Username:"admin", AffCode:"admin", Role:model.UserRoleAdmin, Status:model.UserStatusActive, Credits:100}).Error; err != nil { t.Fatal(err) }
	ctx := WithUser(context.Background(), model.AuthUser{ID:"admin", Role:model.UserRoleAdmin})
	ids := []string{"004系列/sd2.0(fast933/5-15秒720P)", "特价sd2.0mini(301/4-15秒/720P)"}
	prices := []float64{2.3, 1.8}
	var mu sync.Mutex
	posts := map[string]int{}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" || r.URL.Path != "/v1/videos" || r.URL.RawQuery != "" || r.Header.Get("Authorization") != "Bearer fixture-key" { t.Errorf("ID changed route or frozen credentials: %s %s", r.Method, r.URL); http.Error(w,"bad request",400); return }
		var body struct { Model string `json:"model"`; BillingMode string `json:"billing_mode"` }
		if json.NewDecoder(r.Body).Decode(&body) != nil || body.Model != ids[0] && body.Model != ids[1] || body.BillingMode != gm.TokenModeTotal { t.Errorf("upstream model or existing New protocol changed: %+v",body); http.Error(w,"bad model",400); return }
		mu.Lock(); posts[body.Model]++; count := posts[body.Model]; mu.Unlock()
		w.Header().Set("Content-Type","application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"id":fmt.Sprintf("supplier-%d-%d",len(body.Model),count), "model":body.Model, "status":"completed", "video_url":"https://media.invalid/result.mp4"})
	})); defer upstream.Close()
	no := false
	cfg := model.ModelAccessConfig{ModelAccessSetting:model.ModelAccessSetting{Enabled:false}, Channels:[]model.ModelChannel{{ID:"model-gateway", Name:"已有 New", Protocol:"new-api", BaseURL:upstream.URL, APIKey:"fixture-key", Enabled:true}}}
	for i, id := range ids {
		caps := gm.Capabilities{MaxImages:9, MaxVideos:9, MaxAudios:3, MaxTotal:0, Resolutions:[]string{"720p"}, Ratios:[]string{"9:16","16:9"}, MinDuration:5, MaxDuration:15, GenerateAudio:&no, Watermark:&no}
		if i == 1 { caps.MaxImages,caps.MaxVideos,caps.MaxAudios,caps.MinDuration = 3,0,1,4 }
		cents := []int64{230,180}[i]
		def := gm.ModelDefinition{ID:id, Name:id, Revision:"existing-revision", Capabilities:caps, Pricing:gm.Pricing{Unit:"call", QuantitySource:"successful_task", Currency:"CNY", Per:1, WithoutVideoCents:cents, WithVideoCents:cents, Tiers:[]gm.PriceTier{{Resolution:"720p",WithoutVideoCents:cents,WithVideoCents:cents}}}}
		cfg.Models = append(cfg.Models, model.PublishedModel{ID:id, Name:id, ChannelID:"model-gateway", UpstreamModel:id, Kind:"video", APIMode:"video", Enabled:true, Video:&model.ModelAccessVideo{Definition:def, Policy:model.GatewayPolicy{Model:id, Enabled:true, Mode:"multiplier", Multiplier:1, CreditsPerYuan:1, Tiers:[]model.GatewayPriceTier{}}}})
	}
	// An already accepted task has the original snapshot shape, with no upstream aliases.
	oldSnapshot, _ := json.Marshal(gatewayTaskSnapshot{ConnectionType:"new-api", BaseURL:upstream.URL, APIKey:"fixture-key", Request:gm.Request{RequestID:"existing-request",Model:ids[0],Parameters:gm.Parameters{Resolution:"720p",Ratio:"9:16",Duration:5}}, gatewayBilling:gatewayBilling{Unit:"call",QuantitySource:"successful_task",UnitPrice:2.3,ReserveUnits:1}})
	oldTask, _, err := repository.ReserveGatewayTask(model.VideoTask{ID:"gateway-existing",UserID:"admin",Model:ids[0],ChannelID:"model-gateway",Status:"queued",BillingStatus:"reserved",ReservedCredits:2.3,GatewaySnapshot:string(oldSnapshot),GatewayRequestHash:"existing",CreatedAt:now(),UpdatedAt:now()},model.CreditLog{ID:"existing-debit",UserID:"admin",Amount:-2.3,CreatedAt:now()}); if err != nil { t.Fatal(err) }
	saved, err := SaveModelAccess(ctx,cfg); if err != nil { t.Fatal(err) }
	public, err := PublicSettings(); if err != nil { t.Fatal(err) }
	if !reflect.DeepEqual(public.ModelChannel.AvailableModels,ids) || *public.ModelChannel.AllowUserRemoteChannel || len(public.ModelChannel.Channels)!=1 || public.ModelChannel.Channels[0].ID!="model-gateway" { t.Fatalf("existing public selection/access changed: %+v",public.ModelChannel) }
	newTasks := []model.VideoTask{}
	for i, id := range ids {
		published := public.ModelChannel.Channels[0].GatewayModels[i]
		if saved.Models[i].ID!=id || saved.Models[i].UpstreamModel!=id || public.ModelChannel.Channels[0].ModelUpstreamModels[id]!=id || !reflect.DeepEqual(published.Capabilities,cfg.Models[i].Video.Definition.Capabilities) || published.Sale.Tiers[0].WithoutVideoCredits!=prices[i] || published.Sale.Tiers[0].WithVideoCredits!=prices[i] { t.Fatal("catalog ID, capability or price changed") }
		req := gm.Request{RequestID:fmt.Sprintf("new-request-%d",i),Model:id,Revision:published.Revision,Prompt:"fixture",Parameters:gm.Parameters{Resolution:"720p",Ratio:"9:16",Duration:published.Capabilities.MinDuration,GenerateAudio:&no,Watermark:&no}}
		quote, err := QuoteGatewayTask(ctx,req); if err != nil || quote["reserveCredits"]!=prices[i] { t.Fatalf("original quote changed: %+v %v",quote,err) }
		result, err := SubmitGatewayTask(ctx,GatewaySubmit{Request:req,QuoteID:quote["quoteId"].(string),Source:"canvas"}); if err != nil { t.Fatal(err) }
		task, found, err := repository.GetUserVideoTask("admin",result["id"].(string)); if err != nil || !found { t.Fatal("accepted task missing") }; newTasks=append(newTasks,task)
	}
	for _, invalid := range []string{"", " ", " valid", "valid ", "\nvalid", "valid\r\n", "x\x00y", "x\x7fy", "x\u0085y", strings.Repeat("a",129), strings.Repeat("界",43), string([]byte{0xff})} {
		bad := saved; bad.Models=append([]model.PublishedModel{},saved.Models...); bad.Models[0].ID=invalid
		if _,err:=SaveModelAccess(ctx,bad);err==nil { t.Fatalf("invalid published ID accepted: %q",invalid) }
	}
	bad := saved; bad.Channels=append([]model.ModelChannel{},saved.Channels...); bad.Channels[0].ID=ids[0]
	if _,err:=SaveModelAccess(ctx,bad);err==nil { t.Fatal("channel ID constraints were relaxed") }
	// Subsequent configuration changes cannot alter either old or new accepted tasks.
	saved.Channels[0].APIKey="replacement-key"; saved.Models[0].Video.Policy.Multiplier=2
	if _,err=SaveModelAccess(ctx,saved);err!=nil { t.Fatal(err) }
	unchanged,_,err:=repository.GetUserVideoTask("admin",oldTask.ID);if err!=nil||unchanged.GatewaySnapshot!=string(oldSnapshot){t.Fatal("existing snapshot was rewritten")}
	for _,task:=range append(newTasks,oldTask) { update,err:=PollGatewayVideoTask(ctx,task);if err!=nil{t.Fatal(err)};if err=applyGatewayPoll(task,update);err!=nil{t.Fatal(err)};if err=applyGatewayPoll(task,update);err!=nil{t.Fatal(err)} }
	var user model.User;if err=db.First(&user,"id = ?","admin").Error;err!=nil||user.Credits!=93.6{t.Fatalf("original fixed-call settlement changed: %v %v",user.Credits,err)}
	mu.Lock();defer mu.Unlock();if posts[ids[0]]!=2||posts[ids[1]]!=1{t.Fatalf("unexpected dispatch or model rewrite: %+v",posts)}
}
