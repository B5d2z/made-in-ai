import base64
import hashlib
import importlib.util
import io
import math
import random
import shutil
import subprocess
import wave
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image, ImageEnhance, ImageOps
from image_input import open_image

IMAGE_SUFFIXES = (".png", ".jpeg", ".jpg", ".webp", ".bmp")
AUDIO_BASE_SUFFIXES = (".wav", ".flac", ".ogg")
AUDIO_FFMPEG_SUFFIXES = (".mp3", ".m4a", ".aac", ".webm")


def has_ffmpeg():
    return shutil.which("ffmpeg") is not None


def has_torchvision():
    return importlib.util.find_spec("torchvision") is not None


def audio_suffixes():
    return AUDIO_BASE_SUFFIXES + (AUDIO_FFMPEG_SUFFIXES if has_ffmpeg() else ())


def media_capabilities():
    return {
        "torchvision": has_torchvision(),
        "ffmpeg": has_ffmpeg(),
        "cuda": bool(torch.cuda.is_available()),
        "image_formats": list(IMAGE_SUFFIXES),
        "audio_formats": list(audio_suffixes()),
    }


def _file_sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            chunk = f.read(65536)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def _pil_to_data_url(im):
    buf = io.BytesIO()
    im.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def _wav_to_data_url(signal, sample_rate):
    arr = signal.detach().cpu().numpy()
    if arr.ndim == 1:
        arr = arr[None, :]
    channels = arr.shape[0]
    interleaved = np.clip(arr.T, -1.0, 1.0)
    pcm = (interleaved * 32767.0).astype(np.int16).tobytes()
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(channels)
        wf.setsampwidth(2)
        wf.setframerate(int(sample_rate))
        wf.writeframes(pcm)
    return "data:audio/wav;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def load_image_pil(filename, size, channels=3):
    with open_image(filename) as im:
        im = ImageOps.exif_transpose(im)
        mode = "L" if int(channels) == 1 else "RGB"
        converted = im.convert(mode)
        fitted = ImageOps.fit(converted, (int(size), int(size)))
        return fitted


def augment_image_pil(im, size, channels=3, aug=None):
    if not aug:
        return im
    size = int(size)
    out = im.copy()
    if aug.get("hFlip") and random.random() < 0.5:
        out = ImageOps.mirror(out)
    if aug.get("vFlip") and random.random() < 0.5:
        out = ImageOps.flip(out)
    rot = float(aug.get("rotate", 0) or 0)
    if rot > 0:
        angle = random.uniform(-rot, rot)
        out = out.rotate(angle, resample=Image.BILINEAR, fillcolor=0)
    crop = float(aug.get("crop", 0) or 0)
    if crop > 0:
        frac = max(0.55, 1.0 - (min(100.0, crop) / 100.0) * 0.4)
        scale = random.uniform(frac, 1.0)
        w, h = out.size
        nw, nh = max(8, int(w * scale)), max(8, int(h * scale))
        left = random.randint(0, max(0, w - nw))
        top = random.randint(0, max(0, h - nh))
        out = out.crop((left, top, left + nw, top + nh)).resize((size, size), Image.BILINEAR)
    rz = float(aug.get("resizeJitter", 0) or 0)
    if rz > 0:
        delta = (min(100.0, rz) / 100.0) * 0.35
        scale = random.uniform(max(0.5, 1.0 - delta), 1.0 + delta)
        mid = max(16, int(size * scale))
        out = out.resize((mid, mid), Image.BILINEAR).resize((size, size), Image.BILINEAR)
    bright = float(aug.get("brightness", 0) or 0)
    if bright > 0:
        delta = (min(100.0, bright) / 100.0) * 0.45
        out = ImageEnhance.Brightness(out).enhance(random.uniform(max(0.2, 1.0 - delta), 1.0 + delta))
    contrast = float(aug.get("contrast", 0) or 0)
    if contrast > 0:
        delta = (min(100.0, contrast) / 100.0) * 0.45
        out = ImageEnhance.Contrast(out).enhance(random.uniform(max(0.2, 1.0 - delta), 1.0 + delta))
    noise = float(aug.get("noise", 0) or 0)
    if noise > 0:
        arr = np.array(out, dtype=np.float32)
        std = (min(100.0, noise) / 100.0) * 28.0
        arr = np.clip(arr + np.random.normal(0.0, std, arr.shape), 0.0, 255.0).astype(np.uint8)
        out = Image.fromarray(arr, mode="L" if int(channels) == 1 else "RGB")
    if out.size != (size, size):
        out = out.resize((size, size), Image.BILINEAR)
    return out


