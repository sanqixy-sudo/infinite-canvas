package service

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

func TestModelAccessProbeHTTP(t *testing.T) {
	for _, tc := range []struct {
		name         string
		code         int
		body, status string
		count        int
	}{
		{"models", 200, `{"data":[{"id":"a"},{"id":"b"}]}`, "ok", 2},
		{"empty", 200, `{"data":[]}`, "ok", 0},
		{"unauthorized", 401, `{"error":{"message":"private-key in upstream error"}}`, "unauthorized", -1},
		{"forbidden", 403, "private-key", "forbidden", -1},
		{"rate limited", 429, "private-key", "rate_limited", -1},
		{"no endpoint", 404, "private-key", "unsupported", -1},
		{"no method", 405, "private-key", "unsupported", -1},
		{"server failure", 500, "private-key", "upstream_error", -1},
		{"HTML success", 200, "<html>private-key</html>", "invalid_response", -1},
		{"wrong shape", 200, `{"models":[]}`, "invalid_response", -1},
		{"null list", 200, `{"data":null}`, "invalid_response", -1},
		{"missing ID", 200, `{"data":[{}]}`, "invalid_response", -1},
		{"invalid JSON", 200, `{"data":`, "invalid_response", -1},
		{"error envelope", 200, `{"data":[],"error":{"message":"private-key"}}`, "invalid_response", -1},
		{"oversized", 200, strings.Repeat(" ", (4<<20)+1), "invalid_response", -1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			calls := 0
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls++
				if r.Method != "GET" || r.URL.Path != "/v1/models" || r.Header.Get("Authorization") != "Bearer private-key" || r.ContentLength > 0 {
					t.Error("probe used wrong request")
				}
				w.WriteHeader(tc.code)
				_, _ = io.WriteString(w, tc.body)
			}))
			defer upstream.Close()
			result := probeModelAccessChannel(context.Background(), model.ModelChannel{Protocol: "new-api", BaseURL: upstream.URL, APIKey: "private-key"})
			if result.Status != tc.status || result.HTTPStatus != tc.code || !result.RequestSent || calls != 1 {
				t.Fatalf("unexpected probe: %+v calls=%d", result, calls)
			}
			if tc.count >= 0 && (result.ModelCount == nil || *result.ModelCount != tc.count) || tc.count < 0 && result.ModelCount != nil {
				t.Fatalf("misleading model count: %+v", result)
			}
			if _, err := time.Parse(time.RFC3339Nano, result.CheckedAt); err != nil || result.ElapsedMs < 0 {
				t.Fatal("missing probe timing")
			}
			raw, _ := json.Marshal(result)
			if strings.Contains(string(raw), "private-key") || strings.Contains(string(raw), upstream.URL) {
				t.Fatal("upstream error or private URL leaked")
			}
		})
	}
}

