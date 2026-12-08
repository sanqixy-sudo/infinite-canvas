package service

import (
	"testing"

	"github.com/tigerowo/infinite-canvas/gateway/model"
)

func TestGenericDefinitionDoesNotInheritNamedPluginLimits(t *testing.T) {
	def:=DefaultModel().ModelDefinition
	def.Capabilities.Resolutions=[]string{"1080p"}
	def.Capabilities.Ratios=[]string{"16:9","adaptive"}
	def.Capabilities.MaxVideos=8
	def.Capabilities.AudioOnly=true
	def.Capabilities.MaxDuration=45
	def.Pricing.Tiers=nil
	if err:=ValidateDefinition(def);err!=nil{t.Fatal("generic definitions use configured capabilities",err)}
	req:=validRequest();req.Parameters=model.Parameters{Resolution:"1080p",Ratio:"16:9",Duration:40}
	for range 8{req.Inputs=append(req.Inputs,model.Input{Kind:"video",URL:"https://example.com/v.mp4"})}
	if err:=ValidateRequest(def,req);err!=nil{t.Fatal(err)}
	if (&Service{}).validateRoute("",def.ID,NewTokenAdapter,def.Capabilities,def.Pricing,false)==nil{t.Fatal("the dedicated plugin must still reject these capabilities")}
	req.Inputs=append(req.Inputs,model.Input{Kind:"video",URL:"https://example.com/extra.mp4"})
	if ValidateRequest(def,req)==nil{t.Fatal("configured limits must still be enforced")}
}

func TestGenerateAudioCapabilityRejectsUnsupportedOption(t *testing.T) {
	def:=DefaultModel().ModelDefinition;req:=validRequest()
	yes,no:=true,false
	def.Capabilities.GenerateAudio=&no;req.Parameters.GenerateAudio=&yes
	if ValidateRequest(def,req)==nil{t.Fatal("disabled audio generation was accepted")}
	req.Parameters.GenerateAudio=&no
	if err:=ValidateRequest(def,req);err!=nil{t.Fatal(err)}
	def.Capabilities.GenerateAudio=nil;req.Parameters.GenerateAudio=&yes
	if err:=ValidateRequest(def,req);err!=nil{t.Fatal("unspecified capability must retain existing behavior",err)}
}

func TestSuanliPerCallReferenceLimits(t *testing.T) {
	for _, limits := range [][4]int{{3, 0, 1, 4}, {9, 3, 3, 5}} {
		def := DefaultModel().ModelDefinition
		def.ID, def.Name = "public-alias", "公开显示名称"
		def.Capabilities.MaxImages, def.Capabilities.MaxVideos, def.Capabilities.MaxAudios, def.Capabilities.MinDuration = limits[0], limits[1], limits[2], limits[3]
		def.Pricing = model.Pricing{Unit:"call", Currency:"CNY", Per:1, QuantitySource:"successful_task", Tiers:[]model.PriceTier{{Resolution:"720p", WithoutVideoCents:100, WithVideoCents:100}}}
		req := model.Request{RequestID:"example", Model:def.ID, Revision:def.Revision, Prompt:"示例描述", Parameters:model.Parameters{Resolution:"720p", Ratio:"9:16", Duration:limits[3]}}
		for i, kind := range []string{"image", "video", "audio"} { for range limits[i] { req.Inputs=append(req.Inputs, model.Input{Kind:kind, Role:"reference_"+kind, URL:"https://media.example.com/reference"}) } }
		if err:=ValidateRequest(def,req);err!=nil { t.Fatal(err) }
		for _,kind:=range []string{"image","video","audio"} {
			extra:=req;extra.Inputs=append(append([]model.Input{},req.Inputs...),model.Input{Kind:kind,Role:"reference_"+kind,URL:"https://media.example.com/extra"})
			if ValidateRequest(def,extra)==nil { t.Fatal("excess input was accepted",limits,kind) }
		}
	}
}
