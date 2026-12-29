import checkpoints as snapshots
import base64
import hashlib
import json
import math
import os
import shutil
import tempfile
import time
from pathlib import Path

import torch
from torch import nn
import torch.nn.functional as F

from media_tools import (
    IMAGE_SUFFIXES,
    audio_suffixes,
    audio_to_spectrogram,
    augment_audio,
    augment_image_pil,
    has_torchvision,
    load_audio_waveform,
    load_image_pil,
    pad_or_trim_audio,
    pil_to_tensor,
    preprocess_audio,
)
from train_state import build_scheduler, load_train_state, pack_state, restore_rng, save_train_state


class ResidualBlock2d(nn.Module):
    def __init__(self, in_ch, out_ch, stride=1):
        super().__init__()
        self.conv1 = nn.Conv2d(in_ch, out_ch, 3, stride=stride, padding=1, bias=False)
        self.bn1 = nn.BatchNorm2d(out_ch)
        self.conv2 = nn.Conv2d(out_ch, out_ch, 3, stride=1, padding=1, bias=False)
        self.bn2 = nn.BatchNorm2d(out_ch)
        if stride != 1 or in_ch != out_ch:
            self.skip = nn.Sequential(
                nn.Conv2d(in_ch, out_ch, 1, stride=stride, bias=False),
                nn.BatchNorm2d(out_ch),
            )
        else:
            self.skip = nn.Identity()

    def forward(self, x):
        out = F.relu(self.bn1(self.conv1(x)))
        out = self.bn2(self.conv2(out))
        return F.relu(out + self.skip(x))


class ResNetSmall(nn.Module):
    def __init__(self, in_ch, classes):
        super().__init__()
        self.stem = nn.Sequential(
            nn.Conv2d(in_ch, 32, 3, stride=2, padding=1, bias=False),
            nn.BatchNorm2d(32),
            nn.ReLU(),
        )
        self.layer1 = ResidualBlock2d(32, 32, stride=1)
        self.layer2 = ResidualBlock2d(32, 64, stride=2)
        self.layer3 = ResidualBlock2d(64, 128, stride=2)
        self.pool = nn.AdaptiveAvgPool2d((1, 1))
        self.drop = nn.Dropout(0.2)
        self.head = nn.Linear(128, classes)

    def forward(self, x):
        x = self.stem(x)
        x = self.layer1(x)
        x = self.layer2(x)
        x = self.layer3(x)
        x = self.pool(x).flatten(1)
        return self.head(self.drop(x))


class DepthwiseSepBlock(nn.Module):
    def __init__(self, in_ch, out_ch, stride=1):
        super().__init__()
        self.net = nn.Sequential(
            nn.Conv2d(in_ch, in_ch, 3, stride=stride, padding=1, groups=in_ch, bias=False),
            nn.BatchNorm2d(in_ch),
            nn.ReLU6(),
            nn.Conv2d(in_ch, out_ch, 1, bias=False),
            nn.BatchNorm2d(out_ch),
            nn.ReLU6(),
        )

    def forward(self, x):
        return self.net(x)


class MobileNetSmall(nn.Module):
    def __init__(self, in_ch, classes):
        super().__init__()
        self.net = nn.Sequential(
            nn.Conv2d(in_ch, 24, 3, stride=2, padding=1, bias=False),
            nn.BatchNorm2d(24),
            nn.ReLU6(),
            DepthwiseSepBlock(24, 48, stride=2),
            DepthwiseSepBlock(48, 96, stride=2),
            DepthwiseSepBlock(96, 128, stride=1),
            nn.AdaptiveAvgPool2d((1, 1)),
            nn.Flatten(),
            nn.Dropout(0.15),
            nn.Linear(128, classes),
        )

    def forward(self, x):
        return self.net(x)


