package regtest

import (
	"encoding/json"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
)

// Readiness budgets by boot class. The budget is a backstop, never the
// detector: a failed fixture build fails the ensure step, a crashed target
// fails through the early-exit check below, and a wedged boot fails the
// stack script's own health probe (which dumps container logs first).
//
//   - dev (2m): source boot, no image build.
//   - backcompat (5m): production-shape boot — the source host loads the
//     published UI/API/plugin chain before it can answer; under CI load that
//     crossed the 2m dev budget while still making progress (runs 46742597820
//     and 47016187113), so it takes the production-class budget.
//   - start (15m): fixture image build + production boot. On hosted CI
//     runners the docker build is always cold (fresh daemon, no layer
//     cache) — the install + dist stages alone run 4-6 minutes, which is
//     what consumed the old 5m budget before the container ever detached.
//
// REGRESSION_READY_TIMEOUT_SECONDS overrides for deliberate triage.
const readinessTimeoutDev = 120 * time.Second
const readinessTimeoutBackcompat = 300 * time.Second
const readinessTimeoutProd = 900 * time.Second

func readinessTimeout(mode TargetMode) time.Duration {
	if raw, err := strconv.Atoi(os.Getenv("REGRESSION_READY_TIMEOUT_SECONDS")); err == nil && raw > 0 {
		return time.Duration(raw) * time.Second
	}
	switch mode {
	case ModeStart:
		return readinessTimeoutProd
	case ModeBackcompat:
		return readinessTimeoutBackcompat
	}
	return readinessTimeoutDev
}

type fatalf interface {
	Fatalf(string, ...any)
}

func WaitForReady(f fatalf, proc *Process) {
	mode := Mode()
	deadline := readinessTimeout(mode)
	baseURL := proc.BaseURL

	log.Printf("Waiting for %s to be ready at %s (timeout: %v)", mode, baseURL, deadline)

	client := &http.Client{Timeout: 3 * time.Second}
	start := time.Now()
	backoff := 500 * time.Millisecond

	for time.Since(start) < deadline {
		select {
		case <-proc.Done():
			reportEarlyExit(f, proc)
			return
		default:
		}

		time.Sleep(backoff)
		backoff = time.Duration(float64(backoff) * 1.5)
		if backoff > 5*time.Second {
			backoff = 5 * time.Second
		}

		if !healthOK(client, baseURL) {
			continue
		}
		if !apiHealthOK(client, baseURL) {
			continue
		}
		if !rootHTMLOK(client, baseURL) {
			continue
		}

		elapsed := time.Since(start)
		log.Printf("Ready after %v", elapsed.Round(time.Millisecond))
		RecordReady(&ReadyMeasurement{
			Mode:       string(mode),
			ElapsedMs:  elapsed.Milliseconds(),
			BootRunner: ScriptName(),
		})
		return
	}

	dumpLogTail(proc.LogPath)
	proc.Stop()
	msg := "Target did not become ready within " + deadline.String()
	if f != nil {
		f.Fatalf(msg)
	} else {
		log.Fatalf(msg)
	}
}

// reportEarlyExit turns a crashed target into an immediate, actionable
// failure instead of waiting out the full readiness timeout.
func reportEarlyExit(f fatalf, proc *Process) {
	dumpLogTail(proc.LogPath)
	proc.Stop()
	msg := "Target process exited before becoming ready (log tail above)"
	if f != nil {
		f.Fatalf(msg)
	} else {
		log.Fatalf(msg)
	}
}

// dumpLogTail prints the end of the dev log so the real boot error is
// visible in the test output.
func dumpLogTail(logPath string) {
	if logPath == "" {
		return
	}
	data, err := os.ReadFile(logPath)
	if err != nil {
		log.Printf("(could not read dev log %s: %v)", logPath, err)
		return
	}
	log.Printf("----- dev log tail (%s) -----\n%s----- end dev log tail -----", logPath, tail(string(data), 8000))
}

func tail(s string, max int) string {
	s = strings.TrimRight(s, "\n")
	if len(s) <= max {
		return s
	}
	return "…\n" + s[len(s)-max:]
}

func healthOK(client *http.Client, baseURL string) bool {
	resp, err := client.Get(baseURL + "/health")
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	return resp.StatusCode == 200 && StatusReady(string(body))
}

func apiHealthOK(client *http.Client, baseURL string) bool {
	resp, err := client.Get(baseURL + "/api/_health")
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	return resp.StatusCode == 200 && StatusReady(string(body))
}

// statusReady accepts both health contracts in the wild: the plain-text
// "OK" body and a JSON body like {"status":"ready"}. "degraded" and
// "failed" keep the readiness loop waiting.
// Exported so boot tests share the dual-contract check.
func StatusReady(body string) bool {
	trimmed := strings.TrimSpace(body)
	if trimmed == "OK" {
		return true
	}
	var result struct {
		Status string `json:"status"`
	}
	if err := json.Unmarshal([]byte(trimmed), &result); err != nil {
		return false
	}
	return result.Status == "ready" || result.Status == "ok"
}

func rootHTMLOK(client *http.Client, baseURL string) bool {
	resp, err := client.Get(baseURL + "/")
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != 200 {
		return false
	}
	ct := resp.Header.Get("Content-Type")
	return strings.Contains(ct, "text/html") && strings.Contains(string(body), "window.__RUNTIME_CONFIG__")
}
