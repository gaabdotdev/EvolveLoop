# V22 baseline versioning — V6.5

Date: 2026-12-18  
Branch: `feat/v6.5-conversational-dev`

## Why rewrite the active report

HEAD moved past `258be79` with the V6.5 conversational layer. The assembled B0 context package for task `curta` changed from **213811** to **213819** tokens (`tiktoken` cl100k_base). Same class of obsolescence documented in `BASELINE-V64-RR.md` — not a tokenizer bug.

## Active report

- Path: `docs/v22/baseline/raw/p0-baseline-report.json`
- Regenerated with `V22_P0_WRITE_REPORT=1`
- `tree_sha`: `6ed8c0c84be857e50d5b0ff232387b030094d41e` (pre-report commit)
- Task `curta` arm B0 `input_tokens`: **213819**

## Historical

- `p0-baseline-report.tree-53ad059.json` remains immutable (`curta` B0 = 217380)
- V6.4 RR active value 213811 is superseded by this V6.5 rewrite for HEAD comparison only