class AudioCRNN(nn.Module):
    def __init__(self, in_ch, classes):
        super().__init__()
        self.conv = nn.Sequential(
            nn.Conv2d(in_ch, 24, 3, padding=1, bias=False),
            nn.BatchNorm2d(24),
            nn.ReLU(),
            nn.MaxPool2d(2),
            nn.Conv2d(24, 48, 3, padding=1, bias=False),
            nn.BatchNorm2d(48),
            nn.ReLU(),
            nn.MaxPool2d(2),
            nn.AdaptiveAvgPool2d((4, 16)),
        )
        self.gru = nn.GRU(48 * 4, 64, num_layers=1, batch_first=True, bidirectional=True)
        self.head = nn.Linear(128, classes)

    def forward(self, x):
        feat = self.conv(x)
        b, c, f, t = feat.shape
        seq = feat.permute(0, 3, 1, 2).reshape(b, t, c * f)
        out, _ = self.gru(seq)
        return self.head(out.mean(dim=1))


class WaveCNN1D(nn.Module):
    def __init__(self, in_ch, classes):
        super().__init__()
        self.net = nn.Sequential(
            nn.Conv1d(in_ch, 24, kernel_size=15, stride=4, padding=7, bias=False),
            nn.BatchNorm1d(24),
            nn.ReLU(),
            nn.MaxPool1d(4),
            nn.Conv1d(24, 48, kernel_size=9, stride=2, padding=4, bias=False),
            nn.BatchNorm1d(48),
            nn.ReLU(),
            nn.MaxPool1d(4),
            nn.Conv1d(48, 96, kernel_size=5, stride=2, padding=2, bias=False),
            nn.BatchNorm1d(96),
            nn.ReLU(),
            nn.AdaptiveAvgPool1d(1),
            nn.Flatten(),
            nn.Dropout(0.15),
            nn.Linear(96, classes),
        )

    def forward(self, x):
        return self.net(x)


def _adapt_first_conv(conv, in_ch):
    if conv.in_channels == in_ch:
        return conv
    new_conv = nn.Conv2d(
        in_ch,
        conv.out_channels,
        kernel_size=conv.kernel_size,
        stride=conv.stride,
        padding=conv.padding,
        dilation=conv.dilation,
        groups=conv.groups,
        bias=conv.bias is not None,
    )
    with torch.no_grad():
        if in_ch == 1:
            new_conv.weight.copy_(conv.weight.mean(dim=1, keepdim=True))
        elif in_ch > conv.in_channels:
            rep = math.ceil(in_ch / conv.in_channels)
            new_conv.weight.copy_(conv.weight.repeat(1, rep, 1, 1)[:, :in_ch])
        else:
            new_conv.weight.copy_(conv.weight[:, :in_ch])
        if conv.bias is not None and new_conv.bias is not None:
            new_conv.bias.copy_(conv.bias)
    return new_conv


def _build_torchvision(arch, classes, in_ch, pretrained):
    if not has_torchvision():
        raise ValueError("مكتبة torchvision غير مثبّتة في بيئة بايثون لهذه المعمارية.")
    import torchvision.models as tvm
    if arch == "resnet18":
        weights = tvm.ResNet18_Weights.DEFAULT if pretrained else None
        m = tvm.resnet18(weights=weights)
        m.conv1 = _adapt_first_conv(m.conv1, in_ch)
        m.fc = nn.Linear(m.fc.in_features, classes)
        return m
    if arch == "mobilenet_v3_small":
        weights = tvm.MobileNet_V3_Small_Weights.DEFAULT if pretrained else None
        m = tvm.mobilenet_v3_small(weights=weights)
        m.features[0][0] = _adapt_first_conv(m.features[0][0], in_ch)
        m.classifier[3] = nn.Linear(m.classifier[3].in_features, classes)
        return m
    if arch == "efficientnet_b0":
        weights = tvm.EfficientNet_B0_Weights.DEFAULT if pretrained else None
        m = tvm.efficientnet_b0(weights=weights)
        m.features[0][0] = _adapt_first_conv(m.features[0][0], in_ch)
        m.classifier[1] = nn.Linear(m.classifier[1].in_features, classes)
        return m
    raise ValueError(f"معمارية غير معروفة: {arch}")


