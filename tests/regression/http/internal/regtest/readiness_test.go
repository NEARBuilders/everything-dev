package regtest

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestWaitForReadyRecordsReadiness(t *testing.T) {
	t.Setenv("REGRESSION_MODE", "start:ssr")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/health", "/api/_health":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"status":"ready"}`))
		default:
			w.Header().Set("Content-Type", "text/html")
			_, _ = w.Write([]byte(`<!doctype html><script>window.__RUNTIME_CONFIG__={}</script>`))
		}
	}))
	defer server.Close()

	proc := &Process{BaseURL: server.URL, done: make(chan struct{})}
	WaitForReady(nil, proc)

	ready := TakeReady()
	if ready == nil {
		t.Fatalf("WaitForReady recorded no readiness measurement")
	}
	if ready.ElapsedMs <= 0 {
		t.Fatalf("ready.ElapsedMs = %d, want a real elapsed time", ready.ElapsedMs)
	}
	if ready.Mode != "start" {
		t.Fatalf("ready.Mode = %q, want start", ready.Mode)
	}
	if ready.BootRunner != "regression:start:ssr" {
		t.Fatalf("ready.BootRunner = %q, want regression:start:ssr", ready.BootRunner)
	}
}
