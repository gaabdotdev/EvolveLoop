# Session Continuity (V6.5)

**Código:** `orchestrator/src/v65/session/continuity.ts`

Persiste: sessão (modo/exec/autonomia), chat JSONL, checkpoints, ponteiros MSO.  
`assessSessionRestore` **avalia** sem fingir resume. Resume seguro só com `safe_to_resume`.  
Controlo real: `pauseJourneyTask` / `resumeJourneyTask` / `cancelJourneyTask` (V6.4).
