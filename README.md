<div align="center">
  <img src="public/icon.png" width="96" height="96" alt="MADE IN AI logo">
  <h1>MADE IN AI</h1>
  <h2>Build your AI. Teach it. Own it.</h2>
  <p>Answer questions in your own words. MADE IN AI turns your replies into training examples you can review, train on, and test locally.</p>
  <p>
    <strong>English</strong> · <a href="README.ar.md">العربية</a>
  </p>
  <p>
    <a href="#how-chat-training-works">Chat training</a> ·
    <a href="#quick-start">Quick start</a> ·
    <a href="#your-first-project">First project</a> ·
    <a href="#model-ids">Model IDs</a> ·
    <a href="#development">Development</a>
  </p>
</div>

[![Chat training turns two replies about library cards and borrowing books into two new examples, ready for the next training run](docs/screenshots/chat-training.png)](docs/screenshots/chat-training.png)

## How chat training works

Imagine building an assistant for your local library. You want it to sound like the person at the front desk. Open **Chat training**, pick your project, and give the trainer a role.

> **Trainer prompt**<br>
> Play a first-time library visitor. Ask one short question at a time about borrowing books, getting a card, or finding a quiet place to read.

| The trainer asks | You teach it how to answer |
| --- | --- |
| I just moved here. How do I get a library card? | Welcome! Bring a photo ID and proof of address. Your first card is free. |
| Can I borrow books the same day? | Yes! You can take home up to 10 books today. |

1. **Start a conversation.** Choose a connected model for custom questions, or use the offline question bank. It offers 20 questions per language and follows your app language (Arabic or English). Select **Start session**.
2. **Build a dataset as you talk.** Each reply is saved with its question. Open **Examples** to review the pairs and remove any you want to leave out.
3. **Choose when to train.** In **Setup**, select **New only** to continue from your last checkpoint or include all saved examples. Click **Start training** to update the model.
4. **Try a question it hasn't seen.** Open **Test model** and ask *“I signed up this morning. Can I take five books home?”* Check whether the reply gets both the borrowing rule and the tone right.

## What else can you teach it?

- **Your voice.** Pick an Arabic dialect such as Gulf, Egyptian, Levantine, or Maghrebi. Adjust formality, humor, and personality to suit your audience.
- **Your subject.** Use **Self-training** to generate examples about a topic with a connected model, or import question–answer pairs from JSONL, JSON, or CSV.
- **Your documents.** Connect a model to local notes or manuals with retrieval-augmented generation. It can use relevant passages at answer time without retraining.

## Track your models

Train a small transformer from scratch or fine-tune an existing model on your computer. Compare loss curves, test a saved model, and export its files from the same workspace. Switch between English and right-to-left Arabic at any time.

[![Six local models with training curves and controls for testing and export](docs/screenshots/models.png)](docs/screenshots/models.png)

| Review a training run | Compare runs in Arabic |
| --- | --- |
| [![LoRA project with its loss curve, training settings, and example conversations](docs/screenshots/training.png)](docs/screenshots/training.png) | [![Right-to-left evaluation table comparing validation loss and perplexity across six projects](docs/screenshots/evaluation-ar.png)](docs/screenshots/evaluation-ar.png) |

*Screenshots use sample projects and simulated metrics. Select any image to view it at full size.*

## Local chat

Open **Local chat** and choose **Hugging Face**. Search for a Transformers text generation model such as `HuggingFaceTB/SmolLM2-135M-Instruct`, then click **Install and run**. Once the weights load, send a message. Reopen downloaded models from the selector or choose a local model folder. Chat uses the local Python environment and keeps messages in the current session. No training project is required.

Choose a Chat or Instruct model with a tokenizer and complete model weights. For GGUF, start Ollama and select a local GGUF file or download a single-file quantization in Local chat. Repositories that require custom Python code are unsupported. Gated models require access from the publisher. The size filters cover up to 120B parameters and beyond. Memory estimates are approximate.

## Media and model tools

- **Image and audio training** builds small classifiers from labeled folders. Choose a parent directory with at least two class folders containing JPG, PNG, BMP, WebP, WAV, FLAC or OGG samples. Test new files on the project page. These classifiers predict labels and do not generate media.
- **Local chat** accepts an image with a compatible Transformers vision model or a vision-capable Ollama model. GGUF imports use the local Ollama service. Full, supported Safetensors models can also be exported to Ollama from project details.
- **Settings** includes NVIDIA selection, CPU mode, hybrid processing, resource meters, completion sounds and an encrypted Hugging Face token. Request gated model access from its publisher first. Hybrid training runs the model on the GPU and optimizer updates on the CPU. Compatible Transformers inference can offload layers when needed. Ollama manages its own layer allocation.
- **Chat training** can generate random examples or use a topic. Continuous generation consumes provider quota until stopped or the page is closed. Pause training between optimizer steps while the app stays open. The stop action ends the process.
- **Datasets** can save a cleaned JSONL copy with normalized text and duplicates removed. **Project details** compares answers from the original and trained models when a base model is available.
- Build the Windows online installer from a clean checkout using PowerShell and the script in tools/build-installer.ps1. The installer requires Python and Node.js and downloads the selected dependencies. Use in-app updates for existing installations.

## Training settings

Choose native PyTorch or Hugging Face Accelerate for optimization, backpropagation and gradient clipping. Both use PyTorch models on a single device. **Fit my device**, **Light**, **Medium** and **Advanced** provide editable starting points. Context is configurable up to 32,768 tokens within model limits. The scratch model counts UTF-8 bytes as tokens. Larger contexts and batches require more memory.

