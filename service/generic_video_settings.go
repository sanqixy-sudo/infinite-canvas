package service

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"regexp"
	"strings"

	gm "github.com/tigerowo/infinite-canvas/gateway/model"
	gs "github.com/tigerowo/infinite-canvas/gateway/service"
	"github.com/tigerowo/infinite-canvas/model"
)

var genericVideoResolution = regexp.MustCompile(`^[1-9][0-9]{1,4}p$`)
var genericVideoRatio = regexp.MustCompile(`^[1-9][0-9]{0,3}:[1-9][0-9]{0,3}$`)

func gatewayConnectionType(value string) string {
	if value == "" { return model.GatewayConnectionGateway }
	return value
}

func prepareGatewayCatalog(cfg *model.GatewaySettings, previous model.GatewaySettings) error {
	cfg.ConnectionType = gatewayConnectionType(strings.TrimSpace(cfg.ConnectionType))
	switch cfg.ConnectionType {
	case model.GatewayConnectionGateway:
		// Gateway catalogs are trusted only after server-to-server synchronization.
		cfg.Catalog = nil
		if gatewayConnectionType(previous.ConnectionType) == model.GatewayConnectionGateway { cfg.Catalog = previous.Catalog }
		return nil
	case model.GatewayConnectionNewAPI:
	default:
		return safeMessageError{message:"连接方式仅支持 New 直连或模型网关"}
	}
	cfg.Catalog = append([]gm.ModelDefinition{},cfg.Catalog...)
	seen := map[string]bool{}
	for i := range cfg.Catalog {
		def := &cfg.Catalog[i]
		def.ID,def.Name,def.Group = strings.TrimSpace(def.ID),strings.TrimSpace(def.Name),strings.TrimSpace(def.Group)
		if seen[def.ID] { return safeMessageError{message:"模型目录 ID 重复："+def.ID} }; seen[def.ID] = true
		if len(def.Variants)>0 { return safeMessageError{message:"New 直连暂不支持多规格 variants，请按实际 New 模型 ID 分别配置单模型"} }
		// The client may edit a definition, but cannot choose its capability/price revision.
		def.Revision = "new-api"
		if err:=gs.ValidateDefinition(*def);err!=nil{return safeMessageError{message:"模型 "+def.ID+"："+err.Error()}}
		for _,resolution:=range def.Capabilities.Resolutions { if !genericVideoResolution.MatchString(resolution){return safeMessageError{message:"分辨率须为数字加 p，例如 480p、720p、1080p"}} }
		for _,ratio:=range def.Capabilities.Ratios { if ratio!="adaptive"&&!genericVideoRatio.MatchString(ratio){return safeMessageError{message:"比例须为 1–9999 的正整数比（例如 16:9）或 adaptive"}} }
		def.Revision = ""
		encoded,err:=json.Marshal(def);if err!=nil{return err}
		sum:=sha256.Sum256(encoded)
		def.Revision="new-api-"+hex.EncodeToString(sum[:])
	}
	return nil
}