def network(kind, classes, arch=None, in_channels=None, init_mode="scratch"):
    if kind == "image":
        ch = int(in_channels) if in_channels is not None else 3
        a = arch or "tiny_cnn"
        if a == "tiny_cnn":
            return nn.Sequential(
                nn.Conv2d(ch, 16, 5, 2, 2),
                nn.ReLU(),
                nn.MaxPool2d(2),
                nn.Conv2d(16, 32, 3, padding=1),
                nn.ReLU(),
                nn.AdaptiveAvgPool2d((4, 4)),
                nn.Flatten(),
                nn.Linear(512, classes),
            )
        if a == "resnet_small":
            return ResNetSmall(ch, classes)
        if a == "mobilenet_small":
            return MobileNetSmall(ch, classes)
        if a in ("resnet18", "mobilenet_v3_small", "efficientnet_b0"):
            return _build_torchvision(a, classes, ch, pretrained=(init_mode == "pretrained"))
        raise ValueError(f"معمارية صور غير معروفة: {a}")

    ch = int(in_channels) if in_channels is not None else 1
    a = arch or "audio_cnn"
    if a == "audio_cnn":
        return nn.Sequential(
            nn.Conv2d(ch, 16, 5, 2, 2),
            nn.ReLU(),
            nn.MaxPool2d(2),
            nn.Conv2d(16, 32, 3, padding=1),
            nn.ReLU(),
            nn.AdaptiveAvgPool2d((4, 4)),
            nn.Flatten(),
            nn.Linear(512, classes),
        )
    if a == "audio_resnet":
        return ResNetSmall(ch, classes)
    if a == "audio_crnn":
        return AudioCRNN(ch, classes)
    if a == "audio_cnn1d":
        return WaveCNN1D(ch, classes)
    raise ValueError(f"معمارية صوت غير معروفة: {a}")


def sample(
    filename,
    kind,
    size,
    seconds,
    channels=None,
    sample_rate=16000,
    arch=None,
    aug=None,
    preprocess=None,
    offset_sec=0.0,
):
    if kind == "image":
        ch = int(channels) if channels is not None else 3
        im = load_image_pil(filename, size, ch)
        if aug:
            im = augment_image_pil(im, size, ch, aug)
        return pil_to_tensor(im, ch)

    ch = int(channels) if channels is not None else 1
    sr = int(sample_rate or 16000)
    target_len = max(160, int(round(float(seconds) * sr)))
    read_max = (float(offset_sec) + float(seconds)) if offset_sec > 0 else float(seconds)
    sig, _, _ = load_audio_waveform(filename, target_sr=sr, channels=ch, max_seconds=read_max)
    if offset_sec > 0:
        start_idx = int(round(float(offset_sec) * sr))
        if start_idx < sig.shape[1]:
            sig = sig[:, start_idx:]
    sig = preprocess_audio(sig, sr, preprocess)
    if aug:
        sig = augment_audio(sig, sr, aug)
    sig = pad_or_trim_audio(sig, target_len)
    if (arch or "audio_cnn") == "audio_cnn1d":
        return sig
    return audio_to_spectrogram(sig, size=size)


def compute_loss(logits, targets, loss_fn="cross_entropy"):
    if loss_fn == "label_smoothing":
        return F.cross_entropy(logits, targets, label_smoothing=0.1)
    if loss_fn == "focal":
        ce = F.cross_entropy(logits, targets, reduction="none")
        pt = torch.exp(-ce)
        return (((1.0 - pt) ** 2.0) * ce).mean()
    return F.cross_entropy(logits, targets)


def _classification_metrics(y_true, y_pred, labels):
    n = len(labels)
    matrix = [[0 for _ in range(n)] for _ in range(n)]
    for t, p in zip(y_true, y_pred):
        if 0 <= t < n and 0 <= p < n:
            matrix[t][p] += 1
    total = len(y_true)
    correct = sum(matrix[i][i] for i in range(n))
    accuracy = (correct / total) if total > 0 else 0.0
    per_class = []
    precs, recs, f1s = [], [], []
    for i, label in enumerate(labels):
        tp = matrix[i][i]
        fp = sum(matrix[r][i] for r in range(n)) - tp
        fn = sum(matrix[i][c] for c in range(n)) - tp
        support = sum(matrix[i])
        prec = tp / (tp + fp) if (tp + fp) > 0 else 0.0
        rec = tp / (tp + fn) if (tp + fn) > 0 else 0.0
        f1 = (2 * prec * rec / (prec + rec)) if (prec + rec) > 0 else 0.0
        per_class.append({
            "label": label,
            "precision": round(prec, 4),
            "recall": round(rec, 4),
            "f1": round(f1, 4),
            "support": support,
        })
        if support > 0:
            precs.append(prec)
            recs.append(rec)
            f1s.append(f1)
    macro_p = sum(precs) / len(precs) if precs else 0.0
    macro_r = sum(recs) / len(recs) if recs else 0.0
    macro_f1 = sum(f1s) / len(f1s) if f1s else 0.0
    return {
        "accuracy": round(accuracy, 4),
        "precision": round(macro_p, 4),
        "recall": round(macro_r, 4),
        "f1": round(macro_f1, 4),
        "per_class": per_class,
        "confusion_matrix": matrix,
        "labels": labels,
    }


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


