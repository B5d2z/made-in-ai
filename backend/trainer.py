import subprocess
import threading
import data_quality as quality
from pathlib import Path
import checkpoints as snapshots
import sys, os, json, re, math, random, traceback, time, shutil, tempfile
from array import array
import datalib
from train_state import (
    assert_tokenizers_compatible,
    build_scheduler,
    load_train_state,
    pack_state,
    restore_rng,
    save_train_state,
)

os.environ["USE_HUB_KERNELS"] = "NO"
os.environ["DISABLE_KERNEL_MAPPING"] = "1"

def emit(t, **k):
    print(json.dumps({"type": t, **k}, ensure_ascii=False), flush=True)

def dev():
    import torch
    choice = os.environ.get("MIA_DEVICE", "auto")
    if choice == "cpu":
        return "cpu"
    if choice.startswith(("cuda", "hybrid")):
        if not torch.cuda.is_available():
            raise RuntimeError("CUDA غير متاحة في بيئة Python المحددة. اختر المعالج أو ثبّت PyTorch مع CUDA.")
        torch.cuda.set_device(int(choice.split(":")[-1]))
        return "cuda"
    if torch.cuda.is_available():
        return "cuda"
    mps = getattr(torch.backends, "mps", None)
    return "mps" if mps and mps.is_available() else "cpu"

def norm(o, allow_prompt=False):
    if not isinstance(o, dict):
        return None
    g = lambda *ks: next((o[k] for k in ks if o.get(k)), None)
    turns = o.get("messages") if isinstance(o.get("messages"), list) else o.get("conversations")
    if isinstance(turns, list):
        clean = []
        for m in turns:
            role = datalib.ROLES.get(str(m.get("role") or m.get("from") or "").lower()) if isinstance(m, dict) else None
            content = str(m.get("content") or m.get("value") or "") if role else ""
            if role and content:
                clean.append({"role": role, "content": content})
        if {"user", "assistant"} <= {m["role"] for m in clean}:
            return {"messages": clean}
    p, r = g("prompt", "instruction", "question", "input"), g("response", "output", "answer", "completion")
    ch, rj = g("chosen"), g("rejected")
    if p and ch and rj:
        return {"prompt": str(p), "chosen": str(ch), "rejected": str(rj)}
    if p and r:
        return {"prompt": str(p), "response": str(r)}
    if p and allow_prompt:
        return {"prompt": str(p)}
    text = g("text", "content", "article", "body")
    return {"text": str(text)} if text else None

class Rows:
    def __init__(self, c):
        self.files, self.where, self.offset, self.pref = [], array("H"), array("q"), array("q")
        self.raw, self.sft = array("q"), array("q")
        self.allow_prompt = c.get("method") in ("rl","ppo","grpo")
        excluded = set()
        for p in c.get("exclude", []):
            with open(p, encoding="utf-8") as f:
                for line in f:
                    excluded.add(clean_key(json.loads(line).get("question", "")))
        cache = os.path.join(c.get("out") or tempfile.mkdtemp(), ".cache")
        os.makedirs(cache, exist_ok=True)
        audit = quality.Partition()
        try:
            self._index(c, audit, cache, excluded)
        except BaseException:
            for stream in self.files:
                stream.close()
            raise
        finally:
            audit.candidates.close()

    def _index(self, c, audit, cache, excluded):
        quality.check_stop(c)
        sources = []
        documents = {}
        for n, p in enumerate(c.get("data", [])):
            if p.lower().endswith(".jsonl"):
                sources.append(p)
                continue
            target = os.path.join(cache, f"{n}.jsonl")
            if p.lower().endswith((".txt",".md")):
                documents[target] = str(n)
            reader = datalib.records(p, "train") if p.lower().endswith(datalib.FORMATS) else datalib.read_txt(p, "train")
            with open(target, "w", encoding="utf-8") as out:
                for count, (_, value, error, _) in enumerate(reader):
                    if count % 256 == 0:
                        quality.check_stop(c)
                    if not error:
                        out.write(json.dumps(value, ensure_ascii=False, default=str) + "\n")
            sources.append(target)
        if c.get("pairs"):
            target = os.path.join(cache, "pairs.jsonl")
            with open(target, "w", encoding="utf-8") as out:
                for value in c["pairs"]:
                    out.write(json.dumps(value, ensure_ascii=False) + "\n")
            sources.append(target)
        skipped = 0
        for p in sources:
            number = len(self.files)
            self.files.append(open(p, "rb"))
            position = 0
            line_number = 0
            while True:
                if line_number % 256 == 0:
                    quality.check_stop(c)
                line_number += 1
                line = self.files[number].readline()
                if not line:
                    break
                start, position = position, position + len(line)
                try:
                    raw = json.loads(line.decode("utf-8-sig", "ignore"))
                    row = norm(raw, self.allow_prompt)
                except ValueError:
                    row = None
                if not row:
                    audit.invalid += 1
                    continue
                asked = [m["content"] for m in row.get("messages", []) if m["role"] == "user"] or [row.get("prompt", "")]
                if excluded and any(clean_key(q) in excluded for q in asked):
                    skipped += 1
                    continue
                if not audit.add(raw, row, documents.get(p)):
                    continue
                index = len(self.offset)
                self.where.append(number)
                self.offset.append(start)
                if "chosen" in row:
                    self.pref.append(index)
                if "text" in row:
                    self.raw.append(index)
                if "response" in row or "messages" in row:
                    self.sft.append(index)
        self.split = audit.finish(c)
        if not c["_quality"]["reliableValidation"]:
            emit("log",msg="Few independent validation documents. Metrics may be unreliable or unavailable.")
        emit("log",msg="Dataset report: "+json.dumps({k:c["_quality"][k] for k in ("counts","duplicates","nearDuplicates","invalid","lowQuality")}))
        if skipped:
            emit("log", msg=f"Skipped {skipped} rows that match test questions")

    def __len__(self):
        return len(self.offset)

    def __getitem__(self, i):
        f = self.files[self.where[i]]
        f.seek(self.offset[i])
        return norm(json.loads(f.readline().decode("utf-8-sig", "ignore")), self.allow_prompt)

class View:
    def __init__(self, source, indices, convert=lambda x: x):
        self.source, self.indices, self.convert = source, indices, convert

    def __len__(self):
        return len(self.indices)

    def __getitem__(self, i):
        if isinstance(i, slice):
            return [self[j] for j in range(*i.indices(len(self)))]
        return self.convert(self.source[self.indices[i]])

    def __iter__(self):
        return (self[i] for i in range(len(self)))

def clean_key(text):
    return " ".join(str(text).split()).casefold()

def data(c):
    if "_rows" not in c:
        c["_rows"] = Rows(c)
    return c["_rows"]

def pfx(system, p):
    return (system + "\n\n" if system else "") + "### المستخدم:\n" + p + "\n### المساعد:\n"

def render(row, system):
    if "text" in row:
        return row["text"]
    if "messages" not in row:
        return pfx(system, row["prompt"]) + row["response"]
    system = "\n".join([system] + [m["content"] for m in row["messages"] if m["role"] == "system"]).strip()
    out = system + "\n\n" if system else ""
    for m in row["messages"]:
        if m["role"] == "user":
            out += "### المستخدم:\n" + m["content"] + "\n"
        elif m["role"] == "assistant":
            out += "### المساعد:\n" + m["content"] + "\n"
    return out.rstrip("\n")

def texts_of(c, indices, suffix=""):
    s = c.get("system", "")
    return View(data(c), indices, lambda r: render(r, s) + suffix)

def stages(c):
    rows = data(c)
    parts = [("pretrain", rows.raw), ("sft", rows.sft)]
    parts = [(name, ids) for name, ids in parts if len(ids)]
    if len(parts) == 2 and not c.get("staged"):
        return [("sft", rows.raw + rows.sft)]
    return parts