def pil_to_tensor(im, channels=3):
    arr = np.array(im, dtype=np.float32) / 255.0
    if int(channels) == 1:
        if arr.ndim == 3:
            arr = arr.mean(axis=2)
        return torch.from_numpy(arr)[None, :, :]
    if arr.ndim == 2:
        arr = np.stack([arr, arr, arr], axis=2)
    return torch.from_numpy(arr).permute(2, 0, 1)


def preview_image_aug(filename, size=96, channels=3, aug=None):
    orig = load_image_pil(filename, size, channels)
    aug_im = augment_image_pil(orig, size, channels, aug or {})
    return {
        "original": _pil_to_data_url(orig),
        "augmented": _pil_to_data_url(aug_im),
        "size": int(size),
        "channels": int(channels),
    }


def _decode_with_ffmpeg(filename, target_sr, channels, max_seconds=None):
    ff = shutil.which("ffmpeg")
    if not ff:
        raise ValueError("ffmpeg غير متوفر لفك هذا التنسيق الصوتي")
    cmd = [ff, "-v", "error", "-i", str(filename)]
    if max_seconds is not None and max_seconds > 0:
        cmd += ["-t", str(float(max_seconds))]
    cmd += ["-f", "f32le", "-ac", str(int(channels)), "-ar", str(int(target_sr)), "pipe:1"]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30)
    if proc.returncode != 0 or not proc.stdout:
        err = proc.stderr.decode("utf-8", errors="replace").strip()
        raise ValueError(err or "تعذر فك الملف الصوتي عبر ffmpeg")
    raw = np.frombuffer(proc.stdout, dtype=np.float32)
    frames = len(raw) // int(channels)
    if frames <= 0:
        raise ValueError("ملف صوتي فارغ")
    arr = raw[: frames * int(channels)].reshape(frames, int(channels)).T.copy()
    return torch.from_numpy(arr), int(target_sr), frames / float(target_sr)


def load_audio_waveform(filename, target_sr=16000, channels=1, max_seconds=None):
    target_sr = int(target_sr)
    channels = 2 if int(channels) == 2 else 1
    try:
        import soundfile as sf
        with sf.SoundFile(str(filename)) as audio:
            orig_sr = int(audio.samplerate)
            if orig_sr <= 0:
                raise ValueError("Invalid sample rate")
            total_frames = len(audio)
            duration = total_frames / float(orig_sr)
            read_frames = int(orig_sr * float(max_seconds)) if max_seconds is not None and max_seconds > 0 else -1
            values = audio.read(read_frames, dtype="float32", always_2d=True)
            if values.size == 0:
                raise ValueError("Empty audio file")
            sig = torch.from_numpy(values.T.copy())
            if channels == 1:
                sig = sig.mean(dim=0, keepdim=True)
            elif sig.shape[0] == 1:
                sig = sig.repeat(2, 1)
            elif sig.shape[0] > 2:
                sig = sig[:2]
            if orig_sr != target_sr:
                new_len = max(1, round(sig.shape[1] * target_sr / float(orig_sr)))
                sig = F.interpolate(sig.unsqueeze(0), size=new_len, mode="linear", align_corners=False).squeeze(0)
            return sig, orig_sr, duration
    except Exception:
        return _decode_with_ffmpeg(filename, target_sr, channels, max_seconds=max_seconds)


