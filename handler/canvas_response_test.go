package handler

import (
	"bytes"
	"errors"
	"io"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestCanvasResponsePreservesLargeAndChunkedResults(t *testing.T) {
	recorder := &canvasAIResponseRecorder{ResponseRecorder: httptest.NewRecorder()}
	chunk := bytes.Repeat([]byte("x"), 1<<20)
	for i := 0; i < canvasAIResponseLimit/len(chunk); i++ {
		if n, err := recorder.Write(chunk); err != nil || n != len(chunk) {
			t.Fatalf("chunk %d: %d, %v", i, n, err)
		}
	}
	if recorder.Body.Len() != canvasAIResponseLimit { t.Fatal("response was truncated") }
	if n, err := io.WriteString(recorder, "overflow"); n != 0 || !errors.Is(err, errCanvasAIResponseTooLarge) {
		t.Fatalf("overflow accepted: %d, %v", n, err)
	}
	if _, err := recorder.Write(nil); !errors.Is(err, errCanvasAIResponseTooLarge) { t.Fatal("overflow flag was lost") }
	if recorder.Body.Len() != canvasAIResponseLimit { t.Fatal("overflow changed captured data") }
}

func TestCanvasResponseStringWritesPreserveHeaders(t *testing.T) {
	recorder := &canvasAIResponseRecorder{ResponseRecorder: httptest.NewRecorder()}
	recorder.Header().Set("Content-Type", "application/json")
	recorder.WriteHeader(201)
	if _, err := io.WriteString(recorder, `{"result":"ok"}`); err != nil { t.Fatal(err) }
	recorder.Flush()
	response := recorder.Result()
	defer response.Body.Close()
	if response.StatusCode != 201 || response.Header.Get("Content-Type") != "application/json" || recorder.Body.String() != `{"result":"ok"}` {
		t.Fatal("response contract changed")
	}
}

func TestCanvasBinaryAudioRejectsEmptyAndErrorPages(t *testing.T) {
	for _, tc := range []struct { body, mime string }{
		{"", "audio/mpeg"}, {"<html>gateway error</html>", "text/html"},
		{"<html>gateway error</html>", "audio/mpeg"}, {`{"error":"failed"}`, "application/json"},
		{"upstream failed", "application/octet-stream"},
	} {
		if _, err := canvasBinaryAudioMIME([]byte(tc.body), tc.mime); err == nil { t.Errorf("accepted %q as %s", tc.body, tc.mime) }
	}
	wav := append([]byte("RIFF\x00\x00\x00\x00WAVE"), make([]byte, 32)...)
	for _, mime := range []string{"audio/wav", "application/octet-stream", ""} {
		if got, err := canvasBinaryAudioMIME(wav, mime); err != nil || !strings.HasPrefix(got, "audio/") { t.Fatalf("valid WAV rejected: %s %v", got, err) }
	}
}

func TestCanvasGeminiThoughtImagesExcluded(t *testing.T) {
	payload := []byte(`{"candidates":[{"content":{"parts":[{"thought":true,"inlineData":{"mimeType":"image/png","data":"dGhvdWdodA=="}},{"inlineData":{"mimeType":"image/png","data":"cmVzdWx0"}}]}}]}`)
	urls, _, _, err := imageURLsFromAIResponse(payload, "application/json", true, false)
	if err != nil || len(urls) != 1 || !strings.HasSuffix(urls[0], "cmVzdWx0") { t.Fatalf("unexpected results: %v %v", urls, err) }
}
