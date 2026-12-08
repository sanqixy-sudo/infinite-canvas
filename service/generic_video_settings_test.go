package service

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/tigerowo/infinite-canvas/config"
	gm "github.com/tigerowo/infinite-canvas/gateway/model"
	gs "github.com/tigerowo/infinite-canvas/gateway/service"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

func genericVideoTestSettings() model.GatewaySettings {
	def:=gs.DefaultModel().ModelDefinition
	def.Capabilities.Resolutions=[]string{"720p","1080p"}
	def.Capabilities.Ratios=[]string{"16:9","9:16","adaptive"}
	def.Capabilities.MaxVideos=6
	def.Pricing.Tiers=nil
	return model.GatewaySettings{ConnectionType:model.GatewayConnectionNewAPI,Catalog:[]gm.ModelDefinition{def},Models:[]model.GatewayPolicy{{Model:def.ID,Enabled:true,Mode:"multiplier",Multiplier:1,CreditsPerYuan:1}}}
}

func TestGenericVideoCatalogRevisionAndConnectionModes(t *testing.T) {
	cfg:=genericVideoTestSettings();original:=cfg.Catalog[0].Revision
	if err:=prepareGatewayCatalog(&cfg,model.GatewaySettings{});err!=nil{t.Fatal(err)}
	revision:=cfg.Catalog[0].Revision
	if revision==original||!strings.HasPrefix(revision,"new-api-"){t.Fatal("browser revision was trusted")}
	cfg.Catalog[0].Revision="browser-forged-version"
	if err:=prepareGatewayCatalog(&cfg,model.GatewaySettings{});err!=nil{t.Fatal(err)}
	if cfg.Catalog[0].Revision!=revision{t.Fatal("client revision changed the server revision")}
	cfg.Catalog[0].Capabilities.MaxVideos++
	if err:=prepareGatewayCatalog(&cfg,model.GatewaySettings{});err!=nil{t.Fatal(err)}
	if cfg.Catalog[0].Revision==revision{t.Fatal("capability changes must change revision")}
	revision=cfg.Catalog[0].Revision;cfg.Catalog[0].Pricing.WithoutVideoCents++
	if err:=prepareGatewayCatalog(&cfg,model.GatewaySettings{});err!=nil{t.Fatal(err)}
	if cfg.Catalog[0].Revision==revision{t.Fatal("price changes must change revision")}
	previous:=model.GatewaySettings{Catalog:[]gm.ModelDefinition{gs.DefaultModel().ModelDefinition}}
	cfg=genericVideoTestSettings();cfg.ConnectionType=""
	if err:=prepareGatewayCatalog(&cfg,previous);err!=nil{t.Fatal(err)}
	if cfg.ConnectionType!="gateway"||cfg.Catalog[0].Revision!=previous.Catalog[0].Revision{t.Fatal("omitted connection type must retain the synchronized gateway catalog")}
	previous.ConnectionType="new-api"
	if err:=prepareGatewayCatalog(&cfg,previous);err!=nil||len(cfg.Catalog)!=0{t.Fatal("switching to gateway must not trust the former manual catalog",err)}
	cfg.ConnectionType="unsupported"
	if prepareGatewayCatalog(&cfg,previous)==nil{t.Fatal("unknown connection type accepted")}
}

func TestGenericVideoCatalogValidation(t *testing.T) {
	cases:=map[string]func(*model.GatewaySettings){
		"duplicate":func(c *model.GatewaySettings){c.Catalog=append(c.Catalog,c.Catalog[0])},
		"variants":func(c *model.GatewaySettings){c.Catalog[0].Variants=[]gm.VariantDefinition{{ID:"720p"}}},
		"resolution":func(c *model.GatewaySettings){c.Catalog[0].Capabilities.Resolutions=[]string{"720x1280"}},
		"ratio":func(c *model.GatewaySettings){c.Catalog[0].Capabilities.Ratios=[]string{"0:16"}},
		"large-ratio":func(c *model.GatewaySettings){c.Catalog[0].Capabilities.Ratios=[]string{"10000:1"}},
		"limits":func(c *model.GatewaySettings){c.Catalog[0].Capabilities.MaxVideos=1001},
		"pricing":func(c *model.GatewaySettings){c.Catalog[0].Pricing.TokenMode="unknown"},
	}
	for name,mutate:=range cases{t.Run(name,func(t *testing.T){cfg:=genericVideoTestSettings();mutate(&cfg);if prepareGatewayCatalog(&cfg,model.GatewaySettings{})==nil{t.Fatal("invalid catalog accepted")}})}
}