func TestModelAccessProbeProtocolsAndRedirect(t *testing.T) {
	for _, tc := range []struct {
		protocol, base, path, body string
		count                      int
		more                       bool
	}{
		{"openai", "/v1", "/v1/models", `{"data":[]}`, 0, false},
		{"grok2api", "", "/v1/models", `{"data":[]}`, 0, false},
		{"apimart", "", "/v1/models", `{"data":[]}`, 0, false},
		{"ark", "/api/v3", "/api/v3/models", `{"data":[]}`, 0, false},
		{"tokendance", "/gateway/v1", "/gateway/v1/models", `{"data":[]}`, 0, false},
		{"gemini", "/v1beta", "/v1beta/models", `{"models":[{"name":"models/gemini"}],"nextPageToken":"next-page"}`, 1, true},
		{"gateway", "", "/v1/models", `{"code":0,"data":[{"id":"video"}]}`, 1, false},
	} {
		t.Run(tc.protocol, func(t *testing.T) {
			calls := 0
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls++
				if r.Method != "GET" || r.URL.Path != tc.path || r.URL.RawQuery != "" {
					t.Errorf("wrong probe target %s %s", r.Method, r.URL)
				}
				if tc.protocol == "gemini" {
					if r.Header.Get("x-goog-api-key") != "selected" || r.Header.Get("Authorization") != "" {
						t.Error("wrong Gemini credential")
					}
				} else if r.Header.Get("Authorization") != "Bearer selected" {
					t.Error("wrong credential")
				}
				_, _ = io.WriteString(w, tc.body)
			}))
			defer upstream.Close()
			result := probeModelAccessChannel(context.Background(), model.ModelChannel{Protocol: tc.protocol, BaseURL: upstream.URL + tc.base, APIKey: "selected"})
			if result.Status != "ok" || result.ModelCount == nil || *result.ModelCount != tc.count || result.HasMore != tc.more || calls != 1 {
				t.Fatalf("probe did not read exactly one page: %+v calls=%d", result, calls)
			}
		})
	}
	if _, _, ok := modelProbeModelCount("gateway", []byte(`{"code":1,"data":[]}`)); ok {
		t.Fatal("rejected gateway response accepted")
	}
	if _, _, ok := modelProbeModelCount("gateway", []byte(`{"data":[]}`)); ok {
		t.Fatal("missing gateway success code accepted")
	}
	targetCalls := 0
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { targetCalls++; t.Error("redirect received a probe") }))
	defer target.Close()
	sourceCalls := 0
	source := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sourceCalls++
		http.Redirect(w, r, target.URL, http.StatusFound)
	}))
	defer source.Close()
	result := probeModelAccessChannel(context.Background(), model.ModelChannel{Protocol: "openai", BaseURL: source.URL, APIKey: "redirect-secret"})
	if result.Status != "upstream_error" || result.HTTPStatus != 302 || sourceCalls != 1 || targetCalls != 0 {
		t.Fatalf("redirect followed: %+v", result)
	}
}

type modelProbeTransport func(*http.Request) (*http.Response, error)

func (f modelProbeTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestModelAccessProbeTransportErrorsAndUnsupported(t *testing.T) {
	previous := modelAccessProbeHTTP
	defer func() { modelAccessProbeHTTP = previous }()
	for _, tc := range []struct {
		name   string
		err    error
		status string
	}{
		{"timeout", context.DeadlineExceeded, "timeout"},
		{"DNS", &net.DNSError{Err: "private-key", Name: "private-host"}, "dns_error"},
		{"TLS certificate", &tls.CertificateVerificationError{Err: errors.New("private-key")}, "tls_error"},
		{"TLS record", tls.RecordHeaderError{Msg: "private-key"}, "tls_error"},
		{"network", errors.New("private-key private-host"), "network_error"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			calls := 0
			modelAccessProbeHTTP = &http.Client{Transport: modelProbeTransport(func(*http.Request) (*http.Response, error) { calls++; return nil, tc.err })}
			result := probeModelAccessChannel(context.Background(), model.ModelChannel{Protocol: "openai", BaseURL: "https://private-host", APIKey: "private-key"})
			if calls != 1 || result.Status != tc.status || !result.RequestSent || result.HTTPStatus != 0 {
				t.Fatalf("transport classification: %+v", result)
			}
			raw, _ := json.Marshal(result)
			if strings.Contains(string(raw), "private-key") || strings.Contains(string(raw), "private-host") {
				t.Fatal("transport detail leaked")
			}
		})
	}
	modelAccessProbeHTTP = &http.Client{Transport: modelProbeTransport(func(*http.Request) (*http.Response, error) {
		t.Error("unsupported probe sent a request")
		return nil, errors.New("network forbidden")
	})}
	for _, protocol := range []string{"minimax", "mimo", "kie", "autodl", "runninghub", "unknown"} {
		result := probeModelAccessChannel(context.Background(), model.ModelChannel{Protocol: protocol, BaseURL: "https://upstream.invalid", APIKey: "private-key"})
		if result.Status != "unsupported" || result.RequestSent || result.ModelCount != nil {
			t.Fatalf("static/public directory pretended to verify key: %+v", result)
		}
	}
}

