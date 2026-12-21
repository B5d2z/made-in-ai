<div align="center">
  <img src="public/icon.png" width="96" height="96" alt="MADE IN AI logo">
  <h1>MADE IN AI</h1>
  <p><strong>Train, test, and export language models from your desktop.</strong></p>
  <p>Arabic and English · Local training with PyTorch · Optional model providers</p>
  <p>
    <a href="#quick-start">Quick start</a> ·
    <a href="#your-first-project">First project</a> ·
    <a href="#model-ids">Model IDs</a> ·
    <a href="#development">Development</a>
  </p>
</div>

[![Six local models with training curves and controls for testing and export](docs/screenshots/models.png)](docs/screenshots/models.png)

MADE IN AI brings dataset preparation, training runs, and model testing into one desktop workspace. Start with a small byte-level transformer, fine-tune an existing model, or connect a model to your own documents. You can run the first training exercise on a CPU without a provider account.

| Review a training run | Compare runs in Arabic |
| --- | --- |
| [![LoRA project with its loss curve, training settings, and example conversations](docs/screenshots/training.png)](docs/screenshots/training.png) | [![Right-to-left evaluation table comparing validation loss and perplexity across six projects](docs/screenshots/evaluation-ar.png)](docs/screenshots/evaluation-ar.png) |

*Screenshots use sample projects and simulated metrics. Select any image to view it at full size.*

## Quick start

### Windows

1. [Download the source](https://github.com/B5d2z/made-in-ai/archive/refs/heads/main.zip) and extract it into a writable folder, or clone the repository.
2. Run **[START.bat](START.bat)**. It checks for Node.js and Python, installs missing runtimes through WinGet when available, and creates a local Python environment in `.venv`. If a runtime was just installed, reopen the launcher when prompted.
3. Wait for the first setup to finish. PyTorch can require several gigabytes of downloads. The launcher tries a CUDA build on systems with NVIDIA drivers and falls back to a standard installation.
4. To switch the default Arabic interface to English, open **الإعدادات → عام → English**. In **Settings → General**, select **Check environment** to verify the Python runtime and device.

### Manual setup

Use Node.js 22 or later with npm and Python 3.11 or 3.12. Run the following from PowerShell.

```powershell
git clone https://github.com/B5d2z/made-in-ai.git
cd made-in-ai
npm ci
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
.\.venv\Scripts\python.exe backend/selftest.py
npm start
```

On macOS or Linux, use `python3 -m venv .venv` and replace `.\.venv\Scripts\python.exe` with `.venv/bin/python`. The Windows launcher is optional. For GPU training, choose a [PyTorch build](https://pytorch.org/get-started/locally/) that matches your hardware.

The self-test trains a tiny model in a temporary directory, reloads it, and generates a short reply. Look for `SELFTEST OK`. Random-looking text is normal at this scale.

## Your first project

1. Open **New project**. Give the project a name and enter a local model ID such as `support/assistant-v1`.
2. Choose **From scratch** and start with a small configuration. Save a draft to collect examples through **Chat training**, or attach a UTF-8 JSONL dataset.
3. Start training and watch the loss and progress in the project details.
4. Open **Test model** to try a prompt. Use **Deploy & export** to copy the resulting files to a folder you choose.

### Training and retrieval

| Goal | Method | What you need |
| --- | --- | --- |
| Learn how training works | From scratch | PyTorch and a small text dataset |
| Adapt a base model | LoRA or full fine-tuning | A local model folder or Hugging Face model ID |
| Reduce GPU memory use | QLoRA | A compatible NVIDIA GPU, CUDA-enabled PyTorch, and `bitsandbytes` |
| Teach a smaller model | Distillation | Compatible local teacher and student models, or a connected teacher that generates examples |
| Train from preferences | DPO | Prompt pairs with chosen and rejected answers |
| Answer using documents | Retrieval-augmented generation | A base model and readable UTF-8 documents such as TXT or Markdown |

A LoRA export contains adapter weights. Keep the matching base model available. Models trained from scratch use the application's own architecture and can be opened through [the Python trainer](backend/trainer.py).

### Dataset examples

Store one JSON object per line in a `.jsonl` file. These examples show the supported record shapes. Use a consistent format and enough examples for your task.

```jsonl
{"prompt":"When does the library open?","response":"It opens at 9 AM on weekdays."}
{"instruction":"Translate ‘Welcome to the library’ into Arabic.","output":"مرحبًا بكم في المكتبة"}
{"messages":[{"role":"user","content":"What can I borrow?"},{"role":"assistant","content":"Books and audio guides."}]}
{"text":"The reading room is on the second floor."}
```

For preference training, put both candidate answers in the same record.

```jsonl
{"prompt":"Where is the reading room?","chosen":"On the second floor.","rejected":"Somewhere in the building."}
```

## Model IDs

| ID | Where to set it | What it controls |
| --- | --- | --- |
| Local model ID | **New project** or the project details | A unique, editable label for search, testing, and export. Leave it blank during creation to use the suggested ID. |
| Base model ID | Training settings | The Hugging Face model or local folder used as the starting point. |
| Provider model ID | **Providers → Add & approve** | The exact name sent to a connected service, including any namespace or version tag. |

Changing a local model ID keeps the training files in place. Each export includes the current ID in `made-in-ai.json`. You can save provider IDs before connecting, including when a server does not list its available models.

## Personalization and storage

In **Settings → Appearance → App logo**, upload a PNG, JPEG, WebP, GIF, or SVG up to 2 MB. The app saves a square PNG locally for the interface and window icon. You can restore the default logo at any time. The installed executable keeps its original icon.

The default workspace is `Documents/MADE IN AI`. Change it in **Settings → General**.

| Folder | Contents |
| --- | --- |
| `Projects/` | Project snapshots, training examples, and model weights |
| `Datasets/` | Imported dataset files |
| `Downloads/` | Downloaded base models |
| `Exports/` | Default destination for model exports |

The desktop app stores settings in Electron's user data directory and saves provider keys through Electron's `safeStorage`. Connecting a provider sends requests to that service. Review examples and prompts before using a remote teacher. Keep private datasets, credentials, generated weights, and local backups out of Git.

## Development

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Vite and Electron with live renderer updates |
| `npm run typecheck` | Check TypeScript types |
| `npm test` | Run the Vitest suite |
| `npm run build` | Build the React interface into `dist/renderer` |
| `npm run build:native` | Build the optional Rust JSONL analyzer with Cargo |
| `npm run dist` | Package the desktop app in `release/` |

Opening the Vite URL in a browser uses a preview bridge with simulated training. Provider discovery can still make network requests. Preview keys stay in memory until the page closes or reloads.

The [React interface](src/) calls a narrow [preload bridge](preload.js). The [Electron main process](main.js) manages local files, [provider requests](electron/providers.js), and the Python worker. Dataset analysis uses [JavaScript](analyze.js) when the [Rust module](native/src/lib.rs) is unavailable. Packaged builds still need a Python environment with the [training dependencies](backend/requirements.txt).

If Electron reports a missing binary after installation, run `npm run setup` and retry `npm start`.

## Rights

Copyright © 2026 MADE IN AI. All rights reserved. The repository does not grant an open-source license. Third-party models, datasets, and dependencies retain their own licenses.
