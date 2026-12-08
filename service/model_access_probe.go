package service

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

var modelAccessProbeHTTP = &http.Client{Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

func AdminModelAccessChannelTest(ctx context.Context, input model.ModelAccessProbeRequest) (model.ModelAccessProbeResult, error) {
	if _, err := commerceUser(ctx, true); err != nil {
		return model.ModelAccessProbeResult{}, err
	}
	settings, err := repository.GetSettings()
	if err != nil {
		return model.ModelAccessProbeResult{}, err
	}
	if input.Revision != settings.Private.ModelAccess.Revision {
		return model.ModelAccessProbeResult{}, safeMessageError{message: "模型配置已更新，请刷新后重新检测"}
	}
	for _, ch := range settings.Private.Channels {
		if ch.ID != input.ChannelID || isWorkflowChannelProtocol(ch.Protocol) {
			continue
		}
		if len(ch.Keys) > 0 {
			ch.APIKey = ""
			for _, key := range ch.Keys {
				if key.ID == input.KeyID {
					ch.APIKey = key.APIKey
					break
				}
			}
			if input.KeyID == "" || ch.APIKey == "" {
				return model.ModelAccessProbeResult{}, safeMessageError{message: "请选择已保存的密钥"}
			}
		} else if input.KeyID != "" || ch.APIKey == "" {
			return model.ModelAccessProbeResult{}, safeMessageError{message: "指定密钥不存在或尚未保存"}
		}
		// An explicit administrator probe can inspect disabled keys. It never
		// selects from the pool, changes key state, or calls generation endpoints.
		ch.Keys = nil
		result := probeModelAccessChannel(ctx, ch)
		result.ChannelID, result.KeyID = ch.ID, input.KeyID
		return result, nil
	}
	return model.ModelAccessProbeResult{}, safeMessageError{message: "模型渠道不存在"}
}

func probeModelAccessChannel(ctx context.Context, ch model.ModelChannel) (result model.ModelAccessProbeResult) {
	started := time.Now()
	defer func() { result.CheckedAt = now(); result.ElapsedMs = time.Since(started).Milliseconds() }()
	if slices.Contains([]string{"minimax", "mimo", "kie", "autodl"}, ch.Protocol) {
		result.Status, result.Message = "unsupported", "此协议当前只有静态或公开目录，无法通过目录验证指定密钥；未发起上游请求"
		return
	}
	if !slices.Contains([]string{"openai", "new-api", "grok2api", "apimart", "ark", "gemini", "gateway", "tokendance"}, ch.Protocol) {
		result.Status, result.Message = "unsupported", "此协议尚未提供只读密钥检测；未发起上游请求"
		return
	}
	if _, err := modelAccessAddress(ch.BaseURL); err != nil {
		result.Status, result.Message = "invalid_response", "已保存的渠道地址无效，请先修改渠道配置"
		return
	}
	target := BuildModelChannelURL(ch, "/models")
	if ch.Protocol == "gemini" {
		target = BuildGeminiChannelURL(ch, "/v1beta/models")
	}
	if ch.Protocol == "gateway" {
		target = strings.TrimRight(ch.BaseURL, "/") + "/v1/models"
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		result.Status, result.Message = "invalid_response", "无法创建目录检测请求，请检查渠道地址"
		return
	}
	SetModelChannelAuthHeader(request, ch)
	request.Header.Set("Accept", "application/json")
	result.RequestSent = true
	response, err := modelAccessProbeHTTP.Do(request)
	if err != nil {
		result.Status, result.Message = modelProbeTransportError(err)
		return
	}
	defer response.Body.Close()
	result.HTTPStatus = response.StatusCode
	switch response.StatusCode {
	case http.StatusUnauthorized:
		result.Status, result.Message = "unauthorized", "上游拒绝鉴权（401），请检查此密钥是否正确或已失效"
		return
	case http.StatusForbidden:
		result.Status, result.Message = "forbidden", "上游拒绝访问（403），请检查密钥权限、账户状态或访问限制"
		return
	case http.StatusTooManyRequests:
		result.Status, result.Message = "rate_limited", "上游限流或额度受限（429），请检查额度并稍后手动重试"
		return
	case http.StatusNotFound, http.StatusMethodNotAllowed:
		result.Status, result.Message = "unsupported", fmt.Sprintf("上游未提供此目录读取接口（%d）；尚未验证密钥", response.StatusCode)
		return
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		result.Status = "upstream_error"
		result.Message = fmt.Sprintf("上游目录请求返回 HTTP %d，请检查服务状态", response.StatusCode)
		if response.StatusCode >= 300 && response.StatusCode < 400 {
			result.Message = fmt.Sprintf("上游返回重定向（%d）；为保护密钥未跟随跳转", response.StatusCode)
		}
		return
	}
	const maxBody = 4 << 20
	body, err := io.ReadAll(io.LimitReader(response.Body, maxBody+1))
	if err != nil {
		result.Status, result.Message = modelProbeTransportError(err)
		return
	}
	if len(body) > maxBody {
		result.Status, result.Message = "invalid_response", "上游目录响应超过 4 MiB 限制，未采用此响应"
		return
	}
	count, more, ok := modelProbeModelCount(ch.Protocol, body)
	if !ok {
		result.Status, result.Message = "invalid_response", "上游成功响应不是有效的模型目录；尚未验证密钥"
		return
	}
	result.Status, result.ModelCount, result.HasMore = "ok", &count, more
	result.Message = "模型目录请求通过；未验证生成权限、余额或额度"
	if more {
		result.Message = "模型目录首页请求通过，数量仅含本页；未验证生成权限、余额或额度"
	}
	return
}

func modelProbeModelCount(protocol string, body []byte) (int, bool, bool) {
	var root struct {
		Data          json.RawMessage `json:"data"`
		Models        json.RawMessage `json:"models"`
		Code          *int            `json:"code"`
		NextPageToken string          `json:"nextPageToken"`
		Error         json.RawMessage `json:"error"`
	}
	if json.Unmarshal(body, &root) != nil || len(root.Error) > 0 && string(root.Error) != "null" {
		return 0, false, false
	}
	raw := root.Data
	if protocol == "gemini" {
		raw = root.Models
	}
	if protocol == "gateway" && (root.Code == nil || *root.Code != 0) {
		return 0, false, false
	}
	if root.Code != nil && *root.Code != 0 {
		return 0, false, false
	}
	var items []struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	}
	if len(raw) == 0 || string(raw) == "null" || json.Unmarshal(raw, &items) != nil {
		return 0, false, false
	}
	for _, item := range items {
		id := item.ID
		if protocol == "gemini" {
			id = item.Name
		}
		if strings.TrimSpace(id) == "" {
			return 0, false, false
		}
	}
	return len(items), root.NextPageToken != "", true
}

func modelProbeTransportError(err error) (string, string) {
	var network net.Error
	if errors.Is(err, context.DeadlineExceeded) || errors.As(err, &network) && network.Timeout() {
		return "timeout", "目录检测超时，请检查服务响应或网络连接"
	}
	var dns *net.DNSError
	if errors.As(err, &dns) {
		return "dns_error", "无法解析渠道域名，请检查接口地址与 DNS"
	}
	var certificate *tls.CertificateVerificationError
	var authority x509.UnknownAuthorityError
	var hostname x509.HostnameError
	var invalid x509.CertificateInvalidError
	var record tls.RecordHeaderError
	if errors.As(err, &certificate) || errors.As(err, &authority) || errors.As(err, &hostname) || errors.As(err, &invalid) || errors.As(err, &record) || strings.Contains(err.Error(), "tls:") {
		return "tls_error", "TLS 握手或证书校验失败，请检查渠道证书与 HTTPS 配置"
	}
	return "network_error", "无法连接上游目录接口，请检查地址、端口或网络连接"
}
