package regression

import (
	"encoding/json"
	"strings"
	"testing"

	"everything.dev/regression/http/internal/regtest"
)

// The api-key sandbox (plan 091 leg 2): a machine client that holds only an
// api_ key — no session cookie, no browser — can drive the MCP surface
// (initialize, tools/list), a wrong key is refused, and a revoked key loses
// access on the next call. This is the credential shape the agent-loop
// substrate (Alchemy AI processes) hands its sessions.
func TestMcpWithApiKey(t *testing.T) {
	// 1. Anonymous sign-in → session cookie to mint the key with.
	client := regtest.NewCookieClient()
	t.Run("sign_in", func(t *testing.T) {
		status, _, body := regtest.PostEmpty(t, client, baseURL+"/api/auth/sign-in/anonymous")
		regtest.MustStatus(t, status, 200, body)
	})

	// 2. Mint an api key over the session (the auth plugin's oRPC route,
	//    requireAuth-gated; Better Auth apiKey plugin, user-keys configId).
	var apiKey string
	var keyID string
	t.Run("mint_key", func(t *testing.T) {
		status, _, body := regtest.PostJSON(t, client, baseURL+"/api/rpc/auth/createApiKey", map[string]any{
			"json": map[string]any{"name": "regression-mcp-sandbox"},
		}, map[string]string{
			"Origin": regtest.Origin(),
		})
		regtest.MustStatus(t, status, 200, body)

		var result struct {
			JSON struct {
				Key string `json:"key"`
				ID  string `json:"id"`
			} `json:"json"`
		}
		if err := json.Unmarshal([]byte(body), &result); err != nil {
			t.Fatalf("decoding createApiKey response: %v\nBody: %s", err, body)
		}
		if !strings.HasPrefix(result.JSON.Key, "api_") {
			t.Fatalf("expected key with prefix 'api_', got %q", result.JSON.Key[:min(12, len(result.JSON.Key))])
		}
		if result.JSON.ID == "" {
			t.Fatal("expected non-empty key id")
		}
		apiKey = result.JSON.Key
		keyID = result.JSON.ID
	})

	// The Streamable HTTP envelope, on a client that holds ONLY the key:
	// fresh client, no session cookie ever set.
	keyHeaders := func() map[string]string {
		return map[string]string{
			"Accept":    "application/json, text/event-stream",
			"x-api-key": apiKey,
		}
	}
	keyClient := regtest.NewCookieClient()

	initialize := func(id int) map[string]any {
		return map[string]any{
			"jsonrpc": "2.0",
			"id":      id,
			"method":  "initialize",
			"params": map[string]any{
				"protocolVersion": "2024-11-05",
				"capabilities":    map[string]any{},
				"clientInfo":      map[string]any{"name": "api-key-sandbox", "version": "1.0.0"},
			},
		}
	}

	// 3. Initialize with the key alone.
	t.Run("initialize_with_api_key", func(t *testing.T) {
		status, _, body := regtest.PostJSON(t, keyClient, baseURL+"/api/mcp", initialize(1), keyHeaders())
		regtest.MustStatus(t, status, 200, body)

		var result struct {
			Result struct {
				ProtocolVersion string `json:"protocolVersion"`
				ServerInfo      struct {
					Name string `json:"name"`
				} `json:"serverInfo"`
			} `json:"result"`
		}
		if err := json.Unmarshal([]byte(mcpPayload(t, body)), &result); err != nil {
			t.Fatalf("decoding MCP initialize response: %v\nBody: %s", err, body)
		}
		if result.Result.ServerInfo.Name == "" {
			t.Fatalf("expected non-empty serverInfo.name. Body: %s", body)
		}
	})

	// 4. tools/list with the key: the platform's generated tools, ping among them.
	t.Run("tools_list_with_api_key", func(t *testing.T) {
		listReq := map[string]any{
			"jsonrpc": "2.0",
			"id":      2,
			"method":  "tools/list",
			"params":  map[string]any{},
		}
		status, _, body := regtest.PostJSON(t, keyClient, baseURL+"/api/mcp", listReq, keyHeaders())
		regtest.MustStatus(t, status, 200, body)

		var result struct {
			Result struct {
				Tools []struct {
					Name string `json:"name"`
				} `json:"tools"`
			} `json:"result"`
		}
		if err := json.Unmarshal([]byte(mcpPayload(t, body)), &result); err != nil {
			t.Fatalf("decoding tools/list response: %v\nBody: %s", err, body)
		}
		if len(result.Result.Tools) == 0 {
			t.Fatalf("expected at least 1 tool, got 0. Body: %s", body)
		}
		hasPing := false
		for _, tool := range result.Result.Tools {
			if tool.Name == "ping" {
				hasPing = true
				break
			}
		}
		if !hasPing {
			t.Fatalf("expected 'ping' tool in list, not found. Tools: %v", result.Result.Tools)
		}
	})

	// 5. A wrong key is refused at the door.
	t.Run("wrong_key_rejected", func(t *testing.T) {
		wrong := regtest.NewCookieClient()
		status, _, body := regtest.PostJSON(t, wrong, baseURL+"/api/mcp", initialize(1), map[string]string{
			"Accept":    "application/json, text/event-stream",
			"x-api-key": "api_reg_does_not_exist",
		})
		regtest.MustStatus(t, status, 401, body)
		regtest.MustContain(t, body, "Authentication required")
	})

	// 6. Revocation: delete the key over the session, then the same key
	//    that worked above is refused on the next initialize.
	t.Run("revoked_key_rejected", func(t *testing.T) {
		status, _, body := regtest.PostJSON(t, client, baseURL+"/api/rpc/auth/deleteApiKey", map[string]any{
			"json": map[string]any{"id": keyID},
		}, map[string]string{
			"Origin": regtest.Origin(),
		})
		regtest.MustStatus(t, status, 200, body)

		status, _, body = regtest.PostJSON(t, keyClient, baseURL+"/api/mcp", initialize(3), keyHeaders())
		regtest.MustStatus(t, status, 401, body)
		regtest.MustContain(t, body, "Authentication required")
	})
}