def _file_sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            chunk = f.read(65536)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def _build_optimizer(name, params, lr):
    opt_name = (name or "adamw").lower()
    if opt_name == "adam":
        return torch.optim.Adam(params, lr=lr)
    if opt_name == "sgd":
        return torch.optim.SGD(params, lr=lr, momentum=0.9, weight_decay=1e-4)
    return torch.optim.AdamW(params, lr=lr, weight_decay=0.01)


def _extract_aug(c, kind):
    if kind == "image":
        raw = c.get("image_aug") if isinstance(c.get("image_aug"), dict) else {}
        aug = dict(raw)
        if "hFlip" not in aug and c.get("flip"):
            aug["hFlip"] = True
        return aug if any(v for v in aug.values()) else None
    raw = c.get("audio_aug") if isinstance(c.get("audio_aug"), dict) else {}
    return dict(raw) if any(v for v in raw.values()) else None


def _extract_preprocess(c, kind):
    if kind != "audio":
        return None
    raw = c.get("audio_preprocess") if isinstance(c.get("audio_preprocess"), dict) else {}
    return dict(raw) if any(v for v in raw.values()) else None


def _collect_dataset(c, kind, emit):
    root = Path(c["data"][0])
    suffixes = IMAGE_SUFFIXES if kind == "image" else audio_suffixes()
    skip_dups = bool(c.get("skip_duplicates", False))
    allowed = c.get("class_names")
    allowed_set = set(allowed) if isinstance(allowed, list) and len(allowed) >= 2 else None

    min_dur = float(c.get("min_duration", 0.0) or 0.0)
    max_dur = float(c.get("max_duration", c.get("seconds", 3)) or 3.0)
    split_long = bool((c.get("audio_preprocess") or {}).get("splitLong", False)) if kind == "audio" else False
    sr = int(c.get("sample_rate", 16000) or 16000)

    seen_hashes = set()
    groups = []
    data_bytes = 0
    skipped_corrupt = 0
    skipped_dup = 0
    skipped_dur = 0

    for folder in sorted(root.iterdir()):
        if not folder.is_dir():
            continue
        if allowed_set is not None and folder.name not in allowed_set:
            continue
        files = [p for p in sorted(folder.iterdir()) if p.is_file() and p.suffix.lower() in suffixes]
        if not files:
            continue
        valid_entries = []
        for p in files:
            try:
                if skip_dups:
                    digest = _file_sha256(p)
                    if digest in seen_hashes:
                        skipped_dup += 1
                        continue
                    seen_hashes.add(digest)
                if kind == "image":
                    from PIL import Image
                    with Image.open(p) as im:
                        im.verify()
                    valid_entries.append((p, 0.0))
                else:
                    _, _, dur = load_audio_waveform(p, target_sr=sr, channels=1, max_seconds=max(0.5, max_dur + 0.5))
                    if min_dur > 0 and dur < min_dur:
                        skipped_dur += 1
                        continue
                    if split_long and dur > max_dur and max_dur > 0.2:
                        step_s = max(0.5, max_dur * 0.8)
                        off = 0.0
                        chunks = 0
                        while off < dur and chunks < 16:
                            if dur - off >= max(0.25, min_dur):
                                valid_entries.append((p, off))
                                chunks += 1
                            off += step_s
                    else:
                        valid_entries.append((p, 0.0))
                try:
                    data_bytes += p.stat().st_size
                except OSError:
                    pass
            except Exception:
                skipped_corrupt += 1
        if valid_entries:
            groups.append((folder.name, valid_entries))

    if skipped_corrupt > 0:
        emit("log", msg=f"Skipped {skipped_corrupt} corrupted files during dataset scan")
    if skipped_dup > 0:
        emit("log", msg=f"Skipped {skipped_dup} duplicate files during dataset scan")
    if skipped_dur > 0:
        emit("log", msg=f"Skipped {skipped_dur} audio clips shorter than {min_dur}s")
    if len(groups) < 2:
        raise ValueError("ضع ملفات كل فئة في مجلد فرعي منفصل. تحتاج إلى فئتين على الأقل.")

    labels = [name for name, _ in groups]
    val_ratio = max(0.0, min(0.4, float(c.get("val_split", 15) or 15) / 100.0))
    test_ratio = max(0.0, min(0.4, float(c.get("test_split", 15) or 15) / 100.0))
    if val_ratio + test_ratio > 0.6:
        test_ratio = max(0.0, 0.6 - val_ratio)

    train_samples, val_samples, test_samples = [], [], []
    for i, (_, entries) in enumerate(groups):
        n = len(entries)
        if n >= 5:
            n_test = max(1, int(round(n * test_ratio))) if test_ratio > 0 else 0
            n_val = max(1, int(round(n * val_ratio))) if val_ratio > 0 else 0
            while n - n_test - n_val < 2:
                if n_test > 0:
                    n_test -= 1
                elif n_val > 0:
                    n_val -= 1
                else:
                    break
            test_samples.extend((p, off, i) for p, off in entries[:n_test])
            val_samples.extend((p, off, i) for p, off in entries[n_test : n_test + n_val])
            train_samples.extend((p, off, i) for p, off in entries[n_test + n_val :])
        elif n >= 3:
            val_samples.append((entries[0][0], entries[0][1], i))
            train_samples.extend((p, off, i) for p, off in entries[1:])
        else:
            train_samples.extend((p, off, i) for p, off in entries)

    if not val_samples:
        val_samples = list(train_samples[: min(len(train_samples), 16)])
    if not test_samples:
        test_samples = list(val_samples)

    return labels, train_samples, val_samples, test_samples, data_bytes