def preprocess_audio(sig, sr, opts=None):
    if not opts:
        return sig
    out = sig.clone()
    if opts.get("denoise") and out.shape[1] >= 512:
        win = torch.hann_window(512, device=out.device, dtype=out.dtype)
        cleaned = []
        for ch in range(out.shape[0]):
            stft = torch.stft(out[ch], 512, 160, window=win, return_complex=True)
            mag = stft.abs()
            noise_floor = torch.quantile(mag, 0.15, dim=-1, keepdim=True)
            mask = torch.clamp((mag - 1.35 * noise_floor) / (mag + 1e-6), 0.08, 1.0)
            rec = torch.istft(stft * mask, 512, 160, window=win, length=out.shape[1])
            cleaned.append(rec)
        out = torch.stack(cleaned, dim=0)
    if opts.get("normalize"):
        rms = float(torch.sqrt(torch.mean(out * out) + 1e-12).item())
        if rms > 1e-5:
            out = out * (0.1 / rms)
        peak = float(out.abs().max().item())
        if peak > 0.98:
            out = out * (0.98 / peak)
    return out


def augment_audio(sig, sr, aug=None):
    if not aug:
        return sig
    out = sig.clone()
    orig_len = out.shape[1]
    speed = float(aug.get("speed", 0) or 0)
    if speed > 0 and orig_len > 32:
        delta = (min(100.0, speed) / 100.0) * 0.25
        factor = random.uniform(max(0.7, 1.0 - delta), 1.0 + delta)
        new_len = max(16, int(round(orig_len / factor)))
        out = F.interpolate(out.unsqueeze(0), size=new_len, mode="linear", align_corners=False).squeeze(0)
    pitch = float(aug.get("pitch", 0) or 0)
    if pitch > 0 and out.shape[1] >= 512:
        semis = random.uniform(-(min(100.0, pitch) / 100.0) * 4.0, (min(100.0, pitch) / 100.0) * 4.0)
        ratio = 2.0 ** (semis / 12.0)
        win = torch.hann_window(512, device=out.device, dtype=out.dtype)
        shifted = []
        for ch in range(out.shape[0]):
            stft = torch.stft(out[ch], 512, 160, window=win, return_complex=True)
            mag = stft.abs()
            phase = torch.angle(stft)
            nbins = mag.shape[0]
            new_bins = max(8, int(round(nbins * ratio)))
            mag_rs = F.interpolate(mag.T.unsqueeze(1), size=new_bins, mode="linear", align_corners=False).squeeze(1).T
            if new_bins >= nbins:
                mag_new = mag_rs[:nbins]
            else:
                mag_new = F.pad(mag_rs, (0, 0, 0, nbins - new_bins))
            rec = torch.istft(torch.polar(mag_new, phase), 512, 160, window=win, length=out.shape[1])
            shifted.append(rec)
        out = torch.stack(shifted, dim=0)
    gain = float(aug.get("gain", 0) or 0)
    if gain > 0:
        db = random.uniform(-(min(100.0, gain) / 100.0) * 12.0, (min(100.0, gain) / 100.0) * 12.0)
        out = torch.clamp(out * (10.0 ** (db / 20.0)), -1.0, 1.0)
    tshift = float(aug.get("timeShift", 0) or 0)
    if tshift > 0 and out.shape[1] > 16:
        max_shift = int(out.shape[1] * (min(100.0, tshift) / 100.0) * 0.4)
        if max_shift > 0:
            shift = random.randint(-max_shift, max_shift)
            out = torch.roll(out, shifts=shift, dims=1)
    noise = float(aug.get("noise", 0) or 0)
    if noise > 0:
        rms = float(torch.sqrt(torch.mean(out * out) + 1e-12).item())
        std = (min(100.0, noise) / 100.0) * 0.08 * max(rms, 0.02)
        out = torch.clamp(out + torch.randn_like(out) * std, -1.0, 1.0)
    return out


def pad_or_trim_audio(sig, target_len):
    cur = sig.shape[1]
    if cur == target_len:
        return sig
    if cur > target_len:
        return sig[:, :target_len]
    return F.pad(sig, (0, target_len - cur))


