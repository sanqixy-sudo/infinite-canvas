package service

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
	"gorm.io/gorm"
)

func TestCanvasRecoveryAndLookupErrors(t *testing.T) {
	const marker = "CANVAS_RECOVERY_TEST_CHILD"
	if os.Getenv(marker) != "1" {
		cmd := exec.Command(os.Args[0], "-test.run=^TestCanvasRecoveryAndLookupErrors$", "-test.timeout=25s")
		cmd.Env = append(os.Environ(), marker+"=1")
		if output, err := cmd.CombinedOutput(); err != nil { t.Fatalf("isolated recovery: %v\n%s", err, output) }
		return
	}
	config.Cfg = config.Config{StorageDriver: "sqlite", DatabaseDSN: filepath.Join(t.TempDir(), "recovery.db")}
	database, err := repository.DB()
	if err != nil { t.Fatal(err) }
	connection, err := database.DB()
	if err != nil { t.Fatal(err) }
	t.Cleanup(func(){ _ = connection.Close() })
	states := []string{"queued", "processing", "running", "in_progress", "unknown", "completed", "failed", "cancelled"}
	for _, status := range states {
		for _, workflow := range []string{"", "workflow"} {
			id := status+"-"+workflow
			for _, task := range []any{
				&model.CanvasAudioTask{ID:id, UserID:"owner", Status:status, WorkflowRef:workflow, Credits:7, UpdatedAt:"original"},
				&model.CanvasImageTask{ID:id, UserID:"owner", Status:status, WorkflowRef:workflow, Credits:7, UpdatedAt:"original"},
			} { if err := database.Create(task).Error; err != nil { t.Fatal(err) } }
		}
	}
	for _, stamp := range []string{"recovered", "second-start"} {
		if err := repository.MarkInterruptedProductionTasks(stamp); err != nil { t.Fatal(err) }
	}
	for index, status := range states {
		for _, workflow := range []string{"", "workflow"} {
			want, stamp := status, "original"
			if index < 4 && workflow == "" { want, stamp = "unknown", "recovered" }
			id := status+"-"+workflow
			audio, found, err := repository.GetUserCanvasAudioTask("owner", id)
			if err != nil || !found || audio.Status != want || audio.Credits != 7 || audio.UpdatedAt != stamp { t.Fatalf("audio %s recovery failed: %+v %v", id, audio, err) }
			image, found, err := repository.GetUserCanvasImageTask("owner", id)
			if err != nil || !found || image.Status != want || image.Credits != 7 || image.UpdatedAt != stamp { t.Fatalf("image %s recovery failed: %+v %v", id, image, err) }
		}
	}
	if _, found, err := repository.GetUserCanvasImageTask("other", "queued-"); found || err != nil { t.Fatal("foreign task visible") }
	if _, found, err := repository.GetVideoTask("missing"); found || err != nil { t.Fatal("missing task lookup changed") }
	lookupError := errors.New("test database unavailable")
	if err := database.Callback().Query().Before("gorm:query").Register("review:fail-query", func(tx *gorm.DB){ tx.AddError(lookupError) }); err != nil { t.Fatal(err) }
	t.Cleanup(func(){ _ = database.Callback().Query().Remove("review:fail-query") })
	if _, found, err := repository.GetUserCanvasImageTask("owner", "queued-"); found || !errors.Is(err, lookupError) { t.Fatal("image database failure hidden", err) }
	if _, found, err := repository.GetUserVideoTask("owner", "missing"); found || !errors.Is(err, lookupError) { t.Fatal("video database failure hidden", err) }
	if _, found, err := repository.GetVideoTask("missing"); found || !errors.Is(err, lookupError) { t.Fatal("poller database failure hidden", err) }
}