def train(c, device, update_fn, emit):
    kind = c["method"]
    labels, train_samples, val_samples, test_samples, data_bytes = _collect_dataset(c, kind, emit)

    size = int(c.get("size", 96) or 96)
    seconds = float(c.get("max_duration", c.get("seconds", 3)) or 3)
    channels = int(c.get("channels", 3 if kind == "image" else 1) or (3 if kind == "image" else 1))
    sample_rate = int(c.get("sample_rate", 16000) or 16000)
    arch = c.get("arch") or ("tiny_cnn" if kind == "image" else "audio_cnn")
    init_mode = c.get("init_mode") or "scratch"
    loss_fn = c.get("loss_fn") or "cross_entropy"
    opt_name = c.get("optimizer") or "adamw"
    grad_accum = max(1, int(c.get("grad_accum", 1) or 1))
    use_amp = bool(c.get("mixed_precision", False)) and device == "cuda"
    aug = _extract_aug(c, kind)
    preprocess = _extract_preprocess(c, kind)

    out_dir = Path(c["out"])
    ck_dir = out_dir / "checkpoints"
    model = network(kind, len(labels), arch=arch, in_channels=channels, init_mode=init_mode).to(device)

    prior = None
    if c.get("resume") and (out_dir / "classifier.pt").is_file():
        prior = torch.load(out_dir / "classifier.pt", map_location="cpu", weights_only=True)
        if prior["labels"] != labels:
            raise ValueError("تغيرت فئات البيانات")
        model.load_state_dict(prior["weights"])
    elif init_mode == "local" and c.get("local_weights") and Path(c["local_weights"]).is_file():
        src = torch.load(c["local_weights"], map_location="cpu", weights_only=True)
        sd = src.get("weights", src) if isinstance(src, dict) else src
        own = model.state_dict()
        compatible = {k: v for k, v in sd.items() if k in own and own[k].shape == v.shape}
        own.update(compatible)
        model.load_state_dict(own)
        emit("log", msg=f"Loaded {len(compatible)}/{len(own)} tensors from local checkpoint")

    lr = float(c.get("lr", 0.001))
    opt = _build_optimizer(opt_name, model.parameters(), lr)
    prior_state = snapshots.state_for(prior, str(out_dir)) if c.get("resume") else None
    if prior and prior.get("opt_sd"):
        try:
            opt.load_state_dict(prior["opt_sd"])
        except Exception:
            pass
    elif prior_state and prior_state.get("opt_sd"):
        try:
            opt.load_state_dict(prior_state["opt_sd"])
        except Exception:
            pass
    scaler = torch.amp.GradScaler("cuda") if use_amp else None
    if prior_state and prior_state.get("scaler") and scaler is not None:
        try:
            scaler.load_state_dict(prior_state["scaler"])
        except Exception:
            pass

    params = sum(p.numel() for p in model.parameters())
    trainable_params = sum(p.numel() for p in model.parameters() if p.requires_grad)

    def collate_train(batch):
        xs = [
            sample(p, kind, size, seconds, channels=channels, sample_rate=sample_rate, arch=arch, aug=aug, preprocess=preprocess, offset_sec=off)
            for p, off, _ in batch
        ]
        return torch.stack(xs), torch.tensor([i for _, _, i in batch], dtype=torch.long)

    def collate_eval(batch):
        xs = [
            sample(p, kind, size, seconds, channels=channels, sample_rate=sample_rate, arch=arch, aug=None, preprocess=preprocess, offset_sec=off)
            for p, off, _ in batch
        ]
        return torch.stack(xs), torch.tensor([i for _, _, i in batch], dtype=torch.long)

    bs = max(1, int(c.get("batch", 8)))
    epochs = max(1, int(c.get("epochs", 8)))
    data_seed = int((prior_state or {}).get("data_seed") or c.get("data_seed") or 41)
    val_loader = torch.utils.data.DataLoader(val_samples, batch_size=bs, shuffle=False, collate_fn=collate_eval)
    test_loader = torch.utils.data.DataLoader(test_samples, batch_size=bs, shuffle=False, collate_fn=collate_eval)

    def make_loader(epoch_idx):
        generator = torch.Generator()
        generator.manual_seed(data_seed + int(epoch_idx))
        return torch.utils.data.DataLoader(
            train_samples, batch_size=bs, shuffle=True, collate_fn=collate_train, generator=generator
        )

    loader = make_loader(0)
    total = epochs * max(1, len(loader))
    sched = build_scheduler(opt, c, total)
    step = int(prior.get("step", 0)) if prior and c.get("resume") else 0
    start_epoch = 0
    start_batch = 0
    if prior and c.get("resume"):
        saved_epoch = int(prior.get("epoch", 0) or 0)
        start_epoch = max(0, saved_epoch - 1)
    if prior_state and c.get("resume"):
        step = int(prior_state.get("step", step) or step)
        start_epoch = int(prior_state.get("epoch", start_epoch) or 0)
        start_batch = int(prior_state.get("batch_index", 0) or 0)
        if prior_state.get("sched_sd"):
            try:
                sched.load_state_dict(prior_state["sched_sd"])
            except Exception:
                pass
        if prior_state.get("rng"):
            restore_rng(prior_state["rng"])
    if step >= total and not c.get("continuous"):
        step = 0
        start_epoch = 0
        start_batch = 0
    first_step = step
    best_loss = prior.get("best_loss") if prior and c.get("resume") else None
    best_val_loss = prior.get("best_val_loss") if prior and c.get("resume") else None
    best_step = int(prior.get("best_step", 0)) if prior and c.get("resume") else 0
    if prior_state and c.get("resume"):
        best_loss = prior_state.get("best_loss", best_loss)
        best_val_loss = prior_state.get("best_val_loss", best_val_loss)
        best_step = int(prior_state.get("best_step", best_step) or 0)
    series = _load_history(out_dir) if c.get("resume") else []
    last_ckpt_step = int(prior.get("step", 0)) if prior and c.get("resume") else 0
    last_ckpt_name = "classifier.pt" if prior and c.get("resume") else None

    patience = max(0, int(c.get("early_stopping_patience", 0) or 0))
    min_delta = float(c.get("early_stopping_min_delta", 0.001) or 0.001)
    max_ckpts = max(1, int(c.get("max_checkpoints", 3) or 3))
    ckpt_steps = max(0, int(c.get("checkpoint_steps", 0) or 0))
    bad_evals = int((prior_state or {}).get("bad_evals", 0) or 0) if c.get("resume") else 0
    early_stopped = False
    paused_total = 0.0
    grad_norm_val = 0.0

    start_time = time.time()
    samples_seen = 0
    stop_flag = out_dir / ".stop"
    pause_flag = out_dir / ".paused"
    save_flag = out_dir / ".save"

    def evaluate_loader(target_loader):
        model.eval()
        total_loss, count = 0.0, 0
        y_true, y_pred = [], []
        with torch.inference_mode():
            for vx, vy in target_loader:
                vx, vy = vx.to(device), vy.to(device)
                logits = model(vx)
                total_loss += compute_loss(logits, vy, loss_fn).item() * int(vy.numel())
                preds = logits.argmax(1)
                y_true.extend(vy.detach().cpu().tolist())
                y_pred.extend(preds.detach().cpu().tolist())
                count += int(vy.numel())
        model.train()
        if not count:
            return None, None
        m = _classification_metrics(y_true, y_pred, labels)
        return total_loss / count, m

    last_eval_report = None

    def save_now(tag="classifier.pt", snapshot=False, is_best=False, eval_report=None):
        nonlocal last_ckpt_step, last_ckpt_name
        payload = dict(
            labels=labels,
            kind=kind,
            arch=arch,
            channels=channels,
            size=size,
            seconds=seconds,
            sample_rate=sample_rate,
            preprocess=preprocess,
            language=c.get("language"),
            dialect=c.get("dialect"),
            weights=model.state_dict(),
            opt_sd=opt.state_dict(),
            sched_sd=sched.state_dict(),
            step=step,
            epoch=epoch + 1,
            batch_index=batch_index,
            best_loss=best_loss,
            best_val_loss=best_val_loss,
            best_step=best_step,
            bad_evals=bad_evals,
            lr=float(opt.param_groups[0]["lr"]),
            eval_report=eval_report or last_eval_report,
        )
        payload["train_state"] = pack_state(
            kind=kind,
            step=step,
            epoch=epoch,
            batch_index=batch_index,
            total=total,
            data_seed=data_seed,
            opt_sd=opt.state_dict(),
            sched_sd=sched.state_dict(),
            scaler=scaler.state_dict() if scaler is not None else None,
            lr=float(opt.param_groups[0]["lr"]),
            best_loss=best_loss,
            best_val_loss=best_val_loss,
            best_step=best_step,
            bad_evals=bad_evals,
        )
        save_train_state(str(out_dir), payload["train_state"])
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
        meta = dict(
            kind=kind,
            method=kind,
            arch=arch,
            channels=channels,
            size=size,
            seconds=seconds,
            sample_rate=sample_rate,
            labels=labels,
            step=step,
            best_val_loss=best_val_loss,
            eval_report=eval_report or last_eval_report,
        )
        (out_dir / "meta.json").write_text(json.dumps(meta, ensure_ascii=False), encoding="utf8")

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

    epoch = start_epoch
    batch_index = start_batch
    opt.zero_grad()
    accum_counter = 0

    while epoch < epochs or c.get("continuous"):
        loader = make_loader(epoch)
        model.train()
        for idx, (x, y) in enumerate(loader):
            if idx < (start_batch if epoch == start_epoch else 0):
                continue
            if pause_flag.is_file() and not stop_flag.exists():
                t0 = time.time()
                while pause_flag.is_file() and not stop_flag.exists():
                    time.sleep(0.25)
                paused_total += time.time() - t0

            x, y = x.to(device), y.to(device)
            if use_amp and scaler is not None:
                with torch.amp.autocast("cuda"):
                    logits = model(x)
                    loss = compute_loss(logits, y, loss_fn)
                scaler.scale(loss / grad_accum).backward()
            else:
                logits = model(x)
                loss = compute_loss(logits, y, loss_fn)
                (loss / grad_accum).backward()

            accum_counter += 1
            is_epoch_end = idx == len(loader) - 1
            if accum_counter >= grad_accum or is_epoch_end or stop_flag.exists():
                if use_amp and scaler is not None:
                    scaler.unscale_(opt)
                    gn = torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
                    scaler.step(opt)
                    scaler.update()
                else:
                    gn = torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
                    opt.step()
                sched.step()
                opt.zero_grad()
                accum_counter = 0
                try:
                    grad_norm_val = float(gn.item() if hasattr(gn, "item") else gn)
                except Exception:
                    grad_norm_val = 0.0

            step += 1
            batch_index = idx + 1
            samples_seen += int(y.numel())
            loss_val = round(loss.item(), 4)
            if best_loss is None or loss_val < best_loss:
                best_loss = loss_val
                if best_val_loss is None:
                    best_step = step

            val_loss, val_acc, val_f1 = None, None, None
            new_best = False
            if is_epoch_end or step == total or stop_flag.exists():
                vl, vm = evaluate_loader(val_loader)
                if vl is not None and vm is not None:
                    val_loss = round(vl, 4)
                    val_acc = vm["accuracy"]
                    val_f1 = vm["f1"]
                    last_eval_report = vm
                    if best_val_loss is None or val_loss < best_val_loss - min_delta:
                        best_val_loss = val_loss
                        best_step = step
                        bad_evals = 0
                        new_best = True
                    else:
                        bad_evals += 1
                        if patience > 0 and bad_evals >= patience:
                            early_stopped = True

            elapsed = max(0.001, time.time() - start_time - paused_total)
            done_steps = max(1, step - first_step)
            eta = round(elapsed / done_steps * max(0, total - step)) if not c.get("continuous") else 0
            cur_lr = float(opt.param_groups[0]["lr"])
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
                "grad_norm": round(grad_norm_val, 4),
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
                "grad_norm": round(grad_norm_val, 4),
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
                "arch": arch,
                **sys_m,
            }
            if val_loss is not None:
                extra["val_loss"] = val_loss
                extra["val_acc"] = val_acc
                extra["val_f1"] = val_f1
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
        epoch += 1
        start_batch = 0
        batch_index = 0

    final_vl, final_vm = evaluate_loader(test_loader)
    if final_vl is not None and final_vm is not None:
        last_eval_report = final_vm
        emit(
            "eval",
            loss=round(final_vl, 4),
            ppl=round(math.exp(min(final_vl, 20)), 2),
            val_acc=final_vm["accuracy"],
            accuracy=final_vm["accuracy"],
            precision=final_vm["precision"],
            recall=final_vm["recall"],
            f1=final_vm["f1"],
            per_class=final_vm["per_class"],
            confusion_matrix=final_vm["confusion_matrix"],
            labels=final_vm["labels"],
        )
    save_now("classifier.pt", snapshot=False, is_best=False, eval_report=last_eval_report)


