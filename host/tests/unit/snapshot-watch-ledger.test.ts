import { describe, expect, it } from "vitest";
import {
  type AdoptLedger,
  emptyAdoptLedger,
  recordTickOutcome,
  type TickFailure,
} from "../../src/services/snapshot-watch";

const failure = (message = "derive failed"): TickFailure => ({ digest: "d1", message });

describe("recordTickOutcome", () => {
  it("counts consecutive swap failures and keeps the last coordinates", () => {
    let ledger: AdoptLedger = { ...emptyAdoptLedger };
    ledger = recordTickOutcome(ledger, "swap-failed", failure("first"), 1000);
    ledger = recordTickOutcome(ledger, "swap-failed", failure("second"), 2000);
    expect(ledger.consecutiveFailures).toBe(2);
    expect(ledger.lastFailureAt).toBe(2000);
    expect(ledger.lastFailureMessage).toBe("second");
    expect(ledger.lastFailureDigest).toBe("d1");
    expect(ledger.lastFailureOutcome).toBe("swap-failed");
  });

  it("records pointer-unreachable ticks the same way", () => {
    const ledger = recordTickOutcome(
      { ...emptyAdoptLedger },
      "pointer-unreachable",
      { message: "registry unreachable" },
      5000,
    );
    expect(ledger.consecutiveFailures).toBe(1);
    expect(ledger.lastFailureOutcome).toBe("pointer-unreachable");
    expect(ledger.lastFailureMessage).toBe("registry unreachable");
  });

  it("a clean tick resets the streak", () => {
    const failed = recordTickOutcome({ ...emptyAdoptLedger }, "swap-failed", failure(), 1000);
    const recovered = recordTickOutcome(failed, "swapped", undefined, 2000);
    expect(recovered).toEqual(emptyAdoptLedger);
  });

  it("a held adopt is coherent-by-design and clears the failure streak", () => {
    const failed = recordTickOutcome({ ...emptyAdoptLedger }, "swap-failed", failure(), 1000);
    const held = recordTickOutcome(failed, "held", undefined, 2000);
    expect(held).toEqual(emptyAdoptLedger);
  });

  it("a clean tick on an empty ledger returns the same object (no churn)", () => {
    const ledger: AdoptLedger = { ...emptyAdoptLedger };
    expect(recordTickOutcome(ledger, "clean", undefined, 1000)).toBe(ledger);
  });
});
