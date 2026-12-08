package service

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

func TestStorageProviderTemporaryMediaProtection(t *testing.T) {
	const marker = "STORAGE_PROVIDER_MEDIA_CHILD"
	if os.Getenv(marker) != "1" {
		cmd := exec.Command(os.Args[0], "-test.run=^TestStorageProviderTemporaryMediaProtection$", "-test.timeout=15s")
		cmd.Env = append(os.Environ(), marker+"=1")
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("isolated storage provider protection: %v\n%s", err, output)
		}
		return
	}
	config.Cfg = config.Config{StorageDriver: "sqlite", DatabaseDSN: filepath.Join(t.TempDir(), "providers.db"), LocalStorageDir: filepath.Join(t.TempDir(), "files")}
	database, err := repository.DB()
	if err != nil {
		t.Fatal(err)
	}
	connection, err := database.DB()
	if err != nil { t.Fatal(err) }
	t.Cleanup(func(){ _ = connection.Close() })
	provider := model.StorageProvider{ID: "temporary-r2", Type: model.StorageProviderTypeS3, Endpoint: "https://s3.invalid", Bucket: "media", Enabled: true}
	saved := model.PrivateStorageSetting{Providers: []model.StorageProvider{provider}}
	if err := os.MkdirAll(gatewayMediaDir(), 0700); err != nil {
		t.Fatal(err)
	}
	metadataPath := filepath.Join(gatewayMediaDir(), "temporary.r2.json")
	writeMetadata := func(object gatewayMediaObject) {
		t.Helper()
		data, err := json.Marshal(object)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(metadataPath, data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	object := gatewayMediaObject{ProviderID: provider.ID, Endpoint: provider.Endpoint, Bucket: provider.Bucket, Key: "gateway-inputs/reference.png"}
	writeMetadata(object)
	for _, field := range []string{"remove", "endpoint", "bucket", "type", "id"} {
		t.Run(field+" is rejected while temporary media remains", func(t *testing.T) {
			next := provider
			switch field {
			case "endpoint":
				next.Endpoint = "https://other.invalid"
			case "bucket":
				next.Bucket = "other"
			case "type":
				next.Type = model.StorageProviderTypeLocal
			case "id":
				next.ID = "replacement"
			}
			incoming := model.PrivateStorageSetting{Providers: []model.StorageProvider{next}}
			if field == "remove" {
				incoming.Providers = nil
			}
			if err := protectStoredProviderLocations(saved, incoming); err == nil {
				t.Fatal("temporary reference location was discarded")
			}
		})
	}
	next := provider
	next.Enabled = false
	if err := protectStoredProviderLocations(saved, model.PrivateStorageSetting{Providers: []model.StorageProvider{next}}); err != nil {
		t.Fatalf("disabling new uploads should preserve cleanup access: %v", err)
	}
	object.ProviderID = "unrelated-provider"
	writeMetadata(object)
	if err := protectStoredProviderLocations(saved, model.PrivateStorageSetting{}); err != nil {
		t.Fatalf("unrelated provider reference blocked removal: %v", err)
	}
	if _, err := os.Stat(metadataPath); err != nil {
		t.Fatalf("unrelated reference was modified: %v", err)
	}
	for _, invalid := range []string{"{", "{}"} {
		if err := os.WriteFile(metadataPath, []byte(invalid), 0600); err != nil {
			t.Fatal(err)
		}
		if err := protectStoredProviderLocations(saved, model.PrivateStorageSetting{}); err == nil {
			t.Fatal("unknown cleanup metadata was treated as unreferenced")
		}
	}
	if err := os.Remove(metadataPath); err != nil {
		t.Fatal(err)
	}
	if err := protectStoredProviderLocations(saved, model.PrivateStorageSetting{}); err != nil {
		t.Fatalf("provider remained protected after temporary cleanup: %v", err)
	}
	t.Run("captured provider is rechecked before publishing cleanup metadata", func(t *testing.T) {
		captured := provider
		captured.AccessKeyID, captured.SecretAccessKey, captured.PublicBaseURL = "test-key", "test-secret", "https://cdn.invalid"
		client := safeProxyHTTPClient
		t.Cleanup(func() { safeProxyHTTPClient = client })
		calls := 0
		safeProxyHTTPClient = &http.Client{Transport: storageQuotaTransport(func(_ *http.Request) (*http.Response, error) {
			calls++
			return nil, errors.New("unexpected object storage request")
		})}
		for _, change := range []string{"removed", "endpoint", "bucket", "disabled", "local mode"} {
			t.Run(change, func(t *testing.T) {
				next := captured
				storage := model.PrivateStorageSetting{Mode: "r2", Providers: []model.StorageProvider{next}}
				switch change {
				case "removed":
					storage.Mode, storage.Providers = "local", nil
				case "endpoint":
					storage.Providers[0].Endpoint = "https://other.invalid"
				case "bucket":
					storage.Providers[0].Bucket = "other"
				case "disabled":
					storage.Mode, storage.Providers[0].Enabled = "local", false
				case "local mode":
					storage.Mode = "local"
				}
				settings := model.Settings{Private: model.PrivateSetting{Storage: storage}}
				if _, err := SaveSettings(settings); err != nil {
					t.Fatal(err)
				}
				path := filepath.Join(gatewayMediaDir(), "staged-reference")
				if err := os.WriteFile(path, []byte("image"), 0600); err != nil {
					t.Fatal(err)
				}
				if _, err := uploadGatewayMediaObject(context.Background(), captured, "staged-reference", path, "image/png", []byte("image")); err == nil {
					t.Fatal("upload used a stale provider configuration")
				}
				for _, file := range []string{path, path + ".r2.json"} {
					if _, err := os.Stat(file); !errors.Is(err, os.ErrNotExist) {
						t.Fatalf("rejected upload left temporary data %s: %v", file, err)
					}
				}
				if calls != 0 {
					t.Fatal("rejected upload sent an object storage request")
				}
			})
		}
	})
}
