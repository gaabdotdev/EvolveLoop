# V22 baseline versioning — V6.4 Recovery Reliability

Date: 2026-12-13  
Branch: `test/v6.4-real-project-benchmarks`

## Historical report (immutable)

- Path: `docs/v22/baseline/raw/p0-baseline-report.tree-53ad059.json`
- `tree_sha`: `53ad05911118408d48f334bf991fb299e7c2d5b2`
- Task `curta` arm B0 `input_tokens`: **217380**
- Preserved byte-for-byte from the report that was locked to that tree.

## Current report (active comparison target)

- Path: `docs/v22/baseline/raw/p0-baseline-report.json`
- Regenerated with `V22_P0_WRITE_REPORT=1` and `tiktoken==0.8.0` in `docs/v22/baseline/.venv`.
- Task `curta` arm B0 `input_tokens`: **213811**
- `input_tokens` is the assembled context package for the official corpus (B0: `rg` hits up to 45 paths). The live count diverges from 217380 because the repository tree changed substantially since `53ad059` (hundreds of paths). The harness also searches the repo (`rgHits`), so the count is not a pure function of the 21 task paths alone.

## Classification

Obsolescence of the locked historical reference relative to HEAD — not a tokenizer bug and not silent rewriting of history. The historical file remains the record of `53ad059`. The active test compares against the current report whose `tree_sha` is the commit immediately before the report-only update.