func TestGenericVideoSettingsSaveAndPublicIsolation(t *testing.T) {
	const child="GENERIC_VIDEO_SETTINGS_TEST_CHILD"
	if os.Getenv(child)!="1"{cmd:=exec.Command(os.Args[0],"-test.run=^TestGenericVideoSettingsSaveAndPublicIsolation$","-test.timeout=30s");cmd.Env=append(os.Environ(),child+"=1");if output,err:=cmd.CombinedOutput();err!=nil{t.Fatalf("isolated settings: %v\n%s",err,output)};return}
	config.Cfg=config.Config{StorageDriver:"sqlite",DatabaseDSN:filepath.Join(t.TempDir(),"settings.db")}
	t.Cleanup(func(){ database,err:=repository.DB();if err!=nil{return};connection,err:=database.DB();if err==nil{_ = connection.Close()} })
	var requests atomic.Int32
	server:=httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter,r *http.Request){requests.Add(1);w.WriteHeader(http.StatusInternalServerError)}));defer server.Close()
	ctx:=WithUser(t.Context(),model.AuthUser{ID:"admin",Role:model.UserRoleAdmin})
	cfg:=genericVideoTestSettings();cfg.Enabled=true;cfg.BaseURL=server.URL;cfg.APIKey="test-private-new-key"
	saved,err:=SaveGatewaySettings(ctx,cfg);if err!=nil{t.Fatal(err)}
	if saved.APIKey!=""||!saved.HasAPIKey||saved.ConnectionType!="new-api"{t.Fatal("admin response exposed credentials or lost connection type")}
	if _,err:=SyncGatewayModels(ctx);err==nil||!strings.Contains(err.Error(),"手动"){t.Fatalf("manual New catalog must not sync: %v",err)}
	if requests.Load()!=0{t.Fatal("manual catalog triggered an upstream request")}
	if _,err:=SaveGatewaySettings(ctx,saved);err!=nil{t.Fatal(err)}
	changed:=saved;changed.BaseURL="https://different.example.com"
	if _,err:=SaveGatewaySettings(ctx,changed);err==nil{t.Fatal("changing service origin silently reused the old API key")}
	changed=saved;changed.ConnectionType="gateway";changed.Models=nil
	if _,err:=SaveGatewaySettings(ctx,changed);err==nil{t.Fatal("changing connection type silently reused the old API key")}
	stored,err:=repository.GetSettings();if err!=nil{t.Fatal(err)}
	if stored.Private.Gateway.APIKey!=cfg.APIKey{t.Fatal("masked key was not preserved")}
	public:=model.PublicSetting{};appendGatewayPublic(&public,stored.Private.Gateway)
	encoded,_:=json.Marshal(public)
	if strings.Contains(string(encoded),cfg.APIKey)||strings.Contains(string(encoded),cfg.BaseURL){t.Fatal("public config leaked service URL or key")}
	if len(public.ModelChannel.Channels)!=1||public.ModelChannel.Channels[0].Name!="通用视频 · 直连 New"{t.Fatal("generic New models were not published")}
	if _,err:=SaveGatewaySettings(WithUser(t.Context(),model.AuthUser{ID:"user",Role:model.UserRoleUser}),cfg);err==nil{t.Fatal("non-admin changed the model catalog")}
}