def predict(folder, filename, device):
    best_path = Path(folder) / "best_classifier.pt"
    target = best_path if best_path.is_file() else (Path(folder) / "classifier.pt")
    info = torch.load(target, map_location="cpu", weights_only=True)
    kind = info["kind"]
    arch = info.get("arch") or ("tiny_cnn" if kind == "image" else "audio_cnn")
    channels = info.get("channels", 3 if kind == "image" else 1)
    sample_rate = info.get("sample_rate", 16000)
    preprocess = info.get("preprocess")
    model = network(kind, len(info["labels"]), arch=arch, in_channels=channels, init_mode="scratch")
    model.load_state_dict(info["weights"])
    x = sample(
        filename,
        kind,
        info["size"],
        info["seconds"],
        channels=channels,
        sample_rate=sample_rate,
        arch=arch,
        aug=None,
        preprocess=preprocess,
    )
    with torch.inference_mode():
        scores = model.to(device).eval()(x.unsqueeze(0).to(device)).softmax(1)[0]
    return sorted(zip(info["labels"], scores.tolist()), key=lambda pair: -pair[1])


def predict_audio_b64(folder, wav_b64, device):
    raw = wav_b64.split(",", 1)[1] if "," in wav_b64 else wav_b64
    data = base64.b64decode(raw)
    fd, tmp_path = tempfile.mkstemp(suffix=".wav")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        return predict(folder, tmp_path, device)
    finally:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
