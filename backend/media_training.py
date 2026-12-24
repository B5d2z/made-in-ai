import json
import math
import os
import shutil
import time
from pathlib import Path

import torch
from torch import nn
import torch.nn.functional as F


def sample(filename, kind, size, seconds):
    if kind == "image":
        from PIL import Image, ImageOps
        import numpy as np
        with Image.open(filename) as im:
            rgb = ImageOps.fit(ImageOps.exif_transpose(im).convert("RGB"), (size, size))
            return torch.from_numpy(np.array(rgb)).permute(2, 0, 1).float() / 255
    import soundfile as sf
    with sf.SoundFile(filename) as audio:
        values = audio.read(int(audio.samplerate * seconds), dtype="float32", always_2d=True)
        signal = torch.from_numpy(values).mean(1)
        if not signal.numel():
            raise ValueError("Empty audio file")
        count = min(int(seconds * 16000), max(1, round(len(signal) * 16000 / audio.samplerate)))
        signal = F.interpolate(signal[None, None], size=count, mode="linear", align_corners=False).flatten()
    signal = F.pad(signal, (0, seconds * 16000 - count))
    spectrum = torch.stft(signal, 512, 160, window=torch.hann_window(512), return_complex=True).abs().log1p()
    return F.interpolate(spectrum[None, None], size=(size, size), mode="bilinear", align_corners=False)[0]


def network(kind, classes):
    return nn.Sequential(
        nn.Conv2d(3 if kind == "image" else 1, 16, 5, 2, 2),
        nn.ReLU(),
        nn.MaxPool2d(2),
        nn.Conv2d(16, 32, 3, padding=1),
        nn.ReLU(),
        nn.AdaptiveAvgPool2d((4, 4)),
        nn.Flatten(),
        nn.Linear(512, classes),
    )


def _prune(ck_dir, max_keep):
    if not ck_dir.is_dir():
        return
    files = sorted(ck_dir.glob("step-*.pt"), key=lambda p: p.stat().st_mtime)
    limit = max(1, int(max_keep))
    for old in files[:-limit]:
        try:
            old.unlink()
        except OSError:
            pass


