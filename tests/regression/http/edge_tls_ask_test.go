package regression

import (
	"net/url"
	"strings"
	"testing"

	"everything.dev/regression/http/internal/regtest"
)

// TestEdgeTlsAsk asserts GET /edge/tls-ask's status-code contract (issue #383):
// the verdict is the status code alone — Caddy's on_demand_tls ignores the
// body — so every assertion here is on the status and the empty body, never a
// payload. Against this stack no hostname carries an active tenant binding
// (the tenants route is #665), so the live deny side is asserted here while
// the allow side (2xx, case-insensitive hostname, active-status gate) is
// covered by the host suite (tests/integration/edge-tls-ask.test.ts) against
// a stubbed bindings map.
func TestEdgeTlsAsk(t *testing.T) {
	client := regtest.NewCookieClient()

	t.Run("unknown hostname is denied with 404", func(t *testing.T) {
		status, _, body := regtest.GetRaw(t, client, baseURL+"/edge/tls-ask?domain=stranger.example")
		regtest.MustStatus(t, status, 404, body)
		if body != "" {
			t.Fatalf("expected an empty body (Caddy ignores it), got: %s", body)
		}
	})

	t.Run("unknown hostname is denied case-insensitively", func(t *testing.T) {
		status, _, body := regtest.GetRaw(t, client, baseURL+"/edge/tls-ask?domain="+url.QueryEscape("STRANGER.EXAMPLE"))
		regtest.MustStatus(t, status, 404, body)
	})

	t.Run("the base gateway hostname is not issuable", func(t *testing.T) {
		status, _, body := regtest.GetRaw(t, client, baseURL+"/edge/tls-ask?domain=host.docker.internal")
		if status == 200 {
			t.Fatalf("a hostname with no active binding must not be issuable, got 200")
		}
		if body != "" {
			t.Fatalf("expected an empty body, got: %s", body)
		}
	})

	t.Run("missing domain query param is a 400", func(t *testing.T) {
		status, _, body := regtest.GetRaw(t, client, baseURL+"/edge/tls-ask")
		regtest.MustStatus(t, status, 400, body)
		if body != "" {
			t.Fatalf("expected an empty body, got: %s", body)
		}
	})

	t.Run("an empty domain query param is a 400", func(t *testing.T) {
		status, _, body := regtest.GetRaw(t, client, baseURL+"/edge/tls-ask?domain=")
		regtest.MustStatus(t, status, 400, body)
	})

	t.Run("a blank domain query param is a 400", func(t *testing.T) {
		status, _, body := regtest.GetRaw(t, client, baseURL+"/edge/tls-ask?domain="+url.QueryEscape("   "))
		regtest.MustStatus(t, status, 400, body)
	})

	t.Run("the endpoint never negotiates content", func(t *testing.T) {
		status, _, body := regtest.GetRaw(t, client, baseURL+"/edge/tls-ask?domain=stranger.example")
		regtest.MustStatus(t, status, 404, body)
		if strings.Contains(strings.ToLower(body), "error") {
			t.Fatalf("status-code-only contract: body must stay empty, got: %s", body)
		}
	})
}
