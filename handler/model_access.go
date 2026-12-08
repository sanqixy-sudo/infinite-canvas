package handler

import (
	"encoding/json"
	"net/http"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/service"
)

func AdminModelAccess(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Method == http.MethodPut {
		var cfg model.ModelAccessConfig
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20)).Decode(&cfg) != nil {
			Fail(w, "配置格式错误")
			return
		}
		result, err := service.SaveModelAccess(r.Context(), cfg)
		if err != nil {
			FailError(w, err)
			return
		}
		OK(w, result)
		return
	}
	result, err := service.AdminModelAccess(r.Context())
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, result)
}

func AdminModelAccessChannelCatalog(w http.ResponseWriter, r *http.Request) {
	var input struct {
		ChannelID string `json:"channelId"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&input) != nil {
		Fail(w, "请选择渠道")
		return
	}
	result, err := service.AdminModelAccessChannelCatalog(r.Context(), input.ChannelID)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, result)
}

func AdminModelAccessChannelTest(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var input model.ModelAccessProbeRequest
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&input) != nil {
		Fail(w, "检测参数格式错误")
		return
	}
	result, err := service.AdminModelAccessChannelTest(r.Context(), input)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, result)
}
