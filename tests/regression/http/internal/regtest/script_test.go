package regtest

import (
	"strings"
	"testing"
)

func TestScriptForModeMapsEachVariantToItsOwnScript(t *testing.T) {
	cases := []struct {
		mode   string
		script string
	}{
		{"", "regression:dev:ssr"},
		{"dev", "regression:dev:ssr"},
		{"dev:ssr", "regression:dev:ssr"},
		{"dev:csr", "regression:dev:csr"},
		{"start", "regression:start:ssr"},
		{"start:ssr", "regression:start:ssr"},
		{"start:csr", "regression:start:csr"},
		{"backcompat", "regression:backcompat"},
	}
	for _, tc := range cases {
		script, err := scriptForMode(tc.mode)
		if err != nil {
			t.Fatalf("scriptForMode(%q): %v", tc.mode, err)
		}
		if script != tc.script {
			t.Fatalf("scriptForMode(%q) = %q, want %q", tc.mode, script, tc.script)
		}
	}
}

func TestScriptForModeRejectsUnknownModes(t *testing.T) {
	for _, mode := range []string{"dev:cssr", "ssr", "DEV:CSR", "dev:ssr ", "bench"} {
		script, err := scriptForMode(mode)
		if err == nil {
			t.Fatalf("scriptForMode(%q) = %q, want an error", mode, script)
		}
		if !strings.Contains(err.Error(), mode) {
			t.Fatalf("scriptForMode(%q) error %v does not name the mode", mode, err)
		}
	}
}

func TestScriptNameDerivesFromEnv(t *testing.T) {
	t.Setenv("REGRESSION_MODE", "dev:csr")
	if script := ScriptName(); script != "regression:dev:csr" {
		t.Fatalf("ScriptName with REGRESSION_MODE=dev:csr = %q, want regression:dev:csr", script)
	}
}