## Quick start

### Windows

1. [Download the source](https://github.com/B5d2z/made-in-ai/archive/refs/heads/main.zip) and extract it into a writable folder, or clone the repository.
2. Run **[START.bat](START.bat)**. It checks for Node.js and Python, installs missing runtimes through WinGet when available, and creates a local Python environment in `.venv`. If a runtime was just installed, reopen the launcher when prompted.
3. Wait for the first setup to finish. PyTorch can require several gigabytes of downloads. The launcher tries a CUDA build on systems with NVIDIA drivers and falls back to a standard installation.
4. Open **MADE IN AI** from your desktop on future launches. The shortcut uses the built app directly. Keep the project folder in place and rerun **START.bat** if you move it or change the source code.
5. To switch the default Arabic interface to English, open **الإعدادات → عام → English**. In **Settings → General**, select **Check environment** to verify the Python runtime and device.

### Updating on Windows

Open **App updates** in the sidebar or **Settings → General**. The app checks the public GitHub main branch on startup and every six hours. Select **Install and restart** to apply the displayed revision. Save any temporary chats first. Updates prepare the interface before restarting and keep the previous files in `.backup`. Git checkouts must be clean and on a main branch that can fast-forward. Packaged builds require a separate installer.

For each feature release, bump the application version and add a bilingual entry to `electron/releases.json`. The first launch after an update shows the new features once. Maintenance revisions use a general improvements message without displaying commit or issue text.

### Manual setup

Use Node.js 24 LTS with npm and Python 3.11 or 3.12. Run the following from PowerShell.

```powershell
git clone https://github.com/B5d2z/made-in-ai.git
cd made-in-ai
npm ci
npm run setup
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
.\.venv\Scripts\python.exe backend/selftest.py
npm start
```

On macOS or Linux, use `python3 -m venv .venv` and replace `.\.venv\Scripts\python.exe` with `.venv/bin/python`. The Windows launcher is optional. For GPU training, choose a [PyTorch build](https://pytorch.org/get-started/locally/) that matches your hardware.

The self-test trains a tiny model in a temporary directory, reloads it, and generates a short reply. Look for `SELFTEST OK`. Random-looking text is normal at this scale.

## Your first project

1. Open **New project**. Give the project a name and enter a local model ID such as `library/guide-v1`.
2. Choose **Fine-tuning** with a compatible base model for a conversational assistant. For a small CPU experiment, choose **From scratch**.
3. Select **Save as draft** and [collect your first examples in chat](#how-chat-training-works). You can also attach a UTF-8 JSONL dataset.
4. Start training, monitor the loss curve, and try your own prompts in **Test model**. Use **Deploy & export** to copy the resulting files to a folder you choose.

### Training and retrieval

| Goal | Method | What you need |
| --- | --- | --- |
| Learn how training works | From scratch | PyTorch and a small text dataset |
| Adapt a base model | LoRA or full fine-tuning | A local model folder or Hugging Face model ID |
| Reduce GPU memory use | QLoRA | A compatible NVIDIA GPU, CUDA-enabled PyTorch, and `bitsandbytes` |
| Teach a smaller model | Distillation | Compatible local teacher and student models, or a connected teacher that generates examples |
| Train from preferences | DPO | Prompt pairs with chosen and rejected answers |
| Improve answers with rewards | Reinforcement learning | A trained model, prompts, and rule rewards or preference pairs |
| Detect objects in images | Object detection | Images with bounding boxes, or a YOLO, COCO, or VOC folder |
| Answer using documents | Retrieval-augmented generation | A base model and readable UTF-8 documents such as TXT or Markdown |

A LoRA export contains adapter weights. Keep the matching base model available. Models trained from scratch use the application's own architecture and can be opened through [the Python trainer](backend/trainer.py).

### Local generation API

On **Deploy & export**, start the local API. It listens only on `127.0.0.1`. Send `POST /generate` with JSON `{ "dir": "<model folder>", "text": "Hello" }`. `GET /health` reports whether the server is running. The API does not accept connections from other computers.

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
| `npm run dist` | Fetch the pinned electron-builder tool on demand and package the desktop app in `release/` |

Opening the Vite URL in a browser uses a preview bridge with simulated training. Provider discovery can still make network requests. Preview keys stay in memory until the page closes or reloads.

The [React interface](src/) calls a narrow [preload bridge](preload.js). The [Electron main process](main.js) manages local files, [provider requests](electron/providers.js), and the Python worker. Dataset analysis uses [JavaScript](analyze.js) when the [Rust module](native/src/lib.rs) is unavailable. Packaged builds still need a Python environment with the [training dependencies](backend/requirements.txt).

The first `npm run setup` downloads the desktop runtime from GitHub Releases through the official Electron installer. If the download is interrupted, check network access and rerun `npm run setup` before `npm start`.

## Rights

Copyright © 2026 MADE IN AI. All rights reserved. MADE IN AI is **source-available**: the source code is published for viewing and reference only, under the terms in [LICENSE](LICENSE). Using the official app is free for personal, non-commercial use under the [End-User License Agreement](EULA.md). Creating and publishing videos and content, including tutorials, reviews, demos, and showcasing results on monetized channels such as YouTube, is permitted and is not prohibited commercial use, provided the app is used as distributed. Content and outputs you create belong to you. Other commercial use, licensing, or acquisition requires written permission. Third-party models, datasets, and dependencies retain their own licenses.
