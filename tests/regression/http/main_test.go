package regression

import (
	"encoding/json"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"everything.dev/regression/http/internal/regtest"
)

var baseURL string

// The published-chain contract's precondition is version alignment (the MF
// share scope refuses cross-version consumption — plan 068 row 18). The gate
// script reports the inter-release window; exit 2 = skewed → the leg is a
// no-op this window and the nightly stays a drift alarm, not a guaranteed
// red. Any other outcome (aligned, or the window state is undeterminable)
// runs the leg — a registry outage must not mask a real regression.
func backcompatWindowSkewed() bool {
	script := filepath.Join("..", "..", "lib", "backcompat-window.mjs")
	cmd := exec.Command("node", script)
	out, err := cmd.CombinedOutput()
	log.Printf("backcompat window gate: %s", strings.TrimSpace(string(out)))
	return err != nil && strings.Contains(string(out), "skewed")
}

func TestMain(m *testing.M) {
	if regtest.Mode() == regtest.ModeBackcompat && backcompatWindowSkewed() {
		log.Println("backcompat skipped: inter-release window open — see the gate output above")
		os.Exit(0)
	}

	regtest.ResetPluginDatabases()

	log.Println("Starting regression test server...")
	proc := regtest.Start(nil)
	if proc == nil {
		log.Println("ERROR: Start returned nil (server failed to start)")
		os.Exit(1)
	}
	baseURL = proc.BaseURL
	log.Printf("Base URL: %s", baseURL)
	regtest.WaitForReady(nil, proc)

	log.Println("Server ready, running tests...")
	code := m.Run()
	log.Println("Tests complete, stopping server...")
	proc.Stop()
	os.Exit(code)
}

func must[T any](t *testing.T, val T, err error) T {
	t.Helper()
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	return val
}

func decode[T any](t *testing.T, body string) T {
	t.Helper()
	var v T
	if err := json.Unmarshal([]byte(body), &v); err != nil {
		t.Fatalf("decoding JSON: %v\nBody: %s", err, body)
	}
	return v
}
