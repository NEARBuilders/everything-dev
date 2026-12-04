package regression

import (
	"encoding/json"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"testing"

	"everything.dev/regression/http/internal/regtest"
)

// The agent surface (/llms.txt, /skill.md) carries two guarantees:
//
// 1. No rotten links — every root-relative link a document makes must
//    resolve on the live server.
// 2. Contract clauses — the documents must point agents at the MCP
//    endpoint, API-key auth, and the skill prompt family. The anchors are
//    clauses, not copy: when one goes red the mention disappeared, and the
//    fix is restoring it or updating the contract deliberately.

var markdownLink = regexp.MustCompile(`\[[^\]]*\]\(([^)\s]+)\)`)

func docLinks(body string) []string {
	seen := make(map[string]bool)
	var targets []string
	for _, match := range markdownLink.FindAllStringSubmatch(body, -1) {
		target := match[1]
		if !strings.HasPrefix(target, "/") || strings.HasPrefix(target, "//") || seen[target] {
			continue
		}
		seen[target] = true
		targets = append(targets, target)
	}
	sort.Strings(targets)
	return targets
}

func fetchDoc(t *testing.T, client *http.Client, path string) string {
	t.Helper()
	status, _, body := regtest.GetRaw(t, client, baseURL+path)
	regtest.MustStatus(t, status, 200, body)
	return body
}

func mustMention(t *testing.T, doc, substr, clause string) {
	t.Helper()
	if !strings.Contains(doc, substr) {
		t.Fatalf("contract %q: the document no longer mentions %q — restore the mention or update the contract deliberately.\nDocument: %.400s", clause, substr, doc)
	}
}

// POST-only endpoints a GET cannot probe; mcp_test.go and the RPC suites
// exercise them with the right method.
var postOnlyEndpoints = map[string]bool{
	"/api/mcp":      true,
	"/api/rpc":      true,
	"/api/rpc/auth": true,
}

func mustResolveAll(t *testing.T, client *http.Client, doc string) {
	t.Helper()
	for _, target := range docLinks(doc) {
		if postOnlyEndpoints[target] {
			continue
		}
		status, _, _ := regtest.GetRaw(t, client, baseURL+target)
		alive := (status >= 200 && status < 400) || status == 401 || status == 403 || status == 405
		if !alive {
			t.Errorf("rotten link %q: GET returned %d", target, status)
		}
	}
}

func TestAgentSurface(t *testing.T) {
	client := regtest.NewCookieClient()

	t.Run("llms_txt", func(t *testing.T) {
		doc := fetchDoc(t, client, "/llms.txt")

		t.Run("every_link_resolves", func(t *testing.T) {
			mustResolveAll(t, client, doc)
		})

		t.Run("mentions_mcp", func(t *testing.T) {
			mustMention(t, doc, "/api/mcp", "llms.txt points agents at the MCP server")
		})

		t.Run("mentions_raw_skill_prompt", func(t *testing.T) {
			mustMention(t, doc, "/skill.md", "llms.txt points agents at the raw skill prompt, not only the rendered router")
		})
	})

	t.Run("skill_md", func(t *testing.T) {
		doc := fetchDoc(t, client, "/skill.md")

		t.Run("every_link_resolves", func(t *testing.T) {
			mustResolveAll(t, client, doc)
		})

		t.Run("mentions_mcp_and_api_keys", func(t *testing.T) {
			mustMention(t, doc, "/api/mcp", "skill.md points agents at the MCP server")
			mustMention(t, doc, "x-api-key", "skill.md documents API-key auth")
			mustMention(t, doc, "/settings/api-keys", "skill.md routes agents to API-key creation")
		})

		t.Run("routes_to_entry_skill", func(t *testing.T) {
			mustMention(t, doc, "/skills/everything-dev/talk-to-the-app/SKILL.md", "skill.md's task table routes to the entry skill")
			if !strings.Contains(strings.ToLower(doc), "load one skill") {
				t.Fatalf("contract %q: skill.md must instruct loading one skill", "router discipline")
			}
		})
	})

	t.Run("skill_family_served", func(t *testing.T) {
		doc := fetchDoc(t, client, "/skill.md")
		var family []string
		for _, target := range docLinks(doc) {
			if strings.HasPrefix(target, "/skills/") {
				family = append(family, target)
			}
		}
		if len(family) == 0 {
			t.Fatal("skill.md's task table links no skills")
		}
		for _, path := range family {
			status, _, body := regtest.GetRaw(t, client, baseURL+path)
			if status != 200 {
				t.Errorf("GET %s: expected 200, got %d", path, status)
				continue
			}
			regtest.MustContain(t, body, "name:")
		}
	})

	t.Run("well_known_mcp_json", func(t *testing.T) {
		status, headers, body := regtest.GetRaw(t, client, baseURL+"/.well-known/mcp.json")
		regtest.MustStatus(t, status, 200, body)

		ct := headers.Get("Content-Type")
		if !strings.Contains(ct, "application/json") {
			t.Fatalf("expected application/json content-type, got %q", ct)
		}

		var result struct {
			Name      string `json:"name"`
			Endpoint  string `json:"endpoint"`
			Transport string `json:"transport"`
			Auth      struct {
				Type   string `json:"type"`
				Header string `json:"header"`
			} `json:"auth"`
		}
		if err := json.Unmarshal([]byte(body), &result); err != nil {
			t.Fatalf("decoding mcp.json: %v\nBody: %s", err, body)
		}

		if result.Name == "" {
			t.Fatal("expected non-empty name")
		}
		if !strings.Contains(result.Endpoint, "/api/mcp") {
			t.Fatalf("expected endpoint to contain '/api/mcp', got %q", result.Endpoint)
		}
		if result.Transport != "streamable-http" {
			t.Fatalf("expected transport 'streamable-http', got %q", result.Transport)
		}
		if result.Auth.Type != "api-key" {
			t.Fatalf("expected auth.type 'api-key', got %q", result.Auth.Type)
		}
		if result.Auth.Header != "x-api-key" {
			t.Fatalf("expected auth.header 'x-api-key', got %q", result.Auth.Header)
		}
	})
}