class Chunks:
    def __init__(self, c, tok, texts, length):
        self.texts, self.row, self.start, self.end = texts, array("q"), array("q"), array("q")
        self.eos = tok.eos_token or ""
        source, limit = texts.source, max(8, length - 2)
        split_rows = 0
        for i in range(len(texts)):
            if i % 500 == 0 and stopping(c):
                break
            row = source[texts.indices[i]]
            text = texts[i]
            if "text" not in row or len(text.encode("utf-8")) <= limit:
                self.add(i, 0, -1)
                continue
            if getattr(tok, "is_fast", False):
                offsets = tok(text, add_special_tokens=False, return_offsets_mapping=True)["offset_mapping"]
                pieces = [(offsets[k][0], offsets[min(k + limit, len(offsets)) - 1][1]) for k in range(0, len(offsets), limit)]
            else:
                size = max(4, limit // 2)
                pieces = [(k, k + size) for k in range(0, len(text), size)]
            split_rows += len(pieces) > 1
            for n, (a, b) in enumerate(pieces):
                self.add(i, a, -1 if n == len(pieces) - 1 else b)
        if split_rows:
            emit("log", msg=f"Split {split_rows} long texts into {len(self.row)} training pieces")

    def add(self, row, start, end):
        self.row.append(row)
        self.start.append(start)
        self.end.append(end)

    def __len__(self):
        return len(self.row)

    def __getitem__(self, i):
        if isinstance(i, slice):
            return [self[j] for j in range(*i.indices(len(self)))]
        text = self.texts[self.row[i]]
        if self.end[i] >= 0:
            return text[self.start[i]:self.end[i]]
        return text[self.start[i]:] + self.eos

    def __iter__(self):
        return (self[i] for i in range(len(self)))

def split(texts):
    order = array("q", range(len(texts)))
    random.Random(42).shuffle(order)
    k = max(1, len(order) // 10) if len(order) >= 10 else 0
    return View(texts, order[k:]), View(texts, order[:k])

def _gpu_telemetry(index=0):
    try:
        out = subprocess.check_output(
            ["nvidia-smi", "-i", str(index), "--query-gpu=temperature.gpu,power.draw", "--format=csv,noheader,nounits"],
            stderr=subprocess.DEVNULL, timeout=2, text=True,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)
        ).strip().splitlines()
        if out:
            parts = [p.strip() for p in out[0].split(",")]
            res = {}
            if len(parts) >= 1 and parts[0].replace(".", "", 1).isdigit():
                res["gpu_temp"] = float(parts[0])
            if len(parts) >= 2 and parts[1].replace(".", "", 1).isdigit():
                res["gpu_power"] = float(parts[1])
            return res
    except Exception:
        pass
    return {}

def _prune_checkpoints(out_dir, max_keep):
    ck_dir = os.path.join(out_dir, "checkpoints")
    if not os.path.isdir(ck_dir):
        return
    entries = [os.path.join(ck_dir, f) for f in os.listdir(ck_dir) if f.startswith("step-") and f.endswith(".pt")]
    entries.sort(key=lambda p: os.path.getmtime(p))
    limit = max(1, int(max_keep))
    for old in entries[:-limit]:
        try:
            os.remove(old)
        except OSError:
            pass

def save_requested(c):
    flag = os.path.join(c["out"], ".save")
    if os.path.exists(flag):
        try:
            os.remove(flag)
        except OSError:
            pass
        return True
    return False

class Meter:
    def __init__(self, c, model=None, updater=None, ctx=None, data_bytes=None, batch_size=None, prior=None):
        self.c, self.start, self.last, self.tokens, self.paused = c, time.time(), 0, 0, 0
        self.saved = time.time()
        self.shown, self.text = 0, ""
        self.updater = updater
        self.ctx = ctx
        self.data_bytes = data_bytes
        self.batch_size = batch_size or int(c.get("batch", 1))
        self.samples = 0
        self.params = sum(p.numel() for p in model.parameters()) if model is not None else None
        self.trainable_params = sum(p.numel() for p in model.parameters() if p.requires_grad) if model is not None else None
        self.best_loss = prior.get("best_loss") if isinstance(prior, dict) else None
        self.best_val_loss = prior.get("best_val_loss") if isinstance(prior, dict) else None
        self.best_step = int(prior.get("best_step", 0)) if isinstance(prior, dict) else 0
        self.last_checkpoint = None
        self.last_checkpoint_step = int(prior.get("step", 0)) if isinstance(prior, dict) else 0
        self.patience = max(0, int(c.get("early_stopping_patience", 0) or 0))
        self.min_delta = float(c.get("early_stopping_min_delta", 0.001) or 0.001)
        self.bad_evals = 0
        self.early_stopped = False
        self.new_best = False
        self.last_gpu_poll = 0
        self.gpu_cache = {}
        self.series = self._load_history() if c.get("resume") else []

    def _load_history(self):
        hp = os.path.join(self.c["out"], "history.json")
        if not os.path.isfile(hp):
            return []
        try:
            with open(hp, encoding="utf-8") as stream:
                data = json.load(stream)
            return data if isinstance(data, list) else []
        except Exception:
            return []

    def save_history(self):
        hp = os.path.join(self.c["out"], "history.json")
        tmp = hp + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self.series[-2000:], f)
        os.replace(tmp, hp)

    def mark_checkpoint(self, name, step):
        self.last_checkpoint = name
        self.last_checkpoint_step = step
        self.saved = time.time()
        self.save_history()

    def _refresh_gpu(self, index):
        self.gpu_cache = _gpu_telemetry(index)

    def report(self, step, total, loss, epoch, phase, tokens, validate=None, force=False, done=None, sample=None, samples=0, rl=None):
        self.tokens += tokens
        self.samples += samples or self.batch_size
        self.new_best = False
        every = max(1, min(total // 20, 500))
        val = validate() if validate and (step % every == 0 or step == total) else None
        loss_r = round(loss, 4)
        if self.best_loss is None or loss_r < self.best_loss:
            self.best_loss = loss_r
            if self.best_val_loss is None:
                self.best_step = step
        if val is not None:
            val_r = round(val, 4)
            if self.best_val_loss is None or val_r < self.best_val_loss - self.min_delta:
                self.best_val_loss = val_r
                self.best_step = step
                self.bad_evals = 0
                self.new_best = True
            else:
                self.bad_evals += 1
                if self.patience > 0 and self.bad_evals >= self.patience:
                    self.early_stopped = True
        now = time.time()
        if not (force or val is not None or step == total or self.early_stopped or now - self.last >= 0.5):
            return
        self.last = now
        paused_s = getattr(self.updater, "paused_total", self.paused) if self.updater else self.paused
        elapsed = max(0.001, now - self.start - paused_s)
        done_n = max(1, done if done is not None else step)
        extra = {
            "tokens": self.tokens,
            "samples": self.samples,
            "tps": round(self.tokens / elapsed, 1),
            "sps": round(self.samples / elapsed, 2),
            "elapsed": round(elapsed),
            "eta": round(elapsed / done_n * max(0, total - step)),
            "epochs": int(self.c.get("epochs", 1)),
            "batch_size": self.batch_size,
            "best_loss": self.best_loss,
            "best_step": self.best_step,
        }
        if self.best_val_loss is not None:
            extra["best_val_loss"] = self.best_val_loss
        if self.params is not None:
            extra["params"] = self.params
            extra["trainable_params"] = self.trainable_params
        if self.ctx is not None:
            extra["ctx"] = self.ctx
        if self.data_bytes is not None:
            extra["data_bytes"] = self.data_bytes
        if self.last_checkpoint:
            extra["last_checkpoint"] = self.last_checkpoint
            extra["last_checkpoint_step"] = self.last_checkpoint_step
        if self.updater is not None:
            if hasattr(self.updater, "lr"):
                extra["lr"] = self.updater.lr()
            if hasattr(self.updater, "grad_norm"):
                extra["grad_norm"] = round(float(self.updater.grad_norm), 4)
        if self.early_stopped:
            extra["early_stopped"] = True
        if sample and now - self.shown >= 2:
            self.shown, self.text = now, sample()[:600]
        if self.text:
            extra["sample"] = self.text
        if val is not None:
            extra.update(val_loss=round(val, 4), ppl=round(math.exp(min(val, 20)), 2))
        if isinstance(rl, dict):
            extra.update({key: rl[key] for key in ("reward", "kl", "policy_loss", "response_length") if rl.get(key) is not None})
        try:
            import psutil, torch
            extra.update(ram=psutil.Process().memory_info().rss, ram_total=psutil.virtual_memory().total)
            if torch.cuda.is_available() and dev() == "cuda":
                free, whole = torch.cuda.mem_get_info()
                extra.update(vram=whole - free, vram_total=whole)
                if now - self.last_gpu_poll >= 5:
                    self.last_gpu_poll = now
                    device_index = torch.cuda.current_device()
                    visible = os.environ.get("CUDA_VISIBLE_DEVICES", "").split(",")
                    if device_index < len(visible) and visible[device_index].strip():
                        device_index = visible[device_index].strip()
                    threading.Thread(target=self._refresh_gpu, args=(device_index,), daemon=True).start()
                extra.update(self.gpu_cache)
        except ImportError:
            pass
        if hasattr(self,"profile"):
            extra["profile"] = {k:round(v,3) if isinstance(v,float) else v for k,v in self.profile.items()}
        pt = {"step": step, "loss": loss_r}
        for k in ("val_loss", "lr", "grad_norm", "tps", "sps", "ram", "vram", "gpu_temp", "gpu_power", "reward", "kl", "policy_loss", "response_length"):
            if k in extra:
                pt[k] = extra[k]
        self.series.append(pt)
        if len(self.series) > 2000:
            self.series = self.series[-2000:]
        emit("progress", step=step, total=total, loss=loss_r, epoch=epoch, phase=phase, **extra)

    def checkpoint_due(self, step=0):
        every_steps = max(0, int(self.c.get("checkpoint_steps", 0) or 0))
        if every_steps > 0 and step > 0 and step % every_steps == 0:
            self.saved = time.time()
            return True
        if time.time() - self.saved < float(self.c.get("checkpoint_seconds", 600)):
            return False
        self.saved = time.time()
        return True

def save_checkpoint(c, model, tok, extra, state=None):
    root = Path(c["out"])
    with tempfile.TemporaryDirectory(prefix=".checkpoint-", dir=root) as directory:
        stage = Path(directory)
        model.save_pretrained(directory)
        tok.save_pretrained(directory)
        if state is not None:
            save_train_state(directory, state)
        names = [p.relative_to(stage) for p in stage.rglob("*") if p.is_file() and p.name != "meta.json"]
        quality.write_json(stage/"meta.json", {"method": c["method"], **extra})
        snapshots.publish(root, stage, [(name, name) for name in names] + [("meta.json","meta.json")])

def save_meta(c, extra):
    quality.write_json(Path(c["out"])/"meta.json", {"method": c["method"], **extra})

import scratch_performance as perf

import architecture as arch


def make_gpt():
    from scratch_model import GPT
    return GPT


def sequence_length(c, *models):
    requested = max(2, int(c.get("ctx", 512)))
    limits = [getattr(model.config, "max_position_embeddings", None) for model in models]
    length = min([requested] + [v for v in limits if isinstance(v, int) and v > 0])
    if length < requested:
        emit("log", msg=f"Model context limit: {length}")
    return length

def optimizer_step(c, parameters, lr):
    import torch
    params = list(parameters)
    hybrid = os.getenv("MIA_DEVICE", "").startswith("hybrid") and dev() == "cuda"
    weights = [torch.nn.Parameter(p.detach().float().cpu().clone()) for p in params] if hybrid else params
    choice = c.get("optimizer", "adamw") if c.get("method") == "scratch" else "adamw"
    opt = {"adamw":torch.optim.AdamW, "adam":torch.optim.Adam, "sgd":torch.optim.SGD}[choice](weights, lr=lr)
    accelerator = None
    if c.get("engine") == "accelerate":
        from accelerate import Accelerator
        accelerator = Accelerator(mixed_precision="no")
        opt = accelerator.prepare_optimizer(opt, device_placement=not hybrid)
    scaler = torch.amp.GradScaler("cuda", init_scale=1024) if c.get("_half") else None
    def update(loss, first=True, last=True):
        if not scaler and not torch.isfinite(loss.detach()).all().item():
            raise ValueError("Non-finite loss. Training stopped before updating weights. Reduce the learning rate.")
        flag = os.path.join(c["out"], ".paused")
        if os.path.isfile(flag) and not stopping(c):
            t0 = time.time()
            while os.path.isfile(flag) and not stopping(c):
                time.sleep(0.25)
            update.paused_total += time.time() - t0
        request = os.path.join(c["out"], ".lr-request")
        if c.get("method") == "scratch" and os.path.isfile(request):
            claimed = request + ".reading"
            try:
                os.replace(request, claimed)
                with open(claimed, encoding="ascii") as stream:
                    rate = float(stream.read(32))
                os.remove(claimed)
                if 1e-7 <= rate <= 0.01:
                    for group in opt.param_groups:
                        group["lr"] = group["initial_lr"] = rate
                    if update.scheduler is not None:
                        update.scheduler.base_lrs = [rate for _ in opt.param_groups]
                    emit("log", msg=f"Base learning rate: {rate:g}")
            except (OSError, ValueError):
                emit("log", msg="Could not process learning rate request")
        if first:
            opt.zero_grad()
            if hybrid:
                for p in params:
                    p.grad = None
        if accelerator:
            accelerator.backward(loss)
        elif scaler:
            scaler.scale(loss).backward()
        else:
            loss.backward()
        if not last:
            return
        if scaler:
            scaler.unscale_(opt)
        norm_val = accelerator.clip_grad_norm_(params, 1.0) if accelerator else torch.nn.utils.clip_grad_norm_(params, 1.0)
        try:
            update.grad_norm = float(norm_val.item() if hasattr(norm_val, "item") else norm_val)
        except Exception:
            update.grad_norm = 0.0
        if not scaler and not math.isfinite(update.grad_norm):
            raise ValueError("Non-finite gradients. Reduce the learning rate or use FP32.")
        if hybrid:
            for cpu, gpu in zip(weights, params):
                cpu.grad = gpu.grad.detach().float().cpu() if gpu.grad is not None else None
        if scaler:
            before = scaler.get_scale()
            scaler.step(opt)
            scaler.update()
            if scaler.get_scale() < before:
                update.skipped = True
                return
            update.skipped = False
        else:
            opt.step()
        if hybrid:
            with torch.no_grad():
                for cpu, gpu in zip(weights, params):
                    gpu.copy_(cpu)
        if getattr(update, "scheduler", None) is not None:
            update.scheduler.step()
    update.scaler = scaler
    update.opt = opt
    update.grad_norm = 0.0
    update.paused_total = 0.0
    update.scheduler = None
    update.lr = lambda: float(opt.param_groups[0]["lr"])
    update.state_dict = lambda: opt.state_dict()
    update.load_state_dict = lambda sd: opt.load_state_dict(sd)
    update.sched_state = lambda: update.scheduler.state_dict() if update.scheduler is not None else None
    update.load_sched = lambda sd: update.scheduler.load_state_dict(sd) if update.scheduler is not None and sd else None
    def bind_scheduler(total_steps):
        update.scheduler = build_scheduler(opt, c, total_steps)
    update.bind_scheduler = bind_scheduler
    return update

def stopping(c):
    return os.path.exists(os.path.join(c["out"], ".stop"))

def expand(model, ck, dims):
    import torch
    if any(a < b for a, b in zip(dims, ck["cfg"])):
        raise ValueError("Growing a model cannot shrink its dimensions")
    prev = arch.checkpoint_config(ck)
    new = model.architecture

    def segments(a, name):
        if ".qkv." in name:
            return [a[k]*a["headDim"] for k in ("heads", "kvHeads", "kvHeads")]
        if ".ff.0." in name and a["activation"] == "swiglu":
            return [a["intermediate"]]*2

    with torch.no_grad():
        target = model.state_dict()
        for name, old in ck["sd"].items():
            dest = target[name]
            before, after = segments(prev, name), segments(new, name)
            chunks = zip(dest.split(after), old.split(before)) if before else [(dest, old)]
            for dst, src in chunks:
                if any(x < y for x, y in zip(dst.shape, src.shape)):
                    raise ValueError(f"Growth would shrink {name}. Increase headDim or kvHeads.")
                if src.ndim == 2:
                    dst[:src.shape[0], src.shape[1]:].zero_()
                dst[tuple(slice(0, n) for n in src.shape)].copy_(src)
        for block in model.blocks[ck["cfg"][0]:]:
            for layer in (block.o, block.ff[2]):
                layer.weight.zero_()
                if layer.bias is not None:
                    layer.bias.zero_()

def record_at(corpus, start, tok=None):
    chunk = perf.decode(tok, corpus[max(0,start-600):start+1800].tolist())
    mark = "### المستخدم:"
    at = chunk.find(mark)
    if at < 0:
        parts = chunk.split("\n\n")
        return (parts[1] if len(parts) > 2 else parts[-1]).strip()
    end = chunk.find(mark, at + len(mark))
    return chunk[at:end if end > 0 else len(chunk)].strip()

def decoded(tok, enc):
    return tok.decode(enc["input_ids"][0][:400], skip_special_tokens=True).strip()

def train_scratch(c):
    import torch
    GPT = make_gpt()
    import numpy as np
    began_at = time.perf_counter()
    mode = c.get("performance", "manual")
    smart = mode != "manual"
    source = c["out"] if c.get("resume") else c.get("growFrom")
    saved = torch.load(os.path.join(source, "model.pt"), map_location="cpu", weights_only=True) if source else None
    if saved:
        snapshots.verify(saved)
    ck = saved if c.get("resume") else None
    tok = perf.codec(saved.get("tokenizer")) if saved else None
    if ck:
        shape = arch.checkpoint_config(ck)
        if ck.get("step",0) < ck.get("total",0):
            c.update(ck.get("training", {}))
            mode = c.get("performance", mode)
            smart = mode != "manual"
    elif saved:
        shape = arch.checkpoint_config(saved)
        for key in ("layers", "hidden", "heads", "ctx"):
            shape[key] = c[key]
        if shape["attention"] == "mha":
            shape["kvHeads"] = shape["heads"]
        for key in ("headDim", "intermediate"):
            if key in c:
                shape[key] = c[key]
            else:
                shape.pop(key, None)
        shape = arch.resolve(shape)
    else:
        shape = arch.resolve(c)
    quality.initialize(c)
    rows = data(c)
    parts = [(name,[i for i in ids if rows.split[i]=="train"]) for name,ids in stages(c)]
    parts = [(name, ids) for name,ids in parts if ids]
    if not parts:
        raise ValueError("لا توجد بيانات تدريب صالحة")
    train_file, eval_file = [os.path.join(c["out"], ".cache", n) for n in ("corpus.bin", "eval.bin")]
    d = dev()
    knobs = ("epochs","batch","lr","seed","validationRatio","testRatio","maskSpecial","accumulation","optimizer","precision","lr_scheduler","warmup_steps","gradient_checkpointing")
    if ck and not ck.get("training"):
        shape["optimizer"] = "adamw"
    settings = {**c, **shape, **{k:c[k] for k in knobs if k in c}}
    settings.update(batch=c.get("batch",8), epochs=c.get("epochs",1), lr=c.get("lr",3e-4))
    actual = arch.resolve(settings)
    accumulation = actual["accumulation"]
    if not saved and c.get("tokenizerPath"):
        from tokenizers import Tokenizer
        tok = Tokenizer.from_file(c["tokenizerPath"])
        if shape["encoding"] != "bpe" or json.loads(tok.to_str())["model"]["type"] != "BPE":
            raise ValueError("Select a BPE tokenizer from Lab")
        shape["vocabSize"] = tok.get_vocab_size()
    if ck and c.get("tokenizerPath") and os.path.isfile(c["tokenizerPath"]):
        from tokenizers import Tokenizer
        if snapshots.signature(Tokenizer.from_file(c["tokenizerPath"]).to_str()) != snapshots.signature(ck.get("tokenizer")):
            raise ValueError("Tokenizer differs from saved model")
    expected = tok.get_vocab_size() if tok else shape["vocabSize"]
    if perf.capacity(settings, d, expected) < 1:
        raise ValueError("Insufficient RAM or VRAM. Reduce context, vocabulary, width or layers.")
    if saved is None and tok is None and shape["encoding"] != "bytes":
        def training_text():
            remaining = 16000000
            for _, indices in parts:
                for i, text in enumerate(texts_of(c, indices)):
                    if stopping(c) or remaining <= 0:
                        return
                    sample = (text + "\n\n")[:remaining]
                    remaining -= len(sample)
                    yield sample
        emit("log", msg="Training tokenizer: " + shape["encoding"])
        tok = perf.train_codec(training_text(), shape["encoding"], shape["vocabSize"])
    vocab = tok.get_vocab_size() if tok else 256
    serialized = tok.to_str() if tok else None
    dtype = (np.uint32 if vocab > 65536 else np.uint16) if tok else np.uint8
    bounds, position, lengths = [], 0, []
    actual["vocabSize"] = vocab
    mask_file = train_file + ".mask"
    with open(train_file,"wb") as f, open(mask_file,"wb") as labels:
        for name, indices in parts:
            began = position
            for i in indices:
                values, use = quality.targets(rows[i],c,tok)
                f.write(np.asarray(values,dtype=dtype))
                labels.write(use)
                lengths.append(len(values))
                position += len(values)
                if len(lengths) % 128 == 0 and stopping(c):
                    return
            bounds.append((name,began,position))
    c["_quality"]["tokens"] = quality.distribution(lengths)
    quality.write_json(Path(c["out"])/"dataset-report.json",c["_quality"])
    quality.manifest(c,snapshots.signature(serialized))
    if stopping(c):
        return
    if position < 2:
        raise ValueError("Not enough tokens for training.")
    ids = np.memmap(train_file,dtype=dtype,mode="r")
    masks = np.memmap(mask_file,dtype=np.uint8,mode="r")
    held = {k:[i for i in rows.raw+rows.sft if rows.split[i]==k] for k in ("validation","test")}
    L, H, nh, ctx = (shape[k] for k in ("layers","hidden","heads","ctx"))
    bs = settings["batch"]
    half = c.get("precision") == "fp16" if "precision" in c else bool(c.get("fp16"))
    continuing = ck and ck.get("step",0)<ck.get("total",0)
    if continuing and ck.get("performance") and ck.get("requested_batch",ck["batch"]) == bs and ck["performance"] == mode:
        mode = ck["performance"]
        smart = mode != "manual"
        bs = ck["batch"]
        half = ck.get("fp16", False)
    elif mode == "auto":
        emit("log", msg="Measuring batch and precision on synthetic inputs")
        best = perf.benchmark(settings,d,GPT,vocab)["best"]
        bs, half = best["batch"],best["fp16"]
        emit("log", msg=f"Benchmark: {best}")
    elif smart:
        bs = min(bs, max(1, perf.capacity(settings,d,vocab)))
    if bs > perf.capacity(settings,d,vocab):
        bs = max(1,perf.capacity(settings,d,vocab))
    if bs > perf.capacity(settings,d,vocab):
        raise ValueError("Not enough memory for this batch. Reduce batch size or context.")
    c["_half"] = half and d == "cuda" and c.get("engine") != "accelerate" and not os.getenv("MIA_DEVICE","").startswith("hybrid")
    bf16 = c.get("precision") == "bf16" and (mode != "auto" or continuing)
    if bf16:
        c["_half"] = False
        if d not in ("cpu","cuda") or (d == "cuda" and not torch.cuda.is_bf16_supported()):
            raise ValueError("BF16 unsupported on this device. Use FP32.")
    if c.get("precision") == "fp16" and mode != "auto" and not c["_half"]:
        raise ValueError("FP16 requires CUDA and the native torch engine. Use FP32.")
    precision = "bf16" if bf16 else "fp16" if c["_half"] else "fp32"
    def autocast():
        return torch.autocast(d, dtype=torch.bfloat16) if bf16 else perf.precision(c["_half"])
    emit("log", msg=f"Mode {mode}, batch {bs}, accumulation {accumulation}, vocabulary {vocab}, {precision}")
    if len(ids) < ctx * 2 + 2:
        repeat_data = (ctx * 2 + 2) // len(ids) + 1
        ids = np.tile(np.asarray(ids), repeat_data)
        masks = np.tile(np.asarray(masks), repeat_data)
        bounds = [(bounds[0][0], 0, len(ids))]
    tr = ids
    m = GPT(L, H, nh, ctx, vocab, actual).to(d)
    if ck:
        m.load_state_dict(ck.pop("sd"))
    elif c.get("growFrom"):
        expand(m, saved, [L, H, nh, ctx])
    del saved
    update = optimizer_step(c, m.parameters(), float(c.get("lr", 3e-4)))
    prior_state = snapshots.state_for(ck, c["out"])
    if prior_state and prior_state.get("opt_sd") and ck.get("training",{}).get("optimizer","adamw") == actual["optimizer"]:
        update.load_state_dict(prior_state["opt_sd"])
    if prior_state:
        prior_state.pop("opt_sd",None)
        ck.pop("opt_sd",None)
    if ck and update.scaler and ck.get("scaler"):
        update.scaler.load_state_dict(ck["scaler"])
    epochs = max(1,int(c["epochs"]))
    plan = []
    dynamic = mode in ("auto", "balanced", "fast") and not (continuing and not ck.get("performance"))
    for name, began, ended in bounds:
        early = epochs // 2 if dynamic and ctx >= 256 else 0
        for length, offset, repeat in [(ctx//2,0,early),(ctx,early,epochs-early)]:
            if not repeat:
                continue
            limit = max(1,(len(tr)-1)//length)
            first_window = min(limit-1,began//length)
            count = max(1,min(limit,ended//length)-first_window)
            valid_windows = array("q",(k for k in range(first_window, first_window+count)
                                        if masks[k*length+1:(k+1)*length+1].any()))
            count = len(valid_windows)
            if not count:
                continue
            stride = max(1,int(count*0.6180339887))
            while math.gcd(stride,count)!=1:
                stride += 1
            steps = max(30,math.ceil(count/(bs*accumulation)))
            if mode == "fast":
                steps = min(steps,100)
            plan.append((name,valid_windows,count,stride,steps,length,offset,repeat))
    if not plan:
        raise ValueError("No trainable targets. Increase context or check assistant messages.")
    total = sum(row[4]*row[7] for row in plan)
    per = max(1,total//epochs)
    max_ckpts = max(1, int(c.get("max_checkpoints", 3) or 3))

    def schedule(number, micro=0):
        cycle, rest = divmod(number-1,total)
        for name,first_window,count,stride,steps,length,offset,repeat in plan:
            if rest < steps*repeat:
                epoch, q = divmod(rest,steps)
                index = (q*accumulation+micro)*bs
                if mode=="fast":
                    index += (cycle*epochs+offset+epoch)*steps*bs*accumulation
                starts = [first_window[(index+i)%count*stride%count]*length for i in range(bs)]
                return name,offset+epoch+1+cycle*epochs,starts,length
            rest -= steps*repeat

    def batch(src, starts=None, length=ctx):
        if starts is None:
            starts = torch.randint(0,len(src)-length,(bs,)).tolist()
        array = np.stack([src[i:i+length+1] for i in starts]).astype(np.int64)
        windows = torch.from_numpy(array).to(d)
        use = torch.from_numpy(np.stack([masks[i+1:i+length+1] for i in starts])).to(d)
        return windows[:,:-1],windows[:,1:].masked_fill(use==0,-100)

    step = first = ck.get("step", 0) if ck and ck.get("total") == total and ck.get("step", 0) < total else 0
    if prior_state and c.get("resume"):
        step = first = int(prior_state.get("step", step) or step)
        if step >= total and not c.get("continuous"):
            step = first = 0
        if prior_state.get("total") not in (None, total) and not c.get("continuous"):
            step = first = 0
    update.bind_scheduler(total if not c.get("continuous") else max(total, step + per))
    if prior_state and prior_state.get("sched_sd") and c.get("resume") and step:
        update.load_sched(prior_state["sched_sd"])
        for group, rate in zip(update.opt.param_groups, update.scheduler.get_last_lr()):
            group["lr"] = rate
    if prior_state and prior_state.get("rng") and c.get("resume") and step:
        restore_rng(prior_state["rng"])
    meter_prior = dict(ck or {})
    if prior_state:
        meter_prior.update({k: prior_state[k] for k in ("best_loss", "best_val_loss", "best_step", "step") if k in prior_state})
    meter = Meter(c, model=m, updater=update, ctx=ctx, data_bytes=int(ids.nbytes), batch_size=bs, prior=meter_prior or ck)
    if prior_state and c.get("resume"):
        meter.bad_evals = int(prior_state.get("bad_evals", 0) or 0)

    profile = dict(prepare_s=round(time.perf_counter()-began_at,2), batch_s=0., compute_s=0., validation_s=0., save_s=0.,
                   precision=precision.upper(), vocab=vocab, encoding=shape["encoding"].upper(), mode=mode)
    meter.profile = profile
    last_saved = -1

    def checkpoint(snapshot=False, is_best=False):
        nonlocal last_saved
        started = time.perf_counter()
        f = os.path.join(c["out"], "model.pt")
        epoch_now = 0
        data_pos = 0
        if step:
            try:
                _, epoch_now, starts, _ = schedule(step)
                data_pos = int(starts[0]) if starts else 0
            except Exception:
                epoch_now = 0
        payload = {
            "cfg": [L, H, nh, ctx], "architecture": m.architecture, "formatVersion": 2,
            "training": {**{k:actual[k] for k in knobs}, "precision":precision,"performance":mode},
            "tokenizerHash": snapshots.signature(serialized), "tokenizer": serialized, "performance": mode, "requested_batch": settings["batch"], "batch": bs, "fp16": c["_half"],
            "scaler": update.scaler.state_dict() if update.scaler else None,
            "sd": m.state_dict(),
            "opt_sd": update.state_dict(),
            "sched_sd": update.sched_state(),
            "lr": update.lr(),
            "step": step,
            "epoch": epoch_now,
            "data_pos": data_pos,
            "total": total,
            "best_loss": meter.best_loss,
            "best_val_loss": meter.best_val_loss,
            "best_step": meter.best_step,
            "bad_evals": meter.bad_evals,
        }
        payload["train_state"] = pack_state(
            kind="scratch", history=meter.series[-2000:], scaler=payload["scaler"],
            step=step,
            epoch=epoch_now,
            data_pos=data_pos,
            total=total,
            opt_sd=update.state_dict(),
            sched_sd=update.sched_state(),
            lr=update.lr(),
            best_loss=meter.best_loss,
            best_val_loss=meter.best_val_loss,
            best_step=meter.best_step,
            bad_evals=meter.bad_evals,
        )
        snapshots.save_native(f, payload, {"method":c["method"], "kind":"scratch", "step":step,
                                           "best_val_loss":meter.best_val_loss})
        name_saved = "model.pt"
        if snapshot:
            ck_dir = os.path.join(c["out"], "checkpoints")
            os.makedirs(ck_dir, exist_ok=True)
            name_saved = f"step-{step:06d}.pt"
            snapshots.copy_snapshot(f, os.path.join(ck_dir, name_saved))
            _prune_checkpoints(c["out"], max_ckpts)
        if is_best:
            snapshots.copy_snapshot(f, os.path.join(c["out"], "best_model.pt"))
        meter.mark_checkpoint(name_saved, step)
        profile["save_s"] += time.perf_counter()-started
        last_saved = step
        meter.saved = time.time()

    def validate(split="validation"):
        if stopping(c) or not held[split]:
            return None
        started = time.perf_counter()
        m.eval()
        total_loss = count = 0
        with torch.no_grad(), autocast():
            for i in held[split][:32]:
                seq, use = quality.targets(rows[i],c,tok)
                for start in range(0,len(seq)-1,ctx):
                    if stopping(c):
                        m.train()
                        return None
                    values=torch.tensor(seq[start:start+ctx+1],device=d)
                    target=values[1:].masked_fill(torch.tensor(use[start+1:start+ctx+1],device=d)==0,-100)
                    n=int((target!=-100).sum())
                    if n:
                        total_loss+=m(values[None,:-1],target[None,:])[1].item()*n
                        count+=n
        m.train()
        profile["validation_s"] += time.perf_counter()-started
        return total_loss/count if count else None

    while step < total or c.get("continuous"):
        step += 1
        name, epoch, starts, length = schedule(step)
        if step%10==1:
            import psutil
            ram=psutil.virtual_memory()
            if ram.available < max(1024**3,ram.total*.07):
                emit("log",msg="Low system memory. Saving and stopping.")
                step -= 1
                if last_saved != step:
                    checkpoint()
                raise RuntimeError("Low system memory. Training stopped safely.")
        meter.ctx = length
        started = time.perf_counter()
        paused = update.paused_total
        scalar = 0.
        for micro in range(accumulation):
            if micro:
                starts = schedule(step, micro)[2]
            x, y = batch(tr, starts, length)
            profile["batch_s"] += time.perf_counter()-started
            started = time.perf_counter()
            with autocast():
                _, loss = m(x, y)
                loss = loss / accumulation
            update(loss, first=micro == 0, last=micro+1 == accumulation)
            scalar += loss.item()
            profile["compute_s"] += max(0,time.perf_counter()-started-(update.paused_total-paused))
            paused = update.paused_total
            started = time.perf_counter()
        if getattr(update, "skipped", False):
            step -= 1
            if update.scaler.get_scale() < 1:
                raise ValueError("FP16 overflow. Retry with FP32.")
            continue
        meter.report(step,total,scalar,epoch,"pretrain" if name=="pretrain" else "scratch",x.numel()*accumulation,validate,
                     done=step-first,sample=lambda start=starts[0]:record_at(tr,start,tok),samples=bs*accumulation)
        manual = save_requested(c)
        best = meter.new_best and meter.best_val_loss is not None
        if smart and not c.get("checkpoint_steps"):
            mean = profile["compute_s"]/max(1,step-first)
            c["checkpoint_seconds"] = max(90,min(600,mean*max(30,total//10)))
        due = meter.checkpoint_due(step) or (c.get("continuous") and step%per==0)
        if manual or best or due:
            checkpoint(snapshot=manual or due,is_best=best)
            if manual:
                emit("log",msg=f"Saved manual checkpoint at step {step}")
        if meter.early_stopped:
            emit("log", msg=f"Early stopping triggered at step {step} (patience={meter.patience})")
            break
        if stopping(c):
            break
    el = validate()
    if el is not None:
        emit("eval", loss=round(el,4),ppl=round(math.exp(min(el,20)),2))
    if not stopping(c):
        quality.write_json(Path(c["out"])/"evaluation.json",dict(validation=el,test=validate("test")))
    if last_saved != step:
        checkpoint(snapshot=False, is_best=False)

def inference_options(device):
    if device != "cuda":
        return {}
    import torch
    options = {"torch_dtype": torch.float16}
    if os.getenv("MIA_DEVICE", "").startswith("hybrid"):
        gpu = torch.cuda.current_device()
        options.update(device_map="auto", max_memory={gpu: int(torch.cuda.mem_get_info()[0] * 0.65), "cpu": int(__import__("psutil").virtual_memory().available * 0.7)})
    return options

def hf_load(base, q4=False, local=False, inference=False):
    import torch
    from transformers import AutoTokenizer, AutoModelForCausalLM
    d = dev()
    tok = AutoTokenizer.from_pretrained(base, local_files_only=local, trust_remote_code=False); tok.padding_side = "right"
    if tok.pad_token is None:
        tok.pad_token = tok.eos_token
    kw = {}
    if q4 and d == "cuda":
        from transformers import BitsAndBytesConfig
        kw = {"quantization_config": BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4",
                                                        bnb_4bit_compute_dtype=torch.bfloat16), "device_map": "auto"}
    else:
        if q4:
            emit("log", msg="QLoRA يحتاج GPU من NVIDIA؛ سيُستخدم LoRA العادي")
        if d == "cuda":
            kw["torch_dtype"] = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float32
    if local or inference:
        kw.update(inference_options(d))
    m = AutoModelForCausalLM.from_pretrained(base, local_files_only=local, trust_remote_code=False, **kw)
    if "device_map" not in kw:
        m.to(d)
    return tok, m, d

def batches(tok, texts, bs, maxlen, d, shuffle=True, seed=None, start_batch=0):
    idx = array("q", range(len(texts)))
    if shuffle:
        rng = random.Random(seed) if seed is not None else random
        rng.shuffle(idx)
    start = max(0, int(start_batch or 0)) * max(1, int(bs))
    for i in range(start, len(idx), bs):
        batch = [texts[j] for j in idx[i:i+bs]]
        if isinstance(batch[0], tuple):
            yield quality.collate(batch,tok.pad_token_id or 0,d)
            continue
        enc = tok(batch, return_tensors="pt", padding=True, truncation=True, max_length=maxlen)
        lab = enc["input_ids"].clone(); lab[enc["attention_mask"] == 0] = -100
        yield {k: v.to(d) for k, v in enc.items()}, lab.to(d)

def evaluate(model, tok, ev, d, c):
    l = mean_loss(model, tok, ev, d, c, 200)
    if "_test_examples" in c:
        quality.write_json(Path(c["out"])/"evaluation.json",dict(validation=l,test=mean_loss(model,tok,c["_test_examples"],d,c,200)))
    if l is not None:
        emit("eval", loss=round(l, 4), ppl=round(math.exp(min(l, 20)), 2))

def mean_loss(model, tok, ev, d, c, limit):
    import torch
    if not len(ev):
        return None
    model.eval(); ls = []
    with torch.no_grad():
        for enc, lab in batches(tok, View(ev, range(min(limit, len(ev)))), 1, sequence_length(c, model), d, False):
            if stopping(c):
                return None
            ls.append(model(**enc, labels=lab).loss.item())
    return sum(ls) / len(ls)

def _resume_blob(c):
    if not c.get("resume"):
        return None
    state = load_train_state(c["out"])
    if not state and os.path.isfile(os.path.join(c["out"],"train_state.pt")):
        raise ValueError("تعذّرت قراءة حالة التدريب السابقة. تحقّق من ملفات نقطة الحفظ قبل الاستئناف.")
    if state and state.get("total") and state.get("step",0) >= state["total"]:
        return None
    return state


def _save_hf(c, model, tok, update, meter, step, epoch, batch_index, total, data_seed, kind):
    if getattr(meter, "_saved_step", None) == step:
        return
    state = pack_state(
        kind=kind,
        step=step,
        epoch=epoch,
        batch_index=batch_index,
        total=total,
        data_seed=data_seed,
        opt_sd=update.state_dict(),
        sched_sd=update.sched_state() if hasattr(update, "sched_state") else None,
        lr=update.lr(),
        best_loss=meter.best_loss,
        best_val_loss=meter.best_val_loss,
        best_step=meter.best_step,
        bad_evals=meter.bad_evals,
        tokens=meter.tokens,
        samples=meter.samples,
        phase=c.get("_phase",kind) if kind == "hf" else kind,
    )
    base = c["student"] if kind == "distill" else c.get("base")
    save_checkpoint(c, model, tok, {"kind":"hf", "base":base, "step":step}, state)
    meter._saved_step = step


def partition_examples(c,tok,texts,length):
    rows=texts.source
    def build(name):
        return quality.examples(rows,(i for i in texts.indices if rows.split[i]==name),c,tok,length)
    tr = build("train")
    train_distribution = c["_quality"].get("tokens", {})
    ev, test = build("validation"), build("test")
    c["_quality"]["tokens"] = train_distribution
    if not tr:
        raise ValueError("No trainable records in training split")
    c["_test_examples"]=test
    quality.write_json(Path(c["out"])/"dataset-report.json",c["_quality"])
    quality.manifest(c,quality.digest(json.dumps(tok.get_vocab(),sort_keys=True)))
    return tr,ev


def sft_loop(model, tok, texts, c, d, phase="sft"):
    ps = [p for p in model.parameters() if p.requires_grad]
    update = optimizer_step(c, ps, float(c["lr"]))
    length = sequence_length(c, model)
    tr, ev = partition_examples(c,tok,texts,length)
    bs, epochs = int(c.get("batch", 4)), int(c["epochs"])
    per = math.ceil(max(1, len(tr)) / bs); total = per * epochs; step = 0
    c["_phase"] = phase
    prior = _resume_blob(c)
    if prior and prior.get("phase") not in (None, "hf", phase):
        prior = None
    data_seed = int((prior or {}).get("data_seed") or c.get("data_seed") or 17)
    start_epoch = 0
    start_batch = 0
    if prior and prior.get("kind") in (None, "hf", "sft", "lora", "qlora", "full") and prior.get("phase") != "dpo":
        step = int(prior.get("step", 0) or 0)
        start_epoch = int(prior.get("epoch", 0) or 0)
        start_batch = int(prior.get("batch_index", 0) or 0)
        if prior.get("opt_sd"):
            update.load_state_dict(prior["opt_sd"])
        if prior.get("rng"):
            restore_rng(prior["rng"])
    update.bind_scheduler(total)
    if prior and prior.get("sched_sd"):
        update.load_sched(prior["sched_sd"])
        for group, rate in zip(update.opt.param_groups, update.scheduler.get_last_lr()):
            group["lr"] = rate
    model.train()
    meter = Meter(c, model=model, updater=update, ctx=length, batch_size=bs, prior=prior)
    if prior:
        meter.bad_evals = int(prior.get("bad_evals", 0) or 0)
        meter.tokens = int(prior.get("tokens", 0) or 0)
        meter.samples = int(prior.get("samples", 0) or 0)
    def validate():
        value = mean_loss(model, tok, ev, d, c, 16)
        model.train()
        return value
    if step >= total and not c.get("continuous"):
        return ev
    for e in range(start_epoch, epochs):
        batch_index = start_batch if e == start_epoch else 0
        for enc, lab in batches(tok, tr, bs, length, d, True, data_seed + e, batch_index):
            loss = model(**enc, labels=lab).loss
            update(loss); step += 1
            batch_index += 1
            meter.report(step, total, loss.item(), e + 1, phase, int(enc["attention_mask"].sum()), validate, stopping(c), sample=lambda enc=enc: decoded(tok, enc), samples=bs)
            if save_requested(c) or meter.checkpoint_due(step) or meter.new_best:
                _save_hf(c, model, tok, update, meter, step, e, batch_index, total, data_seed, "hf")
                meter.mark_checkpoint("checkpoint", step)
                if meter.new_best:
                    best_dir = os.path.join(c["out"], "best_model")
                    os.makedirs(best_dir, exist_ok=True)
                    model.save_pretrained(best_dir)
                    tok.save_pretrained(best_dir)
            if meter.early_stopped:
                emit("log", msg=f"Early stopping triggered at step {step} (patience={meter.patience})")
                _save_hf(c, model, tok, update, meter, step, e, batch_index, total, data_seed, "hf")
                return ev
            if stopping(c):
                _save_hf(c, model, tok, update, meter, step, e, batch_index, total, data_seed, "hf")
                return ev
        start_batch = 0
    _save_hf(c, model, tok, update, meter, step, max(0, epochs - 1), 0, total, data_seed, "hf")
    return ev

def logp(model, tok, prompts, resps, d, length):
    import torch
    enc = tok([p + r for p, r in zip(prompts, resps)], return_tensors="pt", padding=True, truncation=True, max_length=length).to(d)
    lo = model(**enc).logits[:, :-1].float()
    lp = torch.log_softmax(lo, -1).gather(-1, enc["input_ids"][:, 1:].unsqueeze(-1)).squeeze(-1)
    mask = enc["attention_mask"][:, 1:].clone()
    for i, p in enumerate(prompts):
        mask[i, :max(0, len(tok(p)["input_ids"]) - 1)] = 0
    return (lp * mask).sum(-1)

def dpo_loop(model, tok, pref, c, d):
    import torch, torch.nn.functional as F
    ps = [p for p in model.parameters() if p.requires_grad]
    update = optimizer_step(c, ps, float(c.get("lr", 5e-5)))
    length = sequence_length(c, model)
    beta, bs, s = float(c.get("beta", 0.1)), int(c.get("batch", 2)), c.get("system", "")
    epochs = max(1, int(c.get("epochs", 1))); total = math.ceil(max(1, len(pref)) / bs) * epochs; step = 0
    prior = _resume_blob(c)
    if prior and prior.get("kind") != "dpo" and prior.get("phase") != "dpo":
        prior = None
    data_seed = int((prior or {}).get("data_seed") or c.get("data_seed") or 23)
    start_epoch = 0
    start_batch = 0
    if prior and (prior.get("kind") == "dpo" or prior.get("phase") == "dpo"):
        step = int(prior.get("step", 0) or 0)
        start_epoch = int(prior.get("epoch", 0) or 0)
        start_batch = int(prior.get("batch_index", 0) or 0)
        if prior.get("opt_sd"):
            update.load_state_dict(prior["opt_sd"])
        if prior.get("rng"):
            restore_rng(prior["rng"])
    update.bind_scheduler(total)
    if prior and prior.get("sched_sd"):
        update.load_sched(prior["sched_sd"])
        for group, rate in zip(update.opt.param_groups, update.scheduler.get_last_lr()):
            group["lr"] = rate
    model.train()
    meter = Meter(c, model=model, updater=update, ctx=length, batch_size=bs, prior=prior)
    if prior:
        meter.bad_evals = int(prior.get("bad_evals", 0) or 0)
    rows = data(c)
    def score(split):
        subset = [i for i in rows.pref if rows.split[i]==split]
        if not subset:
            return None
        was = model.training
        model.eval()
        metrics=[]
        with torch.no_grad():
            for idx in subset:
                if stopping(c):
                    model.train(was)
                    return None
                row=rows[idx]
                def pair(row=row):
                    return [logp(model,tok,[pfx(s,row["prompt"])],[row[k]],d,length).item() for k in ("chosen","rejected")]
                pc,pr=pair()
                with model.disable_adapter():
                    rc,rr=pair()
                margin=beta*((pc-rc)-(pr-rr))
                metrics.append([float(pc>pr),margin,pc,pr,F.softplus(torch.tensor(-margin)).item(),float(margin>0)])
        model.train(was)
        return dict(zip(("preferenceAccuracy","rewardMargin","chosenLogP","rejectedLogP","loss","rewardAccuracy"),
                        [sum(v)/len(v) for v in zip(*metrics)]))
    report=dict(before=score("validation"))
    if stopping(c):
        return
    quality.manifest(c,quality.digest(json.dumps(tok.get_vocab(),sort_keys=True)))
    for e in range(start_epoch, epochs):
        order = array("q", range(len(pref)))
        rng = random.Random(data_seed + e)
        rng.shuffle(order)
        batch_index = start_batch if e == start_epoch else 0
        start_i = batch_index * bs
        for i in range(start_i, len(order), bs):
            b = [pref[j] for j in order[i:i + bs]]; P = [pfx(s, r["prompt"]) for r in b]
            C, R = [r["chosen"] for r in b], [r["rejected"] for r in b]
            pc, pr = logp(model, tok, P, C, d, length), logp(model, tok, P, R, d, length)
            with torch.no_grad(), model.disable_adapter():
                rc, rr = logp(model, tok, P, C, d, length), logp(model, tok, P, R, d, length)
            loss = -F.logsigmoid(beta * ((pc - rc) - (pr - rr))).mean()
            update(loss); step += 1
            batch_index += 1
            meter.report(step, total, loss.item(), e + 1, "dpo", sum(len(tok(p)["input_ids"]) for p in P), force=stopping(c), sample=lambda prompt=P[0],chosen=C[0]:prompt+chosen)
            if save_requested(c) or meter.checkpoint_due(step) or meter.new_best:
                _save_hf(c, model, tok, update, meter, step, e, batch_index, total, data_seed, "dpo")
                meter.mark_checkpoint("checkpoint", step)
            if meter.early_stopped:
                emit("log", msg=f"Early stopping triggered at step {step} (patience={meter.patience})")
                return
            if stopping(c):
                _save_hf(c, model, tok, update, meter, step, e, batch_index, total, data_seed, "dpo")
                return
        start_batch = 0
    _save_hf(c, model, tok, update, meter, step, max(0, epochs - 1), 0, total, data_seed, "dpo")
    report.update(after=score("validation"),test=score("test"))
    quality.write_json(Path(c["out"])/"dpo-evaluation.json",report)
    if report["after"]:
        emit("log", msg="DPO validation "+json.dumps(report["after"]))

def train_hf(c):
    m_ = c["method"]
    src = c["out"] if (c.get("resume") and m_ == "full" and os.path.exists(os.path.join(c["out"], "config.json"))) else c["base"]
    tok, model, d = hf_load(src, m_ == "qlora")
    if m_ in ("lora", "qlora", "dpo"):
        from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training
        if getattr(model, "is_loaded_in_4bit", False):
            model = prepare_model_for_kbit_training(model)
        if c.get("resume") and os.path.exists(os.path.join(c["out"], "adapter_config.json")):
            from peft import PeftModel
            model = PeftModel.from_pretrained(model, c["out"], is_trainable=True)
        else:
            model = get_peft_model(model, LoraConfig(r=int(c["rank"]), lora_alpha=int(c["alpha"]), lora_dropout=0.05,
                                                     target_modules="all-linear", task_type="CAUSAL_LM"))
    if c.get("gradient_checkpointing") and hasattr(model, "gradient_checkpointing_enable"):
        model.gradient_checkpointing_enable()
        if hasattr(model, "enable_input_require_grads"):
            model.enable_input_require_grads()
    ev = []
    prior = _resume_blob(c)
    resume_phase = (prior or {}).get("phase") or (prior or {}).get("kind")
    del prior
    resume_dpo = resume_phase == "dpo"
    if m_ != "dpo" and not resume_dpo:
        parts = stages(c)
        if not parts and (m_ == "full" or not len(data(c).pref)):
            raise ValueError("لا توجد بيانات تدريب صالحة")
        if resume_phase == "sft" and any(name == "sft" for name,_ in parts):
            parts = [(name,ids) for name,ids in parts if name == "sft"]
        for name, indices in parts:
            emit("log", msg=f"Stage {name}: {len(indices)} records")
            ev = sft_loop(model, tok, texts_of(c, indices), c, d, name)
            if stopping(c):
                break
    pref = View(data(c), [i for i in data(c).pref if data(c).split[i]=="train"])
    if pref and not stopping(c) and m_ in ("lora", "qlora", "dpo"):
        dpo_loop(model, tok, pref, c, d)
    elif not pref and m_ == "dpo":
        raise ValueError("لا توجد أزواج تفضيل (prompt / chosen / rejected)")
    if not stopping(c) and m_ != "dpo":
        evaluate(model, tok, ev, d, c)

def train_distill(c):
    import torch, torch.nn.functional as F
    tok, st, d = hf_load(c["out"] if c.get("resume") else c["student"])
    teacher_tok, te, _ = hf_load(c["teacher"]); te.eval()
    assert_tokenizers_compatible(teacher_tok, tok)
    rows = data(c)
    if not len(rows.raw) + len(rows.sft):
        raise ValueError("لا توجد بيانات تدريب صالحة")
    texts = texts_of(c, rows.raw + rows.sft)
    tr, ev = partition_examples(c,tok,texts,sequence_length(c,st,te))
    ps = [p for p in st.parameters() if p.requires_grad]
    update = optimizer_step(c, ps, float(c["lr"]))
    bs, epochs, T, a = int(c.get("batch", 2)), int(c["epochs"]), float(c["temp"]), float(c["kl"])
    total = math.ceil(max(1, len(tr)) / bs) * epochs; step = 0
    length = sequence_length(c, st, te)
    prior = _resume_blob(c)
    data_seed = int((prior or {}).get("data_seed") or c.get("data_seed") or 29)
    start_epoch = 0
    start_batch = 0
    if prior:
        step = int(prior.get("step", 0) or 0)
        start_epoch = int(prior.get("epoch", 0) or 0)
        start_batch = int(prior.get("batch_index", 0) or 0)
        if prior.get("opt_sd"):
            update.load_state_dict(prior["opt_sd"])
        if prior.get("rng"):
            restore_rng(prior["rng"])
    update.bind_scheduler(total)
    if prior and prior.get("sched_sd"):
        update.load_sched(prior["sched_sd"])
        for group, rate in zip(update.opt.param_groups, update.scheduler.get_last_lr()):
            group["lr"] = rate
    st.train()
    meter = Meter(c, model=st, updater=update, ctx=length, batch_size=bs, prior=prior)
    if prior:
        meter.bad_evals = int(prior.get("bad_evals", 0) or 0)
    def validate():
        value = mean_loss(st, tok, ev, d, c, 16)
        st.train()
        return value
    e, batch_index = start_epoch, start_batch
    for e in range(start_epoch, epochs):
        batch_index = start_batch if e == start_epoch else 0
        for enc, lab in batches(tok, tr, bs, length, d, True, data_seed + e, batch_index):
            with torch.no_grad():
                tl = te(**enc).logits
            out = st(**enc, labels=lab); sl = out.logits
            if tl.size(-1) != sl.size(-1):
                raise ValueError("المعلّم والطالب لا يشتركان في نفس المُرمِّز")
            mk = (lab[:,1:]!=-100).unsqueeze(-1)
            sl, tl = sl[:,:-1], tl[:,:-1]
            kl = (F.kl_div(F.log_softmax(sl.float() / T, -1), F.softmax(tl.float() / T, -1), reduction="none") * mk).sum() / mk.sum() * T * T
            loss = a * kl + (1 - a) * out.loss
            update(loss); step += 1
            batch_index += 1
            meter.report(step, total, loss.item(), e + 1, "distill", int(enc["attention_mask"].sum()), validate, stopping(c), sample=lambda enc=enc: decoded(tok, enc))
            if save_requested(c) or meter.checkpoint_due(step) or meter.new_best:
                _save_hf(c, st, tok, update, meter, step, e, batch_index, total, data_seed, "distill")
                meter.mark_checkpoint("checkpoint", step)
                if meter.new_best:
                    best_dir = os.path.join(c["out"], "best_model")
                    os.makedirs(best_dir, exist_ok=True)
                    st.save_pretrained(best_dir)
                    tok.save_pretrained(best_dir)
            if meter.early_stopped:
                emit("log", msg=f"Early stopping triggered at step {step} (patience={meter.patience})")
                break
            if stopping(c):
                break
        if stopping(c) or meter.early_stopped:
            break
        start_batch = 0
    _save_hf(c, st, tok, update, meter, step, e, batch_index, total, data_seed, "distill")
    if not stopping(c):
        evaluate(st, tok, ev, d, c)

def train(c):
    try:
        os.makedirs(c["out"], exist_ok=True)
        m = c["method"]
        quality.initialize(c)
        c["_run"] = "manifest-"+str(time.time_ns())+".json"
        quality.manifest(c)
        import torch
        torch.set_num_threads(max(1,min(8,(os.cpu_count() or 2)//2)))
        if dev()=="cuda":
            torch.cuda.set_per_process_memory_fraction(.82)
        if c.get("engine", "torch") not in ("torch", "accelerate"):
            raise ValueError("Unsupported training library")
        emit("log", msg="Training library: " + c.get("engine", "torch"))
        if m == "scratch": train_scratch(c)
        elif m in ("lora", "qlora", "full", "dpo"):
            while True:
                train_hf(c)
                if not c.get("continuous") or stopping(c): break
                c["resume"] = True
                for stream in getattr(c.pop("_rows", None), "files", []):
                    stream.close()
        elif m == "distill":
            while True:
                train_distill(c)
                if not c.get("continuous") or stopping(c): break
                c["resume"] = True
        elif m == "none": save_meta(c, {"kind": "hf", "base": c["base"]})
        elif m in ("image", "audio"):
            from media_training import train as train_media
            train_media(c, dev(), optimizer_step, emit)
        elif m == "detect":
            from detect_training import train as train_detect
            train_detect(c, dev(), emit)
        elif m in ("rl", "grpo", "ppo"):
            from rl_training import train as train_rl
            train_rl(c)
        else: raise ValueError("طريقة تدريب غير معروفة")
        emit("done")
    except quality.PreparationStopped:
        emit("log", msg="Training stopped during data preparation.")
        emit("done")
    except Exception as e:
        msg = str(e) or e.__class__.__name__
        low = msg.lower()
        if isinstance(e, MemoryError) or "out of memory" in low or e.__class__.__name__ == "OutOfMemoryError":
            try:
                import torch
                if torch.cuda.is_available():
                    torch.cuda.empty_cache()
            except Exception:
                pass
            msg = "نفدت الذاكرة أثناء التدريب (OOM). قلّل حجم الدفعة أو طول السياق أو أبعاد النموذج وحاول مجدداً. (" + msg + ")"
        elif isinstance(e, ImportError):
            msg += " — ثبّت المتطلبات من الإعدادات > التدريب"
        emit("error", msg=msg); emit("log", msg=traceback.format_exc()[-800:])
        sys.exit(1)
    finally:
        for stream in getattr(c.pop("_rows", None), "files", []):
            stream.close()
        tests = c.pop("_test_examples", None)
        if isinstance(tests, quality.Examples):
            tests.close()
        if c.get("out"):
            shutil.rmtree(os.path.join(c["out"], ".cache"), ignore_errors=True)

def retrieve(paths, query, k=3, size=600):
    import heapq
    from collections import Counter
    if not 1 <= size <= 1_000_000 or not 1 <= k <= 1000:
        raise ValueError("Invalid retrieval settings")
    def chunks():
        for path in paths:
            with open(path, encoding="utf-8", errors="ignore") as source:
                for chunk in iter(lambda: source.read(size), ""):
                    yield chunk
    def words(text):
        return re.findall(r"\w+", text.lower())
    terms = set(words(query))
    if not terms:
        return []
    df, count = Counter(), 0
    for chunk in chunks():
        count += 1
        df.update(terms.intersection(words(chunk)))
    weights = {term: math.log(1 + count / freq) for term, freq in df.items()}
    if not weights:
        return []
    def ranked():
        for index, chunk in enumerate(chunks()):
            score = sum(weights.get(word, 0) for word in words(chunk))
            if score > 0:
                yield score, -index, chunk
    return [chunk for _, _, chunk in heapq.nlargest(k, ranked())]

def load_model(dr, raw=False):
    import torch
    if raw:
        if not os.path.isfile(os.path.join(dr, "config.json")):
            raise ValueError("Select a complete Transformers model folder with config.json")
        with open(os.path.join(dr, "config.json"), encoding="utf8") as f:
            vision = json.load(f).get("vision_config")
        if vision is not None:
            from transformers import AutoModelForImageTextToText, AutoProcessor
            device = dev()
            processor = AutoProcessor.from_pretrained(dr, trust_remote_code=False, local_files_only=True)
            options = inference_options(device)
            model = AutoModelForImageTextToText.from_pretrained(dr, local_files_only=True, trust_remote_code=False, **options)
            if "device_map" not in options:
                model.to(device)
            return {"kind": "vision", "m": model.eval(), "processor": processor, "d": device}
        tok, model, device = hf_load(dr, local=True)
        model.eval()
        return {"kind": "chat", "tok": tok, "m": model, "d": device}
    with open(os.path.join(dr, "meta.json"), encoding="utf-8") as stream:
        meta = json.load(stream)
    d = dev()
    if meta["kind"] == "scratch":
        ck = torch.load(os.path.join(dr, "model.pt"), map_location="cpu", weights_only=True)
        snapshots.verify(ck)
        m = make_gpt()(*ck["cfg"], ck["sd"]["emb.weight"].shape[0], ck.get("architecture")).to(d); m.load_state_dict(ck["sd"]); m.eval()
        return {"kind": "scratch", "m": m, "d": d, "codec":perf.codec(ck.get("tokenizer"))}
    if meta.get("method") in ("lora", "qlora", "dpo", "none") or (meta.get("method") == "rl" and meta.get("kind") == "hf"):
        adapter = os.path.isfile(os.path.join(dr, "adapter_config.json"))
        tok, m, d = hf_load(dr if meta.get("method") == "rl" and not adapter else meta["base"], inference=True)
        if meta["method"] != "none" and adapter:
            from peft import PeftModel
            m = PeftModel.from_pretrained(m, dr)
    else:
        tok, m, d = hf_load(dr, inference=True)
    m.eval()
    return {"kind": "hf", "tok": tok, "m": m, "d": d}

def local_reply(s, q):
    import torch
    tok, model = s["tok"], s["m"]
    messages = [item for item in q.get("history", []) if item.get("role") in ("user", "assistant")][-40:]
    messages.append({"role": "user", "content": q["text"]})
    context = sequence_length({"ctx": q.get("ctx", 4096)}, model)
    budget = max(1, min(int(q.get("max", 256)), context // 2, 4096))
    def encode():
        if getattr(tok, "chat_template", None):
            text = tok.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
            return tok(text, add_special_tokens=False, return_tensors="pt")
        text = "".join(f"{item['role']}: {item['content']}\n" for item in messages)
        return tok(text + "assistant:", return_tensors="pt")
    enc = encode()
    while enc["input_ids"].shape[1] + budget > context and len(messages) > 2:
        del messages[:2]
        enc = encode()
    if enc["input_ids"].shape[1] + budget > context:
        raise ValueError("Message too long. Increase context or shorten the message.")
    enc = enc.to(s["d"])
    temperature = max(0., min(float(q.get("temperature", 0.7)), 2.))
    options = {"temperature": temperature, "top_p": 0.9} if temperature else {}
    with torch.inference_mode():
        output = model.generate(**enc, max_new_tokens=budget, do_sample=bool(temperature),
                                pad_token_id=tok.pad_token_id, **options)
    return tok.decode(output[0, enc["input_ids"].shape[1]:], skip_special_tokens=True).strip()

def answer(s, q):
    if s["kind"] == "vision":
        import torch
        from image_input import open_image
        processor = s["processor"]
        content = []
        if q.get("image"):
            with open_image(q["image"]) as pic:
                rgb = pic.convert("RGB")
                rgb.thumbnail((1024, 1024))
                content.append({"type": "image", "image": rgb})
        content.append({"type": "text", "text": q["text"]})
        history = [{"role": m["role"], "content": [{"type":"text","text":m["content"]}]} for m in q.get("history", [])[-10:]]
        enc = processor.apply_chat_template(history + [{"role":"user","content":content}], tokenize=True, add_generation_prompt=True, return_dict=True, return_tensors="pt").to(s["d"])
        budget = min(int(q.get("max", 256)), 4096)
        if enc.input_ids.shape[-1] + budget > sequence_length(q, s["m"]):
            raise ValueError("Increase context or start a new chat.")
        with torch.inference_mode():
            temperature = float(q.get("temperature", 0.7))
            options = {"temperature": temperature} if temperature > 0 else {}
            out = s["m"].generate(**enc, max_new_tokens=budget, do_sample=temperature > 0, **options)
        return processor.decode(out[0, enc.input_ids.shape[-1]:], skip_special_tokens=True).strip()
    if q.get("image"):
        raise ValueError("اختر نموذجاً يدعم الرؤية لإرفاق الصور.")
    if s["kind"] == "chat":
        return local_reply(s, q)
    import torch
    ctx = retrieve(q["docs"], q["text"], int(q.get("k", 3)), int(q.get("size", 600))) if q.get("docs") else []
    prompt = pfx(q.get("system", ""), ("### السياق:\n" + "\n---\n".join(ctx) + "\n\n" if ctx else "") + q["text"])
    m, d = s["m"], s["d"]
    temperature = float(q.get("temperature", 0.8))
    if s["kind"] == "scratch":
        codec = s.get("codec")
        ids = perf.encode(codec, prompt) or [0]; n0 = len(ids)
        with torch.no_grad():
            for _ in range(int(q.get("max", 200))):
                lo, _ = m(torch.tensor([ids[-m.ctx:]], device=d))
                logits = lo[0, -1]
                token = logits.argmax() if temperature == 0 else torch.multinomial(torch.softmax(logits / temperature, -1), 1)
                ids.append(int(token))
                if "\n###" in perf.decode(codec, ids[max(n0, len(ids)-12):]):
                    break
        text = perf.decode(codec, ids[n0:])
    else:
        tok = s["tok"]; enc = tok(prompt, return_tensors="pt").to(d)
        with torch.no_grad():
            out = m.generate(**enc, max_new_tokens=int(q.get("max", 200)), do_sample=temperature > 0, temperature=temperature or 1.0, top_p=0.9,
                             pad_token_id=tok.pad_token_id)
        text = tok.decode(out[0][enc["input_ids"].shape[1]:], skip_special_tokens=True)
    return text.split("\n###")[0].strip()

def serve():
    state = {}
    def release():
        if not state:
            return
        import gc, torch
        state.clear()
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    for line in sys.stdin:
        q = {}
        try:
            q = json.loads(line)
            if q["cmd"] == "unload":
                release()
                emit("unloaded", id=q["id"])
                continue
            if q.get("dir"):
                key = (q["dir"], bool(q.get("raw")), bool(q.get("baseline")))
                if q["cmd"] == "load" or state.get("key") != key:
                    release()
                    if key[2]:
                        tok, model, device = hf_load(key[0], inference=True)
                        state.update(kind="hf", tok=tok, m=model.eval(), d=device)
                        del model, tok
                    else:
                        state.update(load_model(*key[:2]))
                    state["key"] = key
            if q["cmd"] == "load":
                emit("loaded", id=q["id"])
            elif q["cmd"] == "gen":
                emit("reply", id=q["id"], text=answer(state, q))
        except Exception as e:
            emit("error", id=q.get("id"), msg=str(e) or e.__class__.__name__)

def check():
    r = {"ok": False}
    try:
        import torch
        r.update(torch=torch.__version__, device=dev(), ok=True)
        if r["device"] == "cuda":
            g = torch.cuda.get_device_properties(0)
            r.update(gpu=g.name, vram=g.total_memory)
        try:
            __import__("transformers")
            __import__("peft")
            r["hf"] = True
        except Exception:
            r["hf"] = False
    except Exception as e:
        r["msg"] = str(e)
    emit("check", **r)

def download(repo, dest, filename=None):
    try:
        from huggingface_hub import snapshot_download, hf_hub_download
        if filename:
            hf_hub_download(repo_id=repo, filename=filename, local_dir=dest, token=os.environ.get("HF_TOKEN") or None)
            emit("done")
            return
        tk = os.environ.get("HF_TOKEN") or None
        pats = ["*.json", "*.safetensors", "*.model", "*.txt", "tokenizer*", "*.tiktoken", "*.jinja"]
        snapshot_download(repo_id=repo, local_dir=dest, ignore_patterns=["*/*"], allow_patterns=pats, token=tk)
        if not any(f.endswith(".safetensors") for f in os.listdir(dest)):
            snapshot_download(repo_id=repo, local_dir=dest, ignore_patterns=["*/*"], allow_patterns=["*.bin"] + pats, token=tk)
        files = os.listdir(dest)
        if "config.json" not in files or not any(f.endswith((".safetensors", ".bin")) for f in files):
            raise ValueError("This repository does not contain a complete Transformers model.")
        emit("done")
    except Exception as e:
        msg = str(e) or e.__class__.__name__
        if "401" in msg or "gated" in msg.lower():
            msg += " — النموذج يتطلب موافقة على صفحته وتوكن Hugging Face (الإعدادات > مزودو API)"
        emit("error", msg=msg); sys.exit(1)

def _cli_main(cmd):
    if cmd == "check": check()
    elif cmd == "restore-checkpoint":
        emit("result", result=snapshots.restore(sys.argv[2], sys.argv[3]))
    elif cmd=="import-scratch":
        from export_lm import load_scratch_bundle
        import torch
        model,tok=load_scratch_bundle(sys.argv[2])
        a=model.architecture
        serialized=tok.to_str() if tok else None
        torch.save(dict(cfg=[a[k] for k in ("layers","hidden","heads","ctx")],architecture=a,
                        sd=model.state_dict(),step=0,total=0,formatVersion=2,tokenizer=serialized,
                        tokenizerHash=snapshots.signature(serialized)),sys.argv[3])
        emit("result",result=a)
    elif cmd == "inspect-scratch":
        import torch
        ck=torch.load(sys.argv[2],map_location="meta",weights_only=True)
        snapshots.verify(ck)
        layers,width,heads,ctx=map(int,ck["cfg"])
        vocab=int(ck["sd"]["emb.weight"].shape[0])
        tok=perf.codec(ck.get("tokenizer"))
        if vocab!=(tok.get_vocab_size() if tok else 256):
            raise ValueError("Incompatible MADE IN AI checkpoint")
        shape = arch.checkpoint_config(ck)
        settings={k:v for k,v in ck.get("training",{}).items() if k in arch.FIELDS}
        emit("result", result={**{k:v for k,v in shape.items() if k not in ("epochs","lr","batch")},**settings})
    elif cmd == "scratch-speed":
        config = json.loads(sys.argv[2])
        emit("result", result=perf.benchmark(config, dev(), make_gpt(), arch.resolve(config)["vocabSize"]))
    elif cmd == "benchmark":
        import torch
        torch.set_num_threads(2)
        ck = torch.load(os.path.join(sys.argv[2], "model.pt"), map_location="cpu", weights_only=True)
        model = make_gpt()(*ck["cfg"], ck["sd"]["emb.weight"].shape[0], ck.get("architecture"))
        model.load_state_dict(ck["sd"])
        model.eval()
        tokens = torch.tensor(perf.encode(perf.codec(ck.get("tokenizer")),sys.argv[3]))
        losses = []
        with torch.inference_mode():
            for start in range(0, len(tokens)-1, min(64, model.ctx)):
                part = tokens[start:start+min(64, model.ctx)+1]
                losses.extend([model(part[None,:-1],part[None,1:])[1].item()] * (len(part)-1))
            if not losses: raise ValueError("Sample too short")
        emit("result", result=sum(losses)/len(losses))
    elif cmd == "classify":
        from media_training import predict
        emit("result", result=predict(sys.argv[2], sys.argv[3], dev()))
    elif cmd == "media-caps":
        from media_tools import media_capabilities
        emit("result", result=media_capabilities())
    elif cmd == "inspect-image":
        from media_tools import inspect_image_dataset
        emit("result", result=inspect_image_dataset(sys.argv[2]))
    elif cmd == "inspect-audio":
        from media_tools import inspect_audio_dataset
        opts = json.loads(sys.argv[3]) if len(sys.argv) > 3 else {}
        emit("result", result=inspect_audio_dataset(
            sys.argv[2],
            min_duration=opts.get("minDuration", 0.0),
            max_duration=opts.get("maxDuration", 30.0),
            sample_rate=opts.get("sampleRate", 16000),
        ))
    elif cmd == "preview-image-aug":
        from media_tools import preview_image_aug
        opts = json.loads(sys.argv[3]) if len(sys.argv) > 3 else {}
        emit("result", result=preview_image_aug(
            sys.argv[2],
            size=opts.get("size", 96),
            channels=opts.get("channels", 3),
            aug=opts.get("aug") or {},
        ))
    elif cmd == "inspect-audio-sample":
        from media_tools import inspect_audio_sample
        opts = json.loads(sys.argv[3]) if len(sys.argv) > 3 else {}
        emit("result", result=inspect_audio_sample(
            sys.argv[2],
            sample_rate=opts.get("sampleRate", 16000),
            channels=opts.get("channels", 1),
            max_seconds=opts.get("maxSeconds", 10.0),
            preprocess=opts.get("preprocess"),
            aug=opts.get("aug"),
        ))
    elif cmd == "predict-audio-b64":
        from media_training import predict_audio_b64
        payload = json.loads(open(sys.argv[3], encoding="utf-8").read())
        emit("result", result=predict_audio_b64(sys.argv[2], payload["wavBase64"], dev()))
    elif cmd == "inspect-detect":
        from detect_data import inspect_detection_dataset
        emit("result", result=inspect_detection_dataset(sys.argv[2]))
    elif cmd == "convert-detect":
        from detect_data import convert_detection_dataset
        emit("result", result=convert_detection_dataset(sys.argv[2], sys.argv[3], sys.argv[4]))
    elif cmd == "save-detect":
        from detect_data import save_native
        payload = json.loads(open(sys.argv[3], encoding="utf-8").read())
        emit("result", result=save_native(sys.argv[2], payload.get("classes") or [], payload.get("images") or []))
    elif cmd == "load-detect":
        from detect_data import load_detection_dataset
        classes, images, fmt = load_detection_dataset(sys.argv[2])
        emit("result", result={"classes": classes, "images": images, "format": fmt})
    elif cmd == "predict-detect":
        from detect_training import predict_image
        conf = float(sys.argv[4]) if len(sys.argv) > 4 else 0.25
        iou = float(sys.argv[5]) if len(sys.argv) > 5 else 0.45
        emit("result", result=predict_image(sys.argv[2], sys.argv[3], dev(), conf, iou))
    elif cmd == "predict-detect-video":
        from detect_training import predict_video
        conf = float(sys.argv[4]) if len(sys.argv) > 4 else 0.25
        iou = float(sys.argv[5]) if len(sys.argv) > 5 else 0.45
        emit("result", result=predict_video(sys.argv[2], sys.argv[3], dev(), conf, iou))
    elif cmd == "optional-deps":
        present = {}
        for name in ("onnx", "onnxscript", "safetensors"):
            try:
                __import__(name)
                present[name] = True
            except ImportError:
                present[name] = False
        emit("result", result=present)
    elif cmd == "export-lm":
        from export_lm import export_language_model
        emit("result", result=export_language_model(sys.argv[2], sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else "safetensors"))
    elif cmd == "export-detect":
        from detect_training import export_detector
        emit("result", result=export_detector(sys.argv[2], sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else "torchscript"))
    elif cmd == "model-info":
        from model_info import inspect_project_model
        payload = json.loads(open(sys.argv[2], encoding="utf-8").read())
        emit("result", result=inspect_project_model(payload.get("cfg") or payload, payload.get("out")))
    elif cmd == "train-tokenizer":
        from tokenizer_lab import train_tokenizer
        payload = json.loads(open(sys.argv[2], encoding="utf-8").read())
        emit("result", result=train_tokenizer(payload["source"], payload["dest"], payload.get("vocabSize", 8000), payload.get("minFrequency", 2)))
    elif cmd == "encode-tokenizer":
        from tokenizer_lab import encode_with_tokenizer
        emit("result", result=encode_with_tokenizer(sys.argv[2], sys.argv[3]))
    elif cmd == "local-api":
        from local_api import serve_local_api
        port = int(sys.argv[2]) if len(sys.argv) > 2 else 8765
        def generate(directory, text, payload):
            roots = [os.path.realpath(item) for item in os.environ.get("MIA_ALLOWED_ROOTS", "").split(os.pathsep) if item]
            resolved = os.path.realpath(directory)
            if not roots or not any(resolved == root or resolved.startswith(root + os.sep) for root in roots):
                raise ValueError("model folder is outside the workspace")
            state = load_model(resolved, not os.path.isfile(os.path.join(resolved, "meta.json")))
            return answer(state, {"text": text, "max": int(payload.get("max") or 80), "temperature": float(payload.get("temperature", 0.7))})
        serve_local_api(generate, "127.0.0.1", port)
    elif cmd == "train": train(json.load(open(sys.argv[2], encoding="utf-8")))
    elif cmd == "serve": serve()
    elif cmd == "download": download(sys.argv[2], sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else None)

if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    try:
        _cli_main(cmd)
    except SystemExit:
        raise
    except Exception as e:
        emit("error", msg=str(e) or e.__class__.__name__)
        sys.exit(1)
