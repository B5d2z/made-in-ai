# MADE IN AI 1.00

## Model contract

The renderer, Electron tool schemas and Python read `backend/architecture.json`. See `src/services/architecture.ts` and `backend/architecture.py` for derived dimensions and estimates. Blank head width uses hidden size divided by the number of heads. Set a whole width explicitly to use another projection size. Memory estimates reserve space for training and depend on the current device. The tokenizer target can exceed the vocabulary learned on small corpora.

## Recovery

A scratch checkpoint includes its four legacy dimensions, architecture, tokenizer, fingerprint, weights, optimizer, scheduler, scaler and random state. The embedded state takes precedence over the external state file. Restore stages replacement files, rolls back failed replacements and commits the model last. Only the model replacement is atomic at the filesystem level. A power interruption can leave derived sidecars out of date. The previous model remains available for undo. Older snapshots cannot reproduce missing random states.

## Data and evaluation

Use document_id, doc_id or source_id to group related rows. The splitter groups exact duplicates, matching prompts and known document IDs before tokenization. Near duplicate detection uses a bounded prefix and shingle heuristic. It cannot guarantee detection of paraphrases. Test data stays outside model updates. Small corpora may have no holdout. See dataset-report.json, run-manifest.json, evaluation.json and dpo-evaluation.json in local model output where applicable.

## Verification

- Python tests in backend/test_architecture.py exercise four tokenizers, attention variants, precision, recovery, repeatability, legacy loading and export. Test the CUDA case separately on low-memory devices.
- backend/test_quality.py checks split isolation, masking, multilingual and code round trips, and trains a small local LoRA model for DPO. The validation and test sets each contain two examples. This checks the pipeline only.
- tools/test-mcp.cjs sends concurrent HTTP requests to the actual server with a simulated Electron renderer. The test verifies read concurrency, queued writes and project scope.
- npm run typecheck, npm test and npm run build cover the renderer. Testing a real desktop client, an installed upgrade, a power interruption and full media training remain separate integration checks.
