import json
import os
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
    return nn.Sequential(nn.Conv2d(3 if kind == "image" else 1, 16, 5, 2, 2), nn.ReLU(),
                         nn.MaxPool2d(2), nn.Conv2d(16, 32, 3, padding=1), nn.ReLU(),
                         nn.AdaptiveAvgPool2d((4, 4)), nn.Flatten(), nn.Linear(512, classes))


def train(c, device, update_fn, emit, check_cancel=lambda c: None):
    kind = c["method"]
    suffixes = (".png", ".jpeg", ".jpg", ".webp", ".bmp") if kind == "image" else (".wav", ".flac", ".ogg")
    groups = []
    for folder in sorted(Path(c["data"][0]).iterdir()):
        if folder.is_dir():
            files = [p for p in folder.iterdir() if p.is_file() and p.suffix.lower() in suffixes]
            if files:
                groups.append((folder.name, files))
    if len(groups) < 2:
        raise ValueError("ضع ملفات كل فئة في مجلد فرعي منفصل. تحتاج إلى فئتين على الأقل.")
    labels = [name for name, _ in groups]
    samples = [(p, i) for i, (_, files) in enumerate(groups) for p in files]
    size, seconds = int(c.get("size", 96)), int(c.get("seconds", 3))
    model = network(kind, len(labels)).to(device)
    if c.get("resume"):
        prior = torch.load(Path(c["out"]) / "classifier.pt", map_location="cpu", weights_only=True)
        if prior["labels"] != labels: raise ValueError("تغيرت فئات البيانات")
        model.load_state_dict(prior["weights"])
    update = update_fn(c, model.parameters(), float(c["lr"]))
    def collate(batch):
        x = torch.stack([sample(p, kind, size, seconds) for p, _ in batch])
        if kind == "image" and c.get("flip") and torch.rand(1).item() < 0.5:
            x = x.flip(-1)
        return x, torch.tensor([i for _, i in batch])
    loader = torch.utils.data.DataLoader(samples, batch_size=c["batch"], shuffle=True, collate_fn=collate)
    step = 0
    epoch = -1
    flag = Path(c["out"]) / ".stop"
    while epoch+1 < c["epochs"] or c.get("continuous"):
        epoch += 1
        for x, y in loader:
            loss = F.cross_entropy(model(x.to(device)), y.to(device))
            update(loss)
            step += 1
            emit("progress", step=step, total=c["epochs"] * len(loader), loss=loss.item(), epoch=epoch+1, phase=kind)
            if flag.exists(): break
        check_cancel(c)
        tmp = Path(c["out"]) / "classifier.tmp"
        torch.save(dict(labels=labels, kind=kind, size=size, seconds=seconds, weights=model.state_dict()), tmp)
        os.replace(tmp, Path(c["out"]) / "classifier.pt")
        if flag.exists(): break
    (Path(c["out"]) / "meta.json").write_text(json.dumps(dict(kind=kind, method=kind, labels=labels)), encoding="utf8")


def predict(folder, filename, device):
    info = torch.load(Path(folder) / "classifier.pt", map_location="cpu", weights_only=True)
    model = network(info["kind"], len(info["labels"]))
    model.load_state_dict(info["weights"])
    x = sample(filename, info["kind"], info["size"], info["seconds"])
    with torch.inference_mode():
        scores = model.to(device).eval()(x.unsqueeze(0).to(device)).softmax(1)[0]
    return sorted(zip(info["labels"], scores.tolist()), key=lambda pair: -pair[1])
