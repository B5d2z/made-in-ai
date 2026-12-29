import os
import random

import numpy as np
import torch


STATE_NAME = "train_state.pt"


def capture_rng():
    state = {
        "python": random.getstate(),
        "numpy": tuple(x.tolist() if isinstance(x, np.ndarray) else x for x in np.random.get_state()),
        "torch": torch.get_rng_state(),
    }
    if torch.cuda.is_available():
        try:
            state["cuda"] = torch.cuda.get_rng_state_all()
        except Exception:
            pass
    return state


def restore_rng(state):
    if not isinstance(state, dict):
        return
    if state.get("python") is not None:
        random.setstate(state["python"])
    if state.get("numpy") is not None:
        np.random.set_state(state["numpy"])
    if state.get("torch") is not None:
        torch.set_rng_state(state["torch"])
    if state.get("cuda") is not None and torch.cuda.is_available():
        try:
            torch.cuda.set_rng_state_all(state["cuda"])
        except Exception:
            pass


def state_path(out):
    return os.path.join(out, STATE_NAME)


def save_train_state(out, payload):
    os.makedirs(out, exist_ok=True)
    path = state_path(out)
    tmp = path + ".tmp"
    torch.save(payload, tmp)
    os.replace(tmp, path)
    return path


def load_train_state(out):
    path = state_path(out)
    if not os.path.isfile(path):
        return None
    try:
        return torch.load(path, map_location="cpu", weights_only=True)
    except Exception:
        return None


def build_scheduler(optimizer, c, total_steps):
    kind = str(c.get("lr_scheduler") or "constant").lower()
    total = max(1, int(total_steps or 1))
    warmup = max(0, int(c.get("warmup_steps", 0) or 0))
    if kind == "linear":
        def fn(step):
            if warmup and step < warmup:
                return float(step + 1) / float(warmup)
            remain = max(1, total - warmup)
            return max(0.0, float(total - step) / float(remain))
        return torch.optim.lr_scheduler.LambdaLR(optimizer, fn)
    if kind == "cosine":
        def fn(step):
            if warmup and step < warmup:
                return float(step + 1) / float(warmup)
            progress = float(step - warmup) / float(max(1, total - warmup))
            progress = min(1.0, max(0.0, progress))
            return float(0.5 * (1.0 + np.cos(np.pi * progress)))
        return torch.optim.lr_scheduler.LambdaLR(optimizer, fn)
    return torch.optim.lr_scheduler.LambdaLR(optimizer, lambda step: min(1.0, (step + 1) / max(1, warmup)))


def tokenizer_signature(tok):
    special = {
        "bos": getattr(tok, "bos_token", None),
        "eos": getattr(tok, "eos_token", None),
        "pad": getattr(tok, "pad_token", None),
        "unk": getattr(tok, "unk_token", None),
        "bos_id": getattr(tok, "bos_token_id", None),
        "eos_id": getattr(tok, "eos_token_id", None),
        "pad_id": getattr(tok, "pad_token_id", None),
        "unk_id": getattr(tok, "unk_token_id", None),
    }
    vocab_size = int(getattr(tok, "vocab_size", 0) or 0)
    length = int(len(tok)) if hasattr(tok, "__len__") else vocab_size
    return {
        "class": tok.__class__.__name__,
        "name": str(getattr(tok, "name_or_path", "") or ""),
        "vocab_size": vocab_size,
        "length": length,
        "special": special,
        "model_max_length": getattr(tok, "model_max_length", None),
    }


TOKENIZER_PROBES = (
    "Hello world",
    "مرحبا بالعالم",
    "MADE IN AI 123",
    "def add(a, b):\n    return a + b",
    "user: ping\nassistant: pong",
)


def encode_ids(tok, text):
    enc = tok(text, add_special_tokens=False)
    ids = enc["input_ids"] if isinstance(enc, dict) else enc.input_ids
    if ids and isinstance(ids[0], list):
        ids = ids[0]
    return list(ids)


def assert_tokenizers_compatible(teacher, student):
    t_sig = tokenizer_signature(teacher)
    s_sig = tokenizer_signature(student)
    if t_sig["vocab_size"] != s_sig["vocab_size"] or t_sig["length"] != s_sig["length"]:
        raise ValueError("المعلّم والطالب لا يشتركان في نفس حجم المفردات.")
    mismatches = []
    for key in ("bos_id", "eos_id", "pad_id", "unk_id"):
        if t_sig["special"].get(key) != s_sig["special"].get(key):
            mismatches.append(key)
    if mismatches:
        raise ValueError("رموز التحكم الخاصة بالمُرمِّز غير متطابقة بين المعلّم والطالب: " + ", ".join(mismatches))
    for probe in TOKENIZER_PROBES:
        t_ids = encode_ids(teacher, probe)
        s_ids = encode_ids(student, probe)
        if t_ids != s_ids:
            raise ValueError("المعلّم والطالب يستخدمان مُرمِّزين مختلفين حتى لو تطابق حجم المفردات.")
    t_vocab = teacher.get_vocab() if hasattr(teacher, "get_vocab") else None
    s_vocab = student.get_vocab() if hasattr(student, "get_vocab") else None
    if isinstance(t_vocab, dict) and isinstance(s_vocab, dict):
        sample_keys = list(TOKENIZER_PROBES) + ["Hello", "مرحبا", "the", "في"]
        for key in sample_keys:
            if key in t_vocab or key in s_vocab:
                if t_vocab.get(key) != s_vocab.get(key):
                    raise ValueError("خريطة المفردات غير متطابقة بين مُرمِّز المعلّم والطالب.")
        if t_vocab != s_vocab:
            raise ValueError("خريطة المفردات غير متطابقة بين مُرمِّز المعلّم والطالب.")
    return {"teacher": t_sig, "student": s_sig}


def pack_state(**kwargs):
    payload = dict(kwargs)
    payload["rng"] = capture_rng()
    return payload
