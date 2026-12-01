---
"everything-dev": patch
---
feat(upgrade): drift-alarm semantics for range pins (plan 079 phase 3) (#586)

`bos upgrade --check` reports a range pin as behind when a newer published release satisfies the window and clears the compat floors, naming the upgrade target; latest-in-window is clean. Exact pins unchanged. Records: ADR 0034 amendment (the no-ranges invariant is superseded — grammar, precedence, and what this does and does not flex) and the publishing-chapter guidance for children tracking release lines.
