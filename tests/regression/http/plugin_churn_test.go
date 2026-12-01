package regression

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"everything.dev/regression/http/internal/regtest"
)

// TestPluginChurnAdopt is the backend dev-loop money test (issue #942): churn
// a plugin's source, dev-shape rebuild it while the dev stack keeps running,
// and verify the next request serves the NEW plugin generation with NO manual
// restart — the host's dev adopt reloads the in-process plugin and swaps the
// serving router; the supervisor's adopt replaces the plugin child.
//
// The coherence invariant rides every poll: each response must be a healthy
// 200 carrying the OLD generation's count (0 for a fresh entity) or the NEW
// generation's count (baseline + churn marker) — never an error, never a
// mixed value. The serving pair never splits mid-adopt.
func TestPluginChurnAdopt(t *testing.T) {
	if os.Getenv("BOS_FIXTURE_CHURN") != "1" {
		t.Skip("fixture-churn acceptance — run with BOS_FIXTURE_CHURN=1 (pnpm run test:regression:http:churn:dev)")
	}

	client := regtest.NewCookieClient()
	entityID := fmt.Sprintf("churn-%d", time.Now().UnixMilli())

	// Baseline: the plugin route must be healthy and serving the boot
	// generation (totalCount 0 for a fresh entity) before churning.
	if baseline := pluginVoteCount(t, client, entityID, "baseline", 0); baseline != 0 {
		t.Fatalf("[baseline] expected totalCount 0 for a fresh entity, got %d", baseline)
	}
	time.Sleep(3 * time.Second)

	offsets := regtest.LogOffsets(t, regtest.RegressionLogsWithMarks(t))
	// The edit→serving clock (#1105): starts at the churn trigger — the
	// source touch feeding the rebuild below — and stops when the poll first
	// observes the serving generation moved. The 2s poll cadence quantizes
	// the observation, so samples read as upper bounds at that granularity.
	churnStartedAt := time.Now()
	marker := regtest.EditVotesSourceWithMarker(t)
	regtest.DevShapeRebuildPlugin(t, "plugins/votes")

	// Poll past the settle window + reload time: the next request must serve
	// the new generation without any manual restart, and every response in
	// the window must stay on one coherent generation.
	deadline := time.Now().Add(90 * time.Second)
	swapped := false
	for time.Now().Before(deadline) {
		if pluginVoteCount(t, client, entityID, "post-churn", marker) == marker {
			swapped = true
			recordChurnElapsed(t, "plugin", time.Since(churnStartedAt))
			break
		}
		time.Sleep(2 * time.Second)
	}
	if !swapped {
		t.Fatalf("churn marker %d never served — the plugin generation did not adopt without a restart", marker)
	}

	// The host serving plane's adopt is machine-readable: /health reports
	// the dev adopt's per-plugin serving generations (dev only) — the
	// ADR 0048 contract (HTTP over log text). The supervisor's child
	// replacement line (`[dev] plugins/votes moved to generation 1`) is the
	// second half of the UX contract and rides the session log.
	healthDeadline := time.Now().Add(10 * time.Second)
	adopted := false
	for time.Now().Before(healthDeadline) && !adopted {
		status, _, body := regtest.GetRaw(t, client, baseURL+"/health")
		if status != 200 {
			t.Fatalf("[health] expected 200 during the adopt check, got %d: %s", status, body)
		}
		var payload struct {
			DevAdopt struct {
				Generations map[string]int `json:"generations"`
			} `json:"devAdopt"`
		}
		if err := json.Unmarshal([]byte(body), &payload); err != nil {
			t.Fatalf("[health] undecodable body: %v\nBody: %s", err, body)
		}
		adopted = payload.DevAdopt.Generations["votes"] >= 1
		if !adopted {
			time.Sleep(500 * time.Millisecond)
		}
	}
	if !adopted {
		t.Fatalf("/health never reported a dev-adopt generation for votes — the serving plane did not commit the adopt")
	}

	// The supervisor's child-replacement line is the log contract; the move
	// line trails the marker by a log write, so poll the tail since the
	// pre-churn offset (LinesSince consumes incrementally) until it lands.
	supervisorNeedle := "[dev] plugins/votes moved to generation 1"
	logs := regtest.RegressionLogsWithMarks(t)
	scanDeadline := time.Now().Add(10 * time.Second)
	adoptedLine := false
	for time.Now().Before(scanDeadline) && !adoptedLine {
		tail, nextOffsets := regtest.LinesSince(logs, offsets)
		offsets = nextOffsets
		adoptedLine = strings.Contains(tail, supervisorNeedle)
		if !adoptedLine {
			time.Sleep(500 * time.Millisecond)
		}
	}
	if !adoptedLine {
		t.Fatalf("the dev session never logged %q — the child replacement did not hold\nlogs: %v", supervisorNeedle, logs)
	}
}

