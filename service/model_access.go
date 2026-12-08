package service

import (
	"context"
	"errors"
	"fmt"
	"math"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	gm "github.com/tigerowo/infinite-canvas/gateway/model"
	gs "github.com/tigerowo/infinite-canvas/gateway/service"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

var modelAccessChannelID = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$`)
var modelAccessSize = regexp.MustCompile(`^[1-9][0-9]{1,4}x[1-9][0-9]{1,4}$`)

func AdminModelAccess(ctx context.Context) (model.ModelAccessConfig, error) {
	if _, err := commerceUser(ctx, true); err != nil { return model.ModelAccessConfig{}, err }
	s, err := repository.GetSettings()
	return publicModelAccess(model.ModelAccessConfig{ModelAccessSetting:s.Private.ModelAccess, Channels:s.Private.Channels}), err
}

func AdminModelAccessChannelCatalog(ctx context.Context,channelID string)([]gm.ModelDefinition,error){
	if _,err:=commerceUser(ctx,true);err!=nil{return nil,err};settings,err:=repository.GetSettings();if err!=nil{return nil,err}
	for _,channel:=range settings.Private.Channels{if channel.ID!=channelID{continue};channel=previewChannelKey(channel);if channel.Protocol!="gateway"||channel.APIKey==""{return nil,safeMessageError{message:"请选择已保存密钥的模型网关渠道"}};var catalog []gm.ModelDefinition;if err:=gatewayCall(ctx,model.GatewaySettings{BaseURL:channel.BaseURL,APIKey:channel.APIKey},"GET","/v1/models",nil,&catalog);err!=nil{return nil,err};if len(catalog)>500{return nil,safeMessageError{message:"网关模型目录超出限制"}};seen:=map[string]bool{};for _,def:=range catalog{if seen[def.ID]||gs.ValidateDefinition(def)!=nil{return nil,safeMessageError{message:"网关返回无效模型能力或价格目录"}};seen[def.ID]=true};return catalog,nil}
	return nil,safeMessageError{message:"渠道不存在"}
}

func publicModelAccess(cfg model.ModelAccessConfig) model.ModelAccessConfig {
	cfg.Channels = slices.DeleteFunc(slices.Clone(cfg.Channels),func(ch model.ModelChannel)bool{return isWorkflowChannelProtocol(ch.Protocol)})
	if cfg.Channels == nil { cfg.Channels = []model.ModelChannel{} }
	if cfg.Models == nil { cfg.Models = []model.PublishedModel{} }
	for i := range cfg.Channels { cfg.Channels[i] = hideChannelKeys(cfg.Channels[i]) }
	return cfg
}

func modelAccessAddress(raw string) (*url.URL,error) {
	u, err := url.Parse(raw)
	if err != nil || u.Hostname()=="" || u.User!=nil || u.RawQuery!="" || u.Fragment!="" || (u.Scheme!="https" && u.Scheme!="http") || strings.Contains(raw,"\\") { return nil,safeMessageError{message:"接口地址须为不含凭据、查询参数的 HTTP(S) 地址"} }
	return u,nil
}

func SaveModelAccess(ctx context.Context, cfg model.ModelAccessConfig) (model.ModelAccessConfig,error) {
	if _, err := commerceUser(ctx,true); err != nil { return cfg,err }
	s,err := repository.GetSettings(); if err!=nil{return cfg,err}
	if cfg.Revision!=s.Private.ModelAccess.Revision{return cfg,safeMessageError{message:repository.ErrGatewaySettingsChanged.Error()}}
	if len(cfg.Channels)>100 || len(cfg.Models)>500{return cfg,safeMessageError{message:"最多配置 100 个渠道和 500 个发布模型"}}
	channels:=map[string]model.ModelChannel{}
	for i:=range cfg.Channels {
		ch:=&cfg.Channels[i];ch.ID=strings.TrimSpace(ch.ID);ch.Name=strings.TrimSpace(ch.Name);ch.Protocol=strings.TrimSpace(ch.Protocol);ch.BaseURL=strings.TrimRight(strings.TrimSpace(ch.BaseURL),"/");ch.MediaBaseURL=strings.TrimRight(strings.TrimSpace(ch.MediaBaseURL),"/")
		if !modelAccessChannelID.MatchString(ch.ID)||ch.Name==""||len(ch.Name)>120{return cfg,safeMessageError{message:"渠道须有唯一 ID 和不超过 120 字的名称"}}
		if _,ok:=channels[ch.ID];ok{return cfg,safeMessageError{message:"渠道 ID 重复"}}
		if !slices.Contains(modelProtocolIDs,ch.Protocol)&&ch.Protocol!="new-api"&&ch.Protocol!="gateway"{return cfg,safeMessageError{message:"不支持的渠道协议"}}
		address,e:=modelAccessAddress(ch.BaseURL);if e!=nil{return cfg,e}
		if ch.Protocol=="gateway"&&strings.HasSuffix(strings.TrimRight(address.Path,"/"),"/v1"){return cfg,safeMessageError{message:"视频中间件请填写根地址，不带末尾 /v1"}}
		if ch.MediaBaseURL!=""{media,e:=modelAccessAddress(ch.MediaBaseURL);if e!=nil||media.Scheme!="https"{return cfg,safeMessageError{message:"本地参考素材访问地址须为 HTTPS"}}}
		var old model.ModelChannel;for _,candidate:=range s.Private.Channels{if candidate.ID==ch.ID{old=candidate;break}}
		if err:=prepareChannelKeys(ch,old);err!=nil{return cfg,err}
		if ch.Timeout==0{ch.Timeout=600};if ch.Timeout<1||ch.Timeout>6000{return cfg,safeMessageError{message:"渠道超时须在 1 到 6000 秒之间"}}
		if _,err:=ParameterTranslationModels(ch.ParameterTranslation);err!=nil{return cfg,safeMessageError{message:err.Error()}}
		ch.Weight=1;ch.Models=[]string{};ch.ModelCapabilities=map[string]string{};ch.HasAPIKey=false;ch.PublishedModel=nil
		channels[ch.ID]=*ch
	}
	seen:=map[string]model.PublishedModel{}
	for i:=range cfg.Models {
		m:=&cfg.Models[i];m.Name=strings.TrimSpace(m.Name);m.UpstreamModel=strings.TrimSpace(m.UpstreamModel)
		// Model IDs are opaque provider/catalog values, not channel IDs or URL paths.
		if m.ID==""||len(m.ID)>128||!utf8.ValidString(m.ID)||m.ID!=strings.TrimSpace(m.ID)||strings.ContainsFunc(m.ID,unicode.IsControl){return cfg,safeMessageError{message:"发布模型 ID 须为 1 到 128 字节的文字，不能包含控制字符或首尾空白"}}
		if m.Name==""||len(m.Name)>120||m.UpstreamModel==""||len(m.UpstreamModel)>256{return cfg,safeMessageError{message:"发布模型须填写名称和真实上游模型 ID"}}
		if _,ok:=seen[m.ID];ok{return cfg,safeMessageError{message:"发布模型 ID 重复"}}
		ch,ok:=channels[m.ChannelID];if !ok{return cfg,safeMessageError{message:"发布模型绑定的渠道不存在"}}
		if !slices.Contains([]string{"text","image","video","audio"},m.Kind){return cfg,safeMessageError{message:"请选择文字、图片、视频或音频能力"}}
		if m.APIMode==""{m.APIMode=map[string]string{"text":"chat","image":"images","video":"video","audio":"speech"}[m.Kind]}
		valid:=m.Kind=="text"&&(m.APIMode=="chat"||m.APIMode=="responses")||m.Kind=="image"&&(m.APIMode=="images"||m.APIMode=="chat"||m.APIMode=="responses")||m.Kind=="video"&&m.APIMode=="video"||m.Kind=="audio"&&m.APIMode=="speech"
		if !valid{return cfg,safeMessageError{message:"模型能力与请求格式不匹配"}}
		if IsGeminiChannel(ch)&&((m.Kind=="text"&&m.APIMode!="chat")||(m.Kind=="image"&&m.APIMode!="images")){return cfg,safeMessageError{message:"Gemini 原生文字使用 Chat 格式、图片使用 Images 格式"}}
		if math.IsNaN(m.Credits)||math.IsInf(m.Credits,0)||m.Credits<0||m.Credits>100000000||math.Abs(m.Credits-normalizeCredits(m.Credits))>1e-9{return cfg,safeMessageError{message:"模型售价须为非负算力点，最多两位小数"}}
		if m.Capabilities.MaxImages<0||m.Capabilities.MaxImages>32{return cfg,safeMessageError{message:"参考图片数量须在 0 到 32 之间"}}
		if m.Kind=="image"&&m.Capabilities.ImageEdit&&m.Capabilities.MaxImages==0||m.Kind=="text"&&m.Capabilities.Vision&&m.Capabilities.MaxImages==0{return cfg,safeMessageError{message:"启用图片输入后须设置图片数量上限"}}
		opts:=m.RequestOptions
		translated,_:=ParameterTranslationModels(ch.ParameterTranslation)
		if m.Enabled&&slices.Contains(translated,m.UpstreamModel)&&(m.Kind!="image"&&m.Kind!="audio"||m.Kind=="image"&&m.APIMode!="images"||opts!=(model.ModelRequestOptions{})){return cfg,safeMessageError{message:"高级转译仅支持无固定请求参数的 Images 图片或 Speech 音频模型，请核对脚本后发布"}}
		if opts.ResponseFormat!=""&&opts.ResponseFormat!="url"&&opts.ResponseFormat!="b64_json"{return cfg,safeMessageError{message:"图片返回格式仅支持 URL 或 Base64"}}
		if opts.Size!=""&&!modelAccessSize.MatchString(opts.Size){return cfg,safeMessageError{message:"固定图片尺寸须为 1024x1024 等像素格式"}}
		if opts.MaxTokens<0||opts.MaxTokens>1000000||len(opts.Quality)>32{return cfg,safeMessageError{message:"模型请求参数超出允许范围"}}
		if m.Kind=="video" {
			if ch.Protocol!="new-api"&&ch.Protocol!="gateway"{return cfg,safeMessageError{message:"视频请选择 New 或模型网关渠道"}}
			for _,old:=range s.Private.ModelAccess.Models{if old.ID==m.ID&&(old.ChannelID!=m.ChannelID||old.UpstreamModel!=m.UpstreamModel){if m.Enabled{return cfg,safeMessageError{message:"视频绑定已变化，请先保存未发布草稿，核对新渠道能力和价格后再发布"}};if ch.Protocol=="new-api"{m.Video=nil}}}
			if m.Video==nil{if m.Enabled{return cfg,safeMessageError{message:"视频模型须配置能力和计费规则"}};seen[m.ID]=*m;continue}
			m.Video.Definition.ID,m.Video.Definition.Name=m.ID,m.Name;m.Video.Policy.Model,m.Video.Policy.Enabled=m.ID,m.Enabled
			if m.Enabled{if ch.Protocol=="new-api"{temp:=model.GatewaySettings{ConnectionType:"new-api",Catalog:[]gm.ModelDefinition{m.Video.Definition}};if e:=prepareGatewayCatalog(&temp,model.GatewaySettings{});e!=nil{return cfg,e};m.Video.Definition=temp.Catalog[0]}else if e:=gs.ValidateDefinition(m.Video.Definition);e!=nil{return cfg,safeMessageError{message:e.Error()}}
			if _,e:=gatewaySale(m.Video.Definition,m.Video.Policy);e!=nil{return cfg,safeMessageError{message:e.Error()}}}
		} else { if ch.Protocol=="gateway"{return cfg,safeMessageError{message:"模型网关协议仅用于视频；图文音频请选择 OpenAI、New 或对应协议"}};m.Video=nil }
		seen[m.ID]=*m
		for j:=range cfg.Channels{if cfg.Channels[j].ID==m.ChannelID{cfg.Channels[j].Models=append(cfg.Channels[j].Models,m.ID);cfg.Channels[j].ModelCapabilities[m.ID]=m.Kind}}
	}
	for kind,id:=range map[string]string{"text":cfg.Defaults.Text,"image":cfg.Defaults.Image,"video":cfg.Defaults.Video,"audio":cfg.Defaults.Audio}{if id==""{continue};m,ok:=seen[id];if !ok||!m.Enabled||m.Kind!=kind||!channels[m.ChannelID].Enabled{return cfg,safeMessageError{message:"默认模型须为对应类型且已经发布"}}}
	expected:=cfg.Revision;cfg.Revision=newID("models")
	if err:=repository.SaveModelAccess(expected,cfg,now());err!=nil{if errors.Is(err,repository.ErrGatewaySettingsChanged){return cfg,safeMessageError{message:err.Error()}};return cfg,err}
	return publicModelAccess(cfg),nil
}

func resolvePublishedModel(settings model.Settings,id,channelID string)(model.PublishedModel,model.ModelChannel,error){
	for _,m:=range settings.Private.ModelAccess.Models{if m.ID!=id||!m.Enabled{continue};if channelID!=""&&channelID!=m.ChannelID{return m,model.ModelChannel{},safeMessageError{message:"指定模型渠道不可用"}};for _,ch:=range settings.Private.Channels{if ch.ID==m.ChannelID&&ch.Enabled&&len(activeChannelKeys(ch))>0&&ch.BaseURL!=""{ch.PublishedModel=&m;return m,previewChannelKey(ch),nil}}}
	return model.PublishedModel{},model.ModelChannel{},safeMessageError{message:"模型未开放或绑定渠道不可用"}
}

func modelAccessVideoConfig(settings model.Settings,id string)(model.GatewaySettings,model.PublishedModel,model.ModelChannel,error){
	m,ch,err:=resolvePublishedModel(settings,id,"");if err!=nil{return model.GatewaySettings{},m,ch,err};if m.Kind!="video"||m.Video==nil{return model.GatewaySettings{},m,ch,safeMessageError{message:"请选择已发布的视频模型"}}
	def:=m.Video.Definition;def.ID=m.ID;def.Name=m.Name;def.Revision="access-"+gatewayHash([]any{m,ch.Protocol,ch.BaseURL})
	policy:=m.Video.Policy;policy.Model=m.ID;policy.Enabled=m.Enabled
	return model.GatewaySettings{ConnectionType:ch.Protocol,Enabled:true,BaseURL:ch.BaseURL,APIKey:ch.APIKey,MediaBaseURL:ch.MediaBaseURL,Catalog:[]gm.ModelDefinition{def},Models:[]model.GatewayPolicy{policy}},m,ch,nil
}

func projectModelAccess(settings model.Settings) model.PublicSetting {
	pub:=settings.Public;cfg:=settings.Private.ModelAccess;mc:=&pub.ModelChannel
	mc.AvailableModels=[]string{};mc.Channels=publicChannelInfos(settings.Private.Channels,nil,mc.AvailableWorkflows);mc.ModelCosts=[]model.ModelCost{};for _,cost:=range settings.Public.ModelChannel.ModelCosts{if slices.Contains(mc.AvailableWorkflows,cost.Model){mc.ModelCosts=append(mc.ModelCosts,cost)}}
	mc.DefaultModel=cfg.Defaults.Text;mc.DefaultImageModel=cfg.Defaults.Image;mc.DefaultVideoModel=cfg.Defaults.Video;mc.DefaultTextModel=cfg.Defaults.Text;mc.DefaultAudioModel=cfg.Defaults.Audio;mc.AllowUserRemoteChannel=&cfg.Enabled
	for _,ch:=range settings.Private.Channels{
		if isWorkflowChannelProtocol(ch.Protocol)||!ch.Enabled||len(activeChannelKeys(ch))==0{continue}
		info:=model.PublicModelChannelInfo{ID:ch.ID,Protocol:ch.Protocol,Name:ch.Name,Enabled:true,Weight:1,Timeout:ch.Timeout,Models:[]string{},ModelCapabilities:map[string]string{},ModelNames:map[string]string{},ModelUpstreamModels:map[string]string{},ModelAPIModes:map[string]string{},ModelRequestOptions:map[string]model.ModelRequestOptions{},ModelAccessCapabilities:map[string]model.ModelAccessCapabilities{}}
		for _,m:=range cfg.Models{if !m.Enabled||m.ChannelID!=ch.ID{continue};if m.Kind=="video"{video,_,_,err:=modelAccessVideoConfig(settings,m.ID);if err!=nil{continue};target:=model.PublicSetting{};appendGatewayPublic(&target,video);if len(target.ModelChannel.Channels)==0{continue};info.GatewayModels=append(info.GatewayModels,target.ModelChannel.Channels[0].GatewayModels...);mc.ModelCosts=append(mc.ModelCosts,target.ModelChannel.ModelCosts...)}else{mc.ModelCosts=append(mc.ModelCosts,model.ModelCost{Model:m.ID,Credits:m.Credits,BillingUnit:"call"})};info.Models=append(info.Models,m.ID);info.ModelCapabilities[m.ID]=m.Kind;info.ModelNames[m.ID]=m.Name;info.ModelUpstreamModels[m.ID]=m.UpstreamModel;info.ModelAPIModes[m.ID]=m.APIMode;info.ModelRequestOptions[m.ID]=m.RequestOptions;info.ModelAccessCapabilities[m.ID]=m.Capabilities;mc.AvailableModels=append(mc.AvailableModels,m.ID)}
		translated,_:=ParameterTranslationModels(ch.ParameterTranslation);for _,id:=range info.Models{if slices.Contains(translated,info.ModelUpstreamModels[id]){info.ParameterTranslationModels=append(info.ParameterTranslationModels,id)}}
		if len(info.Models)>0{mc.Channels=append(mc.Channels,info)}
	}
	return pub
}

func publishedModelError(message string) error { return safeMessageError{message:fmt.Sprintf("模型配置：%s",message)} }
