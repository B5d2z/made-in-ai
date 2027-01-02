# Reliability and recovery checks

## What to expect

- Starting a fresh run on a project with an existing model moves the old output to a sibling folder named `previous-…`. If the new process exits before creating model metadata, the app restores the old output and keeps unfinished files separately. Archives use disk space until you remove them.
- Stopping a run signals the trainer, releases a pause and waits for the process to close. If the wait times out, let the trainer finish writing before trying again. A stopped run does not count as a successful test of the new model.
- Native checkpoints contain their training state. The writer prepares the files in the destination filesystem and rolls back earlier replacements if a later replacement fails. This protects against handled write failures. A power outage between file replacements can still require recovery. Keep an independent backup.
- The local generation API accepts one active generation. A second client receives HTTP 429 and can retry after the first request finishes. MCP uses a separate queue for concurrent reads and serialized writes.
- The model inspector uses tensor shapes for scratch checkpoints and SafeTensors. Large fine-tuning datasets spill token and label pairs to temporary storage. Keep space available on the temporary drive.
- If a split has too few independent sources, evaluation metrics can be absent. Image duplicates and segments of a recording stay together. Training loss is never a substitute for validation loss.

## Reproduce the checks

Use the project Python environment and install the dependencies listed in `backend/requirements.txt`. Run these commands from the repository root.

```sh
npm run typecheck
npm test -- --maxWorkers=2
node --test tools/test-*.cjs
npm run build
python -m compileall -q backend
python backend/test_reliability.py -v
python backend/test_quality.py -v
python backend/test_architecture.py -v
```

The architecture suite skips the FP16 case on hosts without CUDA. The recovery test restores step 50 after step 60, checks optimizer, scheduler and RNG state, resumes training and compares the resulting weights exactly. The write failure test interrupts publication of the final file and checks all three saved step numbers.

The media tests use synthetic images and noise. The Hugging Face tests build a tiny model locally. These checks cover correctness on small inputs. They do not establish a maximum model size or guarantee stability for a multi-hour run.

## Compatibility and dependency notes

- Prefer PyTorch Export for new integrations. Python 3.14 and recent PyTorch builds warn about legacy TorchScript. The compatibility path is covered by an export and reload test.
- Pillow 13.1.0 or a later release is required. Fresh installs and updates install this floor from `backend/requirements.txt`. Python 3.11 or newer is required. Image loading converts pictures to RGB or grayscale and does not call `quantize()` or ImageMath.