func TestModelAccessProbeSavedKey(t *testing.T) {
	const marker = "MODEL_ACCESS_PROBE_CHILD"
	if os.Getenv(marker) != "1" {
		cmd := exec.Command(os.Args[0], "-test.run=^TestModelAccessProbeSavedKey$", "-test.timeout=45s")
		cmd.Env = append(os.Environ(), marker+"=1")
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("isolated probe: %v\n%s", err, out)
		}
		return
	}
	config.Cfg = config.Config{StorageDriver: "sqlite", DatabaseDSN: filepath.Join(t.TempDir(), "probe.db"), JWTSecret: "fixture-secret"}
	db, err := repository.DB()
	if err != nil {
		t.Fatal(err)
	}
	connection, _ := db.DB()
	defer connection.Close()
	if err := db.Create(&model.User{ID: "admin", Username: "admin", AffCode: "admin", Role: model.UserRoleAdmin, Status: model.UserStatusActive, Credits: 100}).Error; err != nil {
		t.Fatal(err)
	}
	ctx := WithUser(context.Background(), model.AuthUser{ID: "admin", Role: model.UserRoleAdmin})
	calls := 0
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.Header.Get("Authorization") != "Bearer disabled-secret" {
			t.Error("probe did not use selected disabled key")
		}
		_, _ = io.WriteString(w, `{"data":[{"id":"text"}]}`)
	}))
	defer upstream.Close()
	channel := model.ModelChannel{ID: "pool-probe", Name: "pool", Protocol: "new-api", BaseURL: upstream.URL, Enabled: false, Keys: []model.ModelChannelKey{{ID: "a", Name: "A", APIKey: "alpha", Enabled: true}, {ID: "b", Name: "B", APIKey: "beta", Enabled: true}, {ID: "off", Name: "Off", APIKey: "disabled-secret", Enabled: false}}}
	saved, err := SaveModelAccess(ctx, model.ModelAccessConfig{Channels: []model.ModelChannel{channel, {ID: "single", Name: "single", Protocol: "openai", BaseURL: upstream.URL, APIKey: "disabled-secret"}}})
	if err != nil {
		t.Fatal(err)
	}
	before, err := repository.GetSettings()
	if err != nil {
		t.Fatal(err)
	}
	if first := SelectModelChannelDispatch(channel); first.APIKey != "alpha" {
		t.Fatal("bad initial round robin")
	}
	input := model.ModelAccessProbeRequest{Revision: saved.Revision, ChannelID: channel.ID, KeyID: "off"}
	for _, invalid := range []model.ModelAccessProbeRequest{{Revision: "stale", ChannelID: channel.ID, KeyID: "off"}, {Revision: saved.Revision, ChannelID: channel.ID}, {Revision: saved.Revision, ChannelID: channel.ID, KeyID: "missing"}, {Revision: saved.Revision, ChannelID: "missing", KeyID: "off"}, {Revision: saved.Revision, ChannelID: "single", KeyID: "unexpected"}} {
		if _, err := AdminModelAccessChannelTest(ctx, invalid); err == nil {
			t.Fatal("invalid selection accepted")
		}
	}
	if _, err := AdminModelAccessChannelTest(WithUser(context.Background(), model.AuthUser{ID: "user", Role: model.UserRoleUser}), input); err == nil {
		t.Fatal("ordinary user could probe credentials")
	}
	if calls != 0 {
		t.Fatal("rejected probe reached supplier")
	}
	result, err := AdminModelAccessChannelTest(ctx, input)
	if err != nil || result.Status != "ok" || result.ChannelID != channel.ID || result.KeyID != "off" || calls != 1 {
		t.Fatalf("disabled key probe: %+v %v", result, err)
	}
	input.ChannelID, input.KeyID = "single", ""
	if result, err := AdminModelAccessChannelTest(ctx, input); err != nil || result.Status != "ok" || calls != 2 {
		t.Fatalf("single-key probe: %+v %v", result, err)
	}
	if next := SelectModelChannelDispatch(channel); next.APIKey != "beta" {
		t.Fatal("probe advanced round robin")
	}
	after, err := repository.GetSettings()
	if err != nil {
		t.Fatal(err)
	}
	a, _ := json.Marshal(before)
	b, _ := json.Marshal(after)
	if string(a) != string(b) {
		t.Fatal("probe modified saved settings")
	}
	var user model.User
	if err = db.First(&user, "id = ?", "admin").Error; err != nil || user.Credits != 100 {
		t.Fatal("read-only probe charged credits")
	}
	var ledgers int64
	if err = db.Model(&model.CreditLog{}).Count(&ledgers).Error; err != nil || ledgers != 0 {
		t.Fatal("read-only probe wrote ledger")
	}
}