def audio_to_spectrogram(sig, size=96):
    specs = []
    n_fft = 512 if sig.shape[1] >= 512 else max(32, 2 ** int(math.floor(math.log2(max(32, sig.shape[1])))))
    hop = max(16, n_fft // 4)
    win = torch.hann_window(n_fft, device=sig.device, dtype=sig.dtype)
    for ch in range(sig.shape[0]):
        s = sig[ch]
        if s.numel() < n_fft:
            s = F.pad(s, (0, n_fft - s.numel()))
        stft = torch.stft(s, n_fft, hop, window=win, return_complex=True).abs().log1p()
        resized = F.interpolate(stft[None, None], size=(int(size), int(size)), mode="bilinear", align_corners=False)[0, 0]
        specs.append(resized)
    return torch.stack(specs, dim=0)


def _spectrogram_to_png_data_url(spec_2d, width=360, height=140):
    arr = spec_2d.detach().cpu().numpy()
    arr = np.flipud(arr)
    lo = float(arr.min())
    hi = float(arr.max())
    norm = (arr - lo) / max(hi - lo, 1e-6)
    r = np.clip(norm * 1.45 - 0.15, 0.0, 1.0)
    g = np.clip(norm * 1.1 - 0.25, 0.0, 1.0)
    b = np.clip(0.18 + np.sin(norm * math.pi) * 0.78, 0.0, 1.0)
    rgb = np.stack([r, g, b], axis=2)
    im = Image.fromarray((rgb * 255.0).astype(np.uint8), mode="RGB").resize((width, height), Image.BILINEAR)
    return _pil_to_data_url(im)


def _waveform_peaks(sig, bins=160):
    mono = sig.mean(dim=0).detach().cpu().numpy()
    if mono.size == 0:
        return [0.0] * bins
    chunks = np.array_split(np.abs(mono), bins)
    return [round(float(c.max()) if c.size else 0.0, 4) for c in chunks]


def inspect_audio_sample(filename, sample_rate=16000, channels=1, max_seconds=10.0, preprocess=None, aug=None):
    sig, orig_sr, duration = load_audio_waveform(filename, target_sr=sample_rate, channels=channels, max_seconds=max_seconds)
    rms = float(torch.sqrt(torch.mean(sig * sig) + 1e-12).item())
    peak = float(sig.abs().max().item())
    spec = audio_to_spectrogram(sig, size=96)[0]
    res = {
        "file": str(filename),
        "name": Path(filename).name,
        "origSampleRate": orig_sr,
        "sampleRate": int(sample_rate),
        "channels": int(sig.shape[0]),
        "duration": round(duration, 3),
        "rms": round(rms, 5),
        "peak": round(peak, 4),
        "isSilent": rms < 1e-4,
        "waveform": _waveform_peaks(sig),
        "spectrogram": _spectrogram_to_png_data_url(spec),
        "audioUrl": _wav_to_data_url(sig, sample_rate),
    }
    if preprocess or aug:
        proc = preprocess_audio(sig, sample_rate, preprocess or {})
        proc = augment_audio(proc, sample_rate, aug or {})
        proc_spec = audio_to_spectrogram(proc, size=96)[0]
        res["processed"] = {
            "waveform": _waveform_peaks(proc),
            "spectrogram": _spectrogram_to_png_data_url(proc_spec),
            "audioUrl": _wav_to_data_url(proc, sample_rate),
            "duration": round(proc.shape[1] / float(sample_rate), 3),
        }
    return res


def inspect_image_dataset(folder, max_previews_per_class=4):
    root = Path(folder)
    if not root.is_dir():
        raise ValueError("مجلد البيانات غير موجود")
    classes = []
    corrupted = []
    duplicates = []
    seen_hashes = {}
    total_files = 0
    total_bytes = 0
    widths, heights = [], []

    for sub in sorted(root.iterdir()):
        if not sub.is_dir():
            continue
        files = [p for p in sorted(sub.iterdir()) if p.is_file() and p.suffix.lower() in IMAGE_SUFFIXES]
        if not files:
            continue
        valid_count = 0
        previews = []
        sample_files = []
        for p in files:
            total_files += 1
            try:
                total_bytes += p.stat().st_size
            except OSError:
                pass
            try:
                digest = _file_sha256(p)
                if digest in seen_hashes:
                    duplicates.append({"file": str(p), "duplicateOf": seen_hashes[digest], "class": sub.name})
                else:
                    seen_hashes[digest] = str(p)
                with open_image(p) as im:
                    im.load()
                    w, h = im.size
                    widths.append(w)
                    heights.append(h)
                    valid_count += 1
                    if len(sample_files) < 12:
                        sample_files.append(str(p))
                    if len(previews) < max_previews_per_class:
                        thumb = ImageOps.fit(ImageOps.exif_transpose(im).convert("RGB"), (96, 96))
                        previews.append({"file": str(p), "name": p.name, "width": w, "height": h, "dataUrl": _pil_to_data_url(thumb)})
            except Exception as exc:
                corrupted.append({"file": str(p), "class": sub.name, "error": str(exc)[:120]})
        classes.append({
            "name": sub.name,
            "count": valid_count,
            "total": len(files),
            "previews": previews,
            "samples": sample_files,
        })

    return {
        "folder": str(root),
        "classes": classes,
        "totalFiles": total_files,
        "validFiles": sum(c["count"] for c in classes),
        "corrupted": corrupted,
        "duplicates": duplicates,
        "totalBytes": total_bytes,
        "minSize": [min(widths), min(heights)] if widths else None,
        "maxSize": [max(widths), max(heights)] if widths else None,
    }


def inspect_audio_dataset(folder, min_duration=0.0, max_duration=30.0, sample_rate=16000, max_samples_per_class=4):
    root = Path(folder)
    if not root.is_dir():
        raise ValueError("مجلد البيانات غير موجود")
    suffixes = audio_suffixes()
    classes = []
    corrupted = []
    silent = []
    duplicates = []
    seen_hashes = {}
    durations = []
    too_short = 0
    too_long = 0
    total_files = 0
    total_bytes = 0

    for sub in sorted(root.iterdir()):
        if not sub.is_dir():
            continue
        files = [p for p in sorted(sub.iterdir()) if p.is_file() and p.suffix.lower() in suffixes]
        if not files:
            continue
        valid_count = 0
        class_duration = 0.0
        samples = []
        for p in files:
            total_files += 1
            try:
                total_bytes += p.stat().st_size
            except OSError:
                pass
            try:
                digest = _file_sha256(p)
                if digest in seen_hashes:
                    duplicates.append({"file": str(p), "duplicateOf": seen_hashes[digest], "class": sub.name})
                else:
                    seen_hashes[digest] = str(p)
                sig, orig_sr, dur = load_audio_waveform(p, target_sr=sample_rate, channels=1, max_seconds=max(5.0, float(max_duration)))
                rms = float(torch.sqrt(torch.mean(sig * sig) + 1e-12).item())
                is_silent = rms < 1e-4
                if is_silent:
                    silent.append({"file": str(p), "class": sub.name, "duration": round(dur, 2), "rms": round(rms, 6)})
                if min_duration and dur < float(min_duration):
                    too_short += 1
                if max_duration and dur > float(max_duration):
                    too_long += 1
                durations.append(dur)
                class_duration += dur
                valid_count += 1
                if len(samples) < max_samples_per_class:
                    samples.append({
                        "file": str(p),
                        "name": p.name,
                        "duration": round(dur, 2),
                        "sampleRate": orig_sr,
                        "isSilent": is_silent,
                    })
            except Exception as exc:
                corrupted.append({"file": str(p), "class": sub.name, "error": str(exc)[:120]})
        classes.append({
            "name": sub.name,
            "count": valid_count,
            "total": len(files),
            "durationSec": round(class_duration, 2),
            "samples": samples,
        })

    return {
        "folder": str(root),
        "classes": classes,
        "totalFiles": total_files,
        "validFiles": sum(c["count"] for c in classes),
        "corrupted": corrupted,
        "silent": silent,
        "duplicates": duplicates,
        "totalBytes": total_bytes,
        "totalDurationSec": round(sum(durations), 2),
        "minDuration": round(min(durations), 2) if durations else 0.0,
        "maxDuration": round(max(durations), 2) if durations else 0.0,
        "avgDuration": round(sum(durations) / len(durations), 2) if durations else 0.0,
        "tooShort": too_short,
        "tooLong": too_long,
        "supportedFormats": list(suffixes),
        "ffmpegAvailable": has_ffmpeg(),
    }