def _load_history(out_dir):
    hp = out_dir / "history.json"
    if not hp.is_file():
        return []
    try:
        data = json.loads(hp.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except Exception:
        return []


def _save_history(out_dir, series):
    hp = out_dir / "history.json"
    tmp = out_dir / "history.json.tmp"
    tmp.write_text(json.dumps(series[-2000:]), encoding="utf-8")
    os.replace(tmp, hp)


def train(c, device, update_fn, emit):
    kind = c["method"]
    suffixes = (".png", ".jpeg", ".jpg", ".webp", ".bmp") if kind == "image" else (".wav", ".flac", ".ogg")
    groups = []
    data_bytes = 0
    for folder in sorted(Path(c["data"][0]).iterdir()):
        if folder.is_dir():
            files = [p for p in sorted(folder.iterdir()) if p.is_file() and p.suffix.lower() in suffixes]
            if files:
                groups.append((folder.name, files))
                for p in files:
                    try:
                        data_bytes += p.stat().st_size
                    except OSError:
                        pass
    if len(groups) < 2:
        raise ValueError("ضع ملفات كل فئة في مجلد فرعي منفصل. تحتاج إلى فئتين على الأقل.")
    labels = [name for name, _ in groups]
    train_samples, val_samples = [], []
    for i, (_, files) in enumerate(groups):
        if len(files) >= 4:
            split_at = max(1, int(round(len(files) * 0.2)))
            val_samples.extend((p, i) for p in files[:split_at])
            train_samples.extend((p, i) for p in files[split_at:])
        else:
            train_samples.extend((p, i) for p in files)
    if not val_samples:
        val_samples = list(train_samples[:min(len(train_samples), 16)])

    size, seconds = int(c.get("size", 96)), int(c.get("seconds", 3))
    out_dir = Path(c["out"])
    ck_dir = out_dir / "checkpoints"
    model = network(kind, len(labels)).to(device)
    prior = None
    if c.get("resume") and (out_dir / "classifier.pt").is_file():
        prior = torch.load(out_dir / "classifier.pt", map_location="cpu", weights_only=True)
        if prior["labels"] != labels:
            raise ValueError("تغيرت فئات البيانات")
        model.load_state_dict(prior["weights"])

    lr = float(c.get("lr", 0.001))
    update = update_fn(c, model.parameters(), lr)
    if prior and prior.get("opt_sd") and hasattr(update, "load_state_dict"):
        try:
            update.load_state_dict(prior["opt_sd"])
        except Exception:
            pass

    params = sum(p.numel() for p in model.parameters())
    trainable_params = sum(p.numel() for p in model.parameters() if p.requires_grad)

    def collate(batch):
        x = torch.stack([sample(p, kind, size, seconds) for p, _ in batch])
        if kind == "image" and c.get("flip") and torch.rand(1).item() < 0.5:
            x = x.flip(-1)
        return x, torch.tensor([i for _, i in batch])

    def eval_collate(batch):
        x = torch.stack([sample(p, kind, size, seconds) for p, _ in batch])
        return x, torch.tensor([i for _, i in batch])

    bs = max(1, int(c.get("batch", 8)))
    epochs = max(1, int(c.get("epochs", 8)))
    loader = torch.utils.data.DataLoader(train_samples, batch_size=bs, shuffle=True, collate_fn=collate)
    val_loader = torch.utils.data.DataLoader(val_samples, batch_size=bs, shuffle=False, collate_fn=eval_collate)

    total = epochs * len(loader)
    step = int(prior.get("step", 0)) if prior and c.get("resume") else 0
    start_epoch = int(prior.get("epoch", 0)) if prior and c.get("resume") else 0
    if step >= total and not c.get("continuous"):
        step = 0
        start_epoch = 0
    first_step = step
    best_loss = prior.get("best_loss") if prior and c.get("resume") else None
    best_val_loss = prior.get("best_val_loss") if prior and c.get("resume") else None
    best_step = int(prior.get("best_step", 0)) if prior and c.get("resume") else 0
    series = _load_history(out_dir) if c.get("resume") else []
    last_ckpt_step = int(prior.get("step", 0)) if prior and c.get("resume") else 0
    last_ckpt_name = "classifier.pt" if prior and c.get("resume") else None

    patience = max(0, int(c.get("early_stopping_patience", 0) or 0))
    min_delta = float(c.get("early_stopping_min_delta", 0.001) or 0.001)
    max_ckpts = max(1, int(c.get("max_checkpoints", 3) or 3))
    ckpt_steps = max(0, int(c.get("checkpoint_steps", 0) or 0))
    bad_evals = 0
    early_stopped = False

    start_time = time.time()
    samples_seen = 0
    stop_flag = out_dir / ".stop"
    save_flag = out_dir / ".save"

    def evaluate_now():
        model.eval()
        total_loss, correct, count = 0.0, 0, 0
        with torch.inference_mode():
            for vx, vy in val_loader:
                vx, vy = vx.to(device), vy.to(device)
                logits = model(vx)
                total_loss += F.cross_entropy(logits, vy, reduction="sum").item()
                correct += int((logits.argmax(1) == vy).sum().item())
                count += int(vy.numel())
        model.train()
        if not count:
            return None, None
        return total_loss / count, correct / count

    def save_now(tag="classifier.pt", snapshot=False, is_best=False):
        nonlocal last_ckpt_step, last_ckpt_name
        payload = dict(
            labels=labels,
            kind=kind,
            size=size,
            seconds=seconds,
            weights=model.state_dict(),
            opt_sd=update.state_dict() if hasattr(update, "state_dict") else None,
            step=step,
            epoch=epoch + 1,
            best_loss=best_loss,
            best_val_loss=best_val_loss,
            best_step=best_step,
            lr=update.lr() if hasattr(update, "lr") else lr,
        )
        tmp = out_dir / (tag + ".tmp")
        torch.save(payload, tmp)
        os.replace(tmp, out_dir / tag)
        if snapshot:
            ck_dir.mkdir(parents=True, exist_ok=True)
            snap_name = f"step-{step:06d}.pt"
            shutil.copy2(out_dir / tag, ck_dir / snap_name)
            _prune(ck_dir, max_ckpts)
            last_ckpt_name = snap_name
        else:
            last_ckpt_name = tag
        if is_best:
            shutil.copy2(out_dir / tag, out_dir / "best_classifier.pt")
        last_ckpt_step = step
        _save_history(out_dir, series)
        (out_dir / "meta.json").write_text(
            json.dumps(dict(kind=kind, method=kind, labels=labels, step=step, best_val_loss=best_val_loss)),
            encoding="utf8",
        )

    def system_stats():
        stats = {}
        try:
            import psutil
            stats["ram"] = psutil.Process().memory_info().rss
            stats["ram_total"] = psutil.virtual_memory().total
            if torch.cuda.is_available() and device == "cuda":
                free, whole = torch.cuda.mem_get_info()
                stats["vram"] = whole - free
                stats["vram_total"] = whole
        except ImportError:
            pass
        return stats

    epoch = start_epoch - 1
    while epoch + 1 < epochs or c.get("continuous"):
        epoch += 1
        model.train()
        for idx, (x, y) in enumerate(loader):
            loss = F.cross_entropy(model(x.to(device)), y.to(device))
            update(loss)
            step += 1
            samples_seen += int(y.numel())
            loss_val = round(loss.item(), 4)
            if best_loss is None or loss_val < best_loss:
                best_loss = loss_val
                if best_val_loss is None:
                    best_step = step
            is_epoch_end = idx == len(loader) - 1
            val_loss, val_acc = (None, None)
            new_best = False
            if is_epoch_end or step == total or stop_flag.exists():
                vl, va = evaluate_now()
                if vl is not None:
                    val_loss = round(vl, 4)
                    val_acc = round(va, 4)
                    if best_val_loss is None or val_loss < best_val_loss - min_delta:
                        best_val_loss = val_loss
                        best_step = step
                        bad_evals = 0
                        new_best = True
                    else:
                        bad_evals += 1
                        if patience > 0 and bad_evals >= patience:
                            early_stopped = True

            paused_s = getattr(update, "paused_total", 0.0)
            elapsed = max(0.001, time.time() - start_time - paused_s)
            done_steps = max(1, step - first_step)
            eta = round(elapsed / done_steps * max(0, total - step)) if not c.get("continuous") else 0
            cur_lr = update.lr() if hasattr(update, "lr") else lr
            grad_norm = round(float(getattr(update, "grad_norm", 0.0)), 4)
            sps = round(samples_seen / elapsed, 2)
            sys_m = system_stats()

            manual_save = False
            if save_flag.exists():
                try:
                    save_flag.unlink()
                except OSError:
                    pass
                manual_save = True

            if manual_save or new_best or (ckpt_steps > 0 and step % ckpt_steps == 0):
                save_now("classifier.pt", snapshot=True, is_best=new_best)
                if manual_save:
                    emit("log", msg=f"Saved manual checkpoint at step {step}")

            pt = {
                "step": step,
                "loss": loss_val,
                "lr": cur_lr,
                "grad_norm": grad_norm,
                "sps": sps,
            }
            if val_loss is not None:
                pt["val_loss"] = val_loss
                pt["val_acc"] = val_acc
            if "ram" in sys_m:
                pt["ram"] = sys_m["ram"]
            if "vram" in sys_m:
                pt["vram"] = sys_m["vram"]
            series.append(pt)
            if len(series) > 2000:
                series = series[-2000:]

            extra = {
                "params": params,
                "trainable_params": trainable_params,
                "lr": cur_lr,
                "grad_norm": grad_norm,
                "batch_size": bs,
                "samples": samples_seen,
                "sps": sps,
                "elapsed": round(elapsed),
                "eta": eta,
                "epochs": epochs,
                "best_loss": best_loss,
                "best_val_loss": best_val_loss,
                "best_step": best_step,
                "last_checkpoint": last_ckpt_name,
                "last_checkpoint_step": last_ckpt_step,
                "data_bytes": data_bytes,
                **sys_m,
            }
            if val_loss is not None:
                extra["val_loss"] = val_loss
                extra["val_acc"] = val_acc
                extra["ppl"] = round(math.exp(min(val_loss, 20)), 2)
            if early_stopped:
                extra["early_stopped"] = True

            emit("progress", step=step, total=total, loss=loss_val, epoch=epoch + 1, phase=kind, **extra)
            if early_stopped:
                emit("log", msg=f"Early stopping triggered at step {step} (patience={patience})")
                break
            if stop_flag.exists():
                break

        save_now("classifier.pt", snapshot=False, is_best=False)
        if stop_flag.exists() or early_stopped:
            break

    final_vl, final_va = evaluate_now()
    if final_vl is not None:
        emit("eval", loss=round(final_vl, 4), ppl=round(math.exp(min(final_vl, 20)), 2), val_acc=round(final_va, 4))
    save_now("classifier.pt", snapshot=False, is_best=False)


def predict(folder, filename, device):
    best_path = Path(folder) / "best_classifier.pt"
    target = best_path if best_path.is_file() else (Path(folder) / "classifier.pt")
    info = torch.load(target, map_location="cpu", weights_only=True)
    model = network(info["kind"], len(info["labels"]))
    model.load_state_dict(info["weights"])
    x = sample(filename, info["kind"], info["size"], info["seconds"])
    with torch.inference_mode():
        scores = model.to(device).eval()(x.unsqueeze(0).to(device)).softmax(1)[0]
    return sorted(zip(info["labels"], scores.tolist()), key=lambda pair: -pair[1])
