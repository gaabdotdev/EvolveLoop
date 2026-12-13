# Bubblewrap skips (V6.4 Recovery Reliability)

Host: `bwrap` 0.11.0 at `/usr/bin/bwrap` (present).

| Test | Skip condition | Meaning |
|---|---|---|
| `v1-sec-01-bwrap-wrapper` → `FAIL honest: bwrap binary missing…` | `it.skipIf(hasBwrap)` | Negative case: only runs when `bwrap` is **absent**. Documents that confinement cannot be proven. |
| `m20-sandbox-bwrap-active` → `FAIL honest: bwrap missing…` | `it.skipIf(hasBwrap)` | Same pattern for M20 sandbox ON claim. |

Positive paths still run when `bwrap` is installed (`it.runIf(hasBwrap)` / assertions that `hasBwrap` is true).

SKIP ≠ PASS. These two skips are expected on a correctly configured host with bubblewrap installed. They do not hide a missing-binary failure: that failure is exactly what the skipped tests would assert if the binary were gone.

Risk if misconfigured: low for "bwrap present but broken" — integration tests that execute `bwrap --ro-bind` still run when the binary exists.
