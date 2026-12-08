package config

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestNormalizeDockerSQLiteDSNUsesMountedDataDir(t *testing.T) {
	previous := Cfg
	t.Cleanup(func() { Cfg = previous })
	root := t.TempDir()
	appDataDir := filepath.Join(root, "data")
	if err := os.MkdirAll(appDataDir, 0755); err != nil {
		t.Fatal(err)
	}
	Cfg = Config{StorageDriver: "sqlite", DatabaseDSN: "data/infinite-canvas.db?_pragma=busy_timeout(5000)"}

	normalizeDockerSQLiteDSN(appDataDir)

	want := filepath.Join(root, "data", "infinite-canvas.db") + "?_pragma=busy_timeout(5000)"
	if Cfg.DatabaseDSN != want {
		t.Fatalf("DatabaseDSN = %q, want %q", Cfg.DatabaseDSN, want)
	}
}

func TestValidateDatabaseDriverAndPool(t *testing.T) {
	valid := Config{StorageDriver: "postgres", DatabaseMaxOpenConns: 20, DatabaseMaxIdleConns: 5, DatabaseConnMaxLifetime: 30 * time.Minute, DatabaseConnMaxIdleTime: 5 * time.Minute}
	for _, driver := range []string{"postgres", "postgresql", "mysql", "sqlite"} {
		cfg := valid
		cfg.StorageDriver = driver
		if err := cfg.ValidateDatabase(); err != nil {
			t.Fatalf("%s: %v", driver, err)
		}
	}
	for name, change := range map[string]func(*Config){
		"redis is not a SQL driver": func(c *Config) { c.StorageDriver = "redis" },
		"typo must not fall back to SQLite": func(c *Config) { c.StorageDriver = "postresql" },
		"unlimited connections": func(c *Config) { c.DatabaseMaxOpenConns = 0 },
		"idle exceeds open": func(c *Config) { c.DatabaseMaxIdleConns = 21 },
		"negative idle": func(c *Config) { c.DatabaseMaxIdleConns = -1 },
		"negative lifetime": func(c *Config) { c.DatabaseConnMaxLifetime = -time.Second },
		"negative idle time": func(c *Config) { c.DatabaseConnMaxIdleTime = -time.Second },
	} {
		t.Run(name, func(t *testing.T) {
			cfg := valid
			change(&cfg)
			if cfg.ValidateDatabase() == nil {
				t.Fatal("invalid database configuration was accepted")
			}
		})
	}
}

func TestNormalizeDockerSQLiteDSNLeavesLocalPathWithoutMountedDataDir(t *testing.T) {
	previous := Cfg
	t.Cleanup(func() { Cfg = previous })
	Cfg = Config{StorageDriver: "sqlite", DatabaseDSN: "data/infinite-canvas.db"}

	normalizeDockerSQLiteDSN(filepath.Join(t.TempDir(), "missing-data"))

	if Cfg.DatabaseDSN != "data/infinite-canvas.db" {
		t.Fatalf("DatabaseDSN = %q, want relative local path", Cfg.DatabaseDSN)
	}
}