// pluginVoteCount posts the votes plugin's anonymous count route through the
// host's composed /api/rpc/votes prefix and fails the test on anything that
// is not a coherent 200: an error status, an error envelope, or a body that
// does not decode. The poll loop's "never splits" invariant lives here.
func pluginVoteCount(t *testing.T, client *http.Client, entityID string, phase string, marker int64) int64 {
	t.Helper()
	status, headers, body := regtest.PostJSON(t, client, baseURL+"/api/rpc/votes/getUpvoteCount", map[string]any{
		"json": map[string]any{"entityId": entityID},
	}, nil)
	if status != 200 {
		t.Fatalf("[%s] expected 200, got %d: %s\nBody: %s", phase, status, regtest.HeadersToString(headers), body)
	}
	var envelope struct {
		JSON struct {
			EntityID   string `json:"entityId"`
			TotalCount int64  `json:"totalCount"`
		} `json:"json"`
		Code string `json:"code"`
	}
	if err := json.Unmarshal([]byte(body), &envelope); err != nil {
		t.Fatalf("[%s] undecodable response: %v\nBody: %s", phase, err, body)
	}
	if envelope.Code != "" {
		t.Fatalf("[%s] oRPC error envelope: %s", phase, body)
	}
	if envelope.JSON.TotalCount != 0 && envelope.JSON.TotalCount != marker {
		t.Fatalf("[%s] incoherent generation — totalCount %d is neither the old generation (0) nor the new (%d)\nBody: %s",
			phase, envelope.JSON.TotalCount, marker, body)
	}
	return envelope.JSON.TotalCount
}

// TestApiChurnAdopt is the api-slot half of the dev-loop money test (#1032):
// churn the api shell's ping route, rebuild it dev-shape while the stack
// keeps running, and verify the host-mediated composed /api surface serves
// the new generation with NO manual restart — the api slot joins the dev
// adopt's set alongside the plugin children (ADR 0051 amendment). The
// coherence invariant rides the poll: status is either the boot generation's
// "ok" or the adopted generation's "ok-<marker>", never an error.
func TestApiChurnAdopt(t *testing.T) {
	if os.Getenv("BOS_FIXTURE_CHURN") != "1" {
		t.Skip("fixture-churn acceptance — run with BOS_FIXTURE_CHURN=1 (pnpm run test:regression:http:churn:dev)")
	}

	client := regtest.NewCookieClient()

	if baseline := apiPingStatus(t, client, baseURL, "baseline"); baseline != "ok" {
		t.Fatalf("[baseline] expected the boot generation's status %q, got %q", "ok", baseline)
	}
	time.Sleep(3 * time.Second)

	churnStartedAt := time.Now()
	marker := regtest.EditApiSourceWithMarker(t, baseURL)
	regtest.DevShapeRebuildPlugin(t, "api")

	deadline := time.Now().Add(90 * time.Second)
	swapped := false
	for time.Now().Before(deadline) {
		served := apiPingStatus(t, client, baseURL, "post-churn")
		if served == fmt.Sprintf("ok-%d", marker) {
			swapped = true
			recordChurnElapsed(t, "api", time.Since(churnStartedAt))
			break
		}
		if served != "ok" {
			t.Fatalf("[post-churn] incoherent generation — status %q is neither the old generation (ok) nor the new (ok-%d)", served, marker)
		}
		time.Sleep(2 * time.Second)
	}
	if !swapped {
		t.Fatalf("churn marker %d never served — the api generation did not adopt without a restart", marker)
	}

	healthDeadline := time.Now().Add(10 * time.Second)
	adopted := false
	for time.Now().Before(healthDeadline) && !adopted {
		status, _, body := regtest.GetRaw(t, client, baseURL+"/health")
		if status != 200 {
			t.Fatalf("[health] expected 200 during the adopt check, got %d: %s", status, body)
		}
		var payload struct {
			DevAdopt struct {
				Generations map[string]int `json:"generations"`
			} `json:"devAdopt"`
		}
		if err := json.Unmarshal([]byte(body), &payload); err != nil {
			t.Fatalf("[health] undecodable body: %v\nBody: %s", err, body)
		}
		adopted = payload.DevAdopt.Generations["api"] >= 1
		if !adopted {
			time.Sleep(500 * time.Millisecond)
		}
	}
	if !adopted {
		t.Fatalf("/health never reported a dev-adopt generation for api — the serving plane did not commit the adopt")
	}
}

