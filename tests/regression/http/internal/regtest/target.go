package regtest

import (
	"fmt"
	"log"
	"os"
)

type TargetMode string

const (
	ModeDev        TargetMode = "dev"
	ModeStart      TargetMode = "start"
	ModeBackcompat TargetMode = "backcompat"
)

func Mode() TargetMode {
	switch os.Getenv("REGRESSION_MODE") {
	case "start", "start:ssr", "start:csr":
		return ModeStart
	case "backcompat":
		return ModeBackcompat
	}
	return ModeDev
}

// BaseURL comes from the repo-derived config (REGRESSION_BASE_URL or
// bos.config state), not a hardcoded upstream port.
func BaseURL() string {
	return LoadConfig().BaseURL
}

// Origin is the browser origin the target is configured with (CORS Origin).
func Origin() string {
	return BaseURL()
}

// ScriptName is the package.json script that boots the target for the mode.
func ScriptName() string {
	script, err := scriptForMode(os.Getenv("REGRESSION_MODE"))
	if err != nil {
		log.Fatalf("[regtest] %v", err)
	}
	return script
}

func scriptForMode(raw string) (string, error) {
	switch raw {
	case "", "dev", "dev:ssr":
		return "regression:dev:ssr", nil
	case "dev:csr":
		return "regression:dev:csr", nil
	case "start", "start:ssr":
		return "regression:start:ssr", nil
	case "start:csr":
		return "regression:start:csr", nil
	case "backcompat":
		return "regression:backcompat", nil
	}
	return "", fmt.Errorf("unknown REGRESSION_MODE %q (expected dev:ssr | dev:csr | start:ssr | start:csr | backcompat)", raw)
}
