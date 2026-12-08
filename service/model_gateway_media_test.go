package service

import (
	"bytes"
	"context"
	"image"
	"image/png"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"testing"

	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

func TestGatewayMediaStorage(t *testing.T) {
	const marker = "GATEWAY_MEDIA_STORAGE_CHILD"
	if os.Getenv(marker) != "1" {
		cmd := exec.Command(os.Args[0], "-test.run=^TestGatewayMediaStorage$", "-test.timeout=35s")
		cmd.Env = append(os.Environ(), marker+"=1")
		if output, err := cmd.CombinedOutput(); err != nil { t.Fatalf("isolated media storage: %v\n%s", err, output) }
		return
	}
	config.Cfg = config.Config{StorageDriver: "sqlite", DatabaseDSN: filepath.Join(t.TempDir(), "media.db"), LocalStorageDir: filepath.Join(t.TempDir(), "files"), JWTSecret: "test-only"}
	db, err := repository.DB(); if err != nil { t.Fatal(err) }
	connection,err:=db.DB();if err!=nil{t.Fatal(err)};t.Cleanup(func(){_ = connection.Close()})
	user := model.User{ID: "media-user", Username: "media-user", AffCode: "media-user", Role: model.UserRoleAdmin, Status: model.UserStatusActive}
	if err := db.Create(&user).Error; err != nil { t.Fatal(err) }
	ctx := WithUser(context.Background(), model.PublicUser(user))
	provider := model.StorageProvider{ID: "r2-test", Type: model.StorageProviderTypeS3, Endpoint: "https://s3.invalid", Bucket: "media", PublicBaseURL: "https://cdn.invalid", PathPrefix: "canvas", AccessKeyID: "test-key", SecretAccessKey: "test-secret", Weight: 1, Enabled: true}
	save := func(mode, mediaBase string, p model.StorageProvider) {
		t.Helper()
		settings := model.Settings{Private: model.PrivateSetting{Storage: model.PrivateStorageSetting{Mode: mode, Providers: []model.StorageProvider{p}},Channels:[]model.ModelChannel{{ID:"video-channel",Protocol:"new-api",BaseURL:"https://supplier.invalid",APIKey:"key",Enabled:true,MediaBaseURL:mediaBase}},ModelAccess:model.ModelAccessSetting{Models:[]model.PublishedModel{{ID:"video-model",ChannelID:"video-channel",UpstreamModel:"video",Kind:"video",Enabled:true,Video:&model.ModelAccessVideo{}}}}}}
		if _, err := repository.SaveSettings(settings, now()); err != nil { t.Fatal(err) }
	}
	var picture bytes.Buffer
	if err := png.Encode(&picture, image.NewRGBA(image.Rect(0, 0, 2, 2))); err != nil { t.Fatal(err) }
	objects := map[string][]byte{}
	var objectsMu sync.Mutex
	var deleteGate, deleteStarted chan struct{}
	var deleteSignal sync.Once
	publicStatus, wrongContent, deleteFails := http.StatusPartialContent, false, false
	savedClient := safeProxyHTTPClient
	safeProxyHTTPClient = &http.Client{Transport: storageQuotaTransport(func(r *http.Request) (*http.Response, error) {
		if r.Method == http.MethodDelete && deleteGate != nil {
			deleteSignal.Do(func(){close(deleteStarted)})
			select {case <-deleteGate: case <-r.Context().Done(): return nil,r.Context().Err()}
		}
		if err:=r.Context().Err();err!=nil{return nil,err}
		objectsMu.Lock();defer objectsMu.Unlock()
		status, data := http.StatusNoContent, []byte{}
		switch {
		case r.URL.Host == "s3.invalid" && r.Method == http.MethodPut:
			if r.Header.Get("Authorization") == "" { t.Fatal("S3 upload missing authentication") }
			data, err := io.ReadAll(r.Body); if err != nil { return nil, err }
			if !bytes.Equal(data, picture.Bytes()) { t.Fatal("uploaded bytes changed") }
			objects[strings.TrimPrefix(r.URL.Path, "/media/")] = data
		case r.URL.Host == "s3.invalid" && r.Method == http.MethodDelete:
			if deleteFails { status = http.StatusServiceUnavailable } else { delete(objects, strings.TrimPrefix(r.URL.Path, "/media/")) }
		case r.URL.Host == "cdn.invalid" && r.Method == http.MethodGet:
			if r.Header.Get("Authorization") != "" || r.Header.Get("X-Amz-Date") != "" { t.Fatal("storage credentials leaked to public domain") }
			if r.Header.Get("Range") == "" || r.Header.Get("User-Agent") != "Xiaomeng-Canvas/1.0" { t.Fatal("public check missing bounded range or product user-agent") }
			status, data = publicStatus, objects[strings.TrimPrefix(r.URL.Path, "/")]
			if wrongContent { data = []byte("<html>not the image</html>") }
		default:
			t.Fatalf("unexpected request: %s %s", r.Method, r.URL.Host)
		}
		return &http.Response{StatusCode: status, Header: http.Header{}, Body: io.NopCloser(bytes.NewReader(data)), Request: r}, nil
	})}
	t.Cleanup(func() { safeProxyHTTPClient = savedClient })
	upload := func() (map[string]any, error) {
		t.Helper()
		var body bytes.Buffer
		writer := multipart.NewWriter(&body)
		part, err := writer.CreateFormFile("file", "reference.png"); if err != nil { t.Fatal(err) }
		if _, err = part.Write(picture.Bytes()); err != nil { t.Fatal(err) }
		if err = writer.Close(); err != nil { t.Fatal(err) }
		r := httptest.NewRequest(http.MethodPost, "/", &body)
		r.Header.Set("Content-Type", writer.FormDataContentType())
		if err = r.ParseMultipartForm(1 << 20); err != nil { t.Fatal(err) }
		defer r.MultipartForm.RemoveAll()
		file, header, err := r.FormFile("file"); if err != nil { t.Fatal(err) }; defer file.Close()
		return UploadGatewayMedia(ctx, file, header,"video-model")
	}
	files := func() []os.DirEntry { t.Helper(); entries, err := os.ReadDir(gatewayMediaDir()); if err != nil && !os.IsNotExist(err) { t.Fatal(err) }; return entries }
	t.Run("R2 does not need canvas media base and returns real public object", func(t *testing.T) {
		save("r2", "", provider)
		result, err := upload(); if err != nil { t.Fatal(err) }
		if !strings.HasPrefix(result["url"].(string), "https://cdn.invalid/canvas/gateway-inputs/") || strings.Contains(result["url"].(string), "/api/") || result["expiresAt"] == "" { t.Fatalf("bad upload result: %+v", result) }
		if len(objects) != 1 || len(files()) != 2 { t.Fatal("missing cloud object or cleanup metadata") }
		for _, file := range files() {
			if strings.HasSuffix(file.Name(), ".r2.json") {
				metadata, err := os.ReadFile(filepath.Join(gatewayMediaDir(), file.Name())); if err != nil { t.Fatal(err) }
				if strings.Contains(string(metadata), "test-secret") || strings.Contains(string(metadata), "test-key") { t.Fatal("credentials persisted in cleanup metadata") }
			}
		}
		for _, file := range files() { if !strings.HasSuffix(file.Name(), ".r2.json") && !removeGatewayMedia(ctx,filepath.Join(gatewayMediaDir(), file.Name())) { t.Fatal("cloud cleanup failed") } }
		if len(objects) != 0 || len(files()) != 0 { t.Fatal("cleanup left cloud or local temporary data") }
	})
	for _, status := range []int{http.StatusNotFound, http.StatusOK} {
		t.Run(http.StatusText(status)+" public link is rejected before task submission", func(t *testing.T) {
			save("r2", "https://wrong-canvas.invalid", provider)
			publicStatus, wrongContent = status, status == http.StatusOK
			if _, err := upload(); err == nil { t.Fatal("unreadable or wrong public content accepted") }
			if len(objects) != 0 || len(files()) != 0 { t.Fatal("failed upload was not cleaned up") }
		})
	}
	t.Run("failed cloud deletion preserves quota metadata for retry", func(t *testing.T) {
		save("r2", "", provider)
		publicStatus, wrongContent = http.StatusPartialContent, false
		if _, err := upload(); err != nil { t.Fatal(err) }
		var path string
		for _, file := range files() { if !strings.HasSuffix(file.Name(), ".r2.json") { path = filepath.Join(gatewayMediaDir(), file.Name()) } }
		deleteFails = true
		if removeGatewayMedia(ctx,path) || len(objects) != 1 || len(files()) != 2 { t.Fatal("failed deletion lost its object or retry metadata") }
		deleteFails = false
		if !removeGatewayMedia(ctx,path) || len(objects) != 0 || len(files()) != 0 { t.Fatal("cloud deletion retry did not release temporary data") }
	})
	t.Run("R2 requires public HTTPS domain without falling back to canvas URL", func(t *testing.T) {
		p := provider; p.PublicBaseURL = ""
		save("r2", "https://canvas.invalid", p)
		if _, err := upload(); err == nil || len(objects) != 0 || len(files()) != 0 { t.Fatal("missing R2 public domain accepted") }
	})
	t.Run("slow cloud cleanup does not block another upload", func(t *testing.T) {
		save("r2","",provider)
		if _,err:=upload();err!=nil{t.Fatal(err)}
		stamp:=time.Now().Add(-gatewayMediaLifetime-time.Hour)
		for _,file:=range files(){if !strings.HasSuffix(file.Name(),".r2.json"){if err:=os.Chtimes(filepath.Join(gatewayMediaDir(),file.Name()),stamp,stamp);err!=nil{t.Fatal(err)}}}
		deleteGate,deleteStarted=make(chan struct{}),make(chan struct{});deleteSignal=sync.Once{}
		done:=make(chan struct{})
		var uploads sync.WaitGroup
		go func(){defer close(done);cleanupGatewayMedia(ctx)}()
		defer func(){
			close(deleteGate);<-done;uploads.Wait();deleteGate,deleteStarted=nil,nil
			for _,file:=range files(){if !strings.HasSuffix(file.Name(),".r2.json") && !removeGatewayMedia(ctx,filepath.Join(gatewayMediaDir(),file.Name())){t.Error("temporary test file cleanup failed")}}
		}()
		select{case <-deleteStarted:case <-time.After(2*time.Second):t.Fatal("expired cloud object was not selected for cleanup")}
		uploaded:=make(chan error,1)
		uploads.Add(1)
		go func(){defer uploads.Done();_,err:=upload();uploaded<-err}()
		select{case err:=<-uploaded:if err!=nil{t.Fatal(err)};case <-time.After(2*time.Second):t.Fatal("slow R2 delete blocked an unrelated upload")}
	})
	t.Run("upload never starts remote cleanup inline", func(t *testing.T) {
		save("r2", "", provider)
		if _, err := upload(); err != nil { t.Fatal(err) }
		expired := time.Now().Add(-gatewayMediaLifetime-time.Hour)
		for _, file := range files() {
			if !strings.HasSuffix(file.Name(), ".r2.json") {
				if err := os.Chtimes(filepath.Join(gatewayMediaDir(), file.Name()), expired, expired); err != nil { t.Fatal(err) }
			}
		}
		deleteGate, deleteStarted = make(chan struct{}), make(chan struct{})
		deleteSignal = sync.Once{}
		done, uploaded := make(chan struct{}), make(chan error, 1)
		defer func(){
			close(deleteGate)
			<-done
			deleteGate, deleteStarted = nil, nil
			cleanupGatewayMedia(ctx)
			for _, file := range files() {
				if !strings.HasSuffix(file.Name(), ".r2.json") && !removeGatewayMedia(ctx, filepath.Join(gatewayMediaDir(), file.Name())) { t.Error("temporary cleanup failed") }
			}
		}()
		go func(){ defer close(done); _, err := upload(); uploaded <- err }()
		select {
		case err := <-uploaded:
			if err != nil { t.Fatal(err) }
		case <-deleteStarted:
			t.Fatal("upload started synchronous remote deletion")
		case <-time.After(2*time.Second):
			t.Fatal("upload waited for expired-object cleanup")
		}
	})
	t.Run("local storage retains signed canvas media access", func(t *testing.T) {
		save("local", "https://canvas.invalid", provider)
		result, err := upload(); if err != nil { t.Fatal(err) }
		u, err := url.Parse(result["url"].(string)); if err != nil { t.Fatal(err) }
		if u.Host != "canvas.invalid" || !strings.HasPrefix(u.Path, "/api/model-gateway/media/") { t.Fatalf("bad local URL: %s", u) }
		id := strings.TrimSuffix(strings.TrimPrefix(u.Path, "/api/model-gateway/media/"), "/content")
		file, mime, err := OpenGatewayMedia(id, u.Query().Get("token")); if err != nil { t.Fatal(err) }
		data, err := io.ReadAll(file); _ = file.Close()
		if err != nil || mime != "image/png" || !bytes.Equal(data, picture.Bytes()) { t.Fatal("local signed content changed") }
		if !removeGatewayMedia(ctx,filepath.Join(gatewayMediaDir(), id)) { t.Fatal("local cleanup failed") }
	})
}