// apiPingStatus GETs the api shell's ping route through the host's composed
// /api surface and returns the served `status` — the churn poll's
// coherence signal: "ok" (boot generation) or "ok-<marker>" (adopted). Any
// other shape fails the test.
func apiPingStatus(t *testing.T, client *http.Client, baseURL string, phase string) string {
	t.Helper()
	status, headers, body := regtest.GetRaw(t, client, baseURL+"/api/ping")
	if status != 200 {
		t.Fatalf("[%s] expected 200, got %d: %s\nBody: %s", phase, status, regtest.HeadersToString(headers), body)
	}
	var payload struct {
		Status   string `json:"status"`
		Envelope struct {
			JSON struct {
				Status string `json:"status"`
			} `json:"json"`
		}
	}
	if err := json.Unmarshal([]byte(body), &payload); err != nil {
		t.Fatalf("[%s] undecodable response: %v\nBody: %s", phase, err, body)
	}
	served := payload.Status
	if served == "" {
		served = payload.Envelope.JSON.Status
	}
	if served == "" {
		t.Fatalf("[%s] response carries no status — unexpected shape\nBody: %s", phase, body)
	}
	return served
}

// churnElapsedSample is one leg's edit→serving observation: elapsed from the
// churn trigger (source touch + dev-shape rebuild) to the poll's first sight
// of the new generation served.
type churnElapsedSample struct {
	leg     string
	elapsed time.Duration
}

var (
	churnElapsedMu      sync.Mutex
	churnElapsedSamples []churnElapsedSample
)

// recordChurnElapsed appends one leg's sample and prints the running
// distribution (n, min, p50, p90, max, per-leg) — issue #1105's
// baseline-recording instrument: a distribution across legs, not a single
// run. Measurement only: nothing here gates on a latency, and each later leg
// re-prints the aggregate so the final churn line carries every leg observed.
func recordChurnElapsed(t *testing.T, leg string, elapsed time.Duration) {
	t.Helper()
	churnElapsedMu.Lock()
	churnElapsedSamples = append(churnElapsedSamples, churnElapsedSample{leg: leg, elapsed: elapsed})
	samples := append([]churnElapsedSample(nil), churnElapsedSamples...)
	churnElapsedMu.Unlock()

	t.Logf("[churn-elapsed] %s leg: edit→serving %dms", leg, elapsed.Milliseconds())

	values := make([]float64, 0, len(samples))
	perLeg := make([]string, 0, len(samples))
	for _, s := range samples {
		values = append(values, float64(s.elapsed.Milliseconds()))
		perLeg = append(perLeg, fmt.Sprintf("%s=%dms", s.leg, s.elapsed.Milliseconds()))
	}
	minMs, maxMs := values[0], values[0]
	for _, v := range values[1:] {
		if v < minMs {
			minMs = v
		}
		if v > maxMs {
			maxMs = v
		}
	}
	sort.Strings(perLeg)
	t.Logf("[churn-elapsed] distribution: n=%d min=%dms p50=%.0fms p90=%.0fms max=%dms legs[%s]",
		len(values), int64(minMs),
		regtest.Percentile(values, 50), regtest.Percentile(values, 90), int64(maxMs),
		strings.Join(perLeg, ", "))
}
