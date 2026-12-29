"""Scratch architecture contract. Missing fields reproduce the original GPT."""
import json
import math
from pathlib import Path

SPEC = json.loads(Path(__file__).with_suffix(".json").read_text(encoding="utf8"))
FIELDS = SPEC["fields"]


def resolve(config):
    a = dict(SPEC["defaults"])
    for key, field in FIELDS.items():
        if key in config:
            a[key] = config[key]
        elif "default" in field:
            a[key] = field["default"]
        if key not in a:
            continue
        x = a[key]
        kind = field["type"]
        if kind == "boolean":
            valid = type(x) is bool
        elif kind == "string":
            valid = x in field["enum"]
        else:
            valid = (type(x) in (int, float) and math.isfinite(x)
                     and (kind != "integer" or (int(x) == x and x <= field["maximum"]))
                     and x >= field.get("minimum", 0)
                     and x > field.get("exclusiveMinimum", -1)
                     and x < field.get("exclusiveMaximum", math.inf))
            if valid and kind == "integer":
                a[key] = int(x)
        if not valid:
            raise ValueError(f"Invalid {key} ({kind})")
    if a["validationRatio"]+a["testRatio"]>=1:
        raise ValueError("Validation + test must be below 1")
    h, n = a["hidden"], a["heads"]
    if "headDim" not in a and h % n:
        raise ValueError("Set headDim explicitly or use hidden divisible by heads")
    a.setdefault("headDim", h // n)
    if a["position"] == "rope" and a["headDim"] % 2:
        raise ValueError("RoPE requires an even headDim")
    mode = a["attention"]
    kv = a.setdefault("kvHeads", 1 if mode == "mqa" else n)
    if ((mode == "mha" and kv != n) or (mode == "mqa" and kv != 1)
            or (mode == "gqa" and (kv >= n or n % kv))):
        raise ValueError("kvHeads must equal heads for MHA, be 1 for MQA, or be a smaller divisor of heads for GQA")
    a.setdefault("intermediate", SPEC["ffnMultiplier"] * h)
    enc = a["encoding"]
    v = a.setdefault("vocabSize", SPEC["vocab"][enc])
    if not SPEC["minVocab"][enc] <= v <= (256 if enc == "bytes" else SPEC["maxVocab"]):
        raise ValueError(f"Invalid vocabSize for {enc}")
    return a


def checkpoint_config(ck):
    dims = dict(zip(("layers", "hidden", "heads", "ctx"), ck["cfg"], strict=True))
    a = ck.get("architecture") or {"encoding": "bpe" if ck.get("tokenizer") else "bytes"}
    return resolve({**a, **dims})


def budget(c, vocab=None):
    a = resolve(c)
    h, t, l = a["hidden"], a["ctx"], a["layers"]
    v = vocab or a["vocabSize"]
    q, kv = a["heads"] * a["headDim"], a["kvHeads"] * a["headDim"]
    f = a["intermediate"]
    up = f * (2 if a["activation"] == "swiglu" else 1)
    b = int(a["bias"])
    norm = h * (1 + int(a["norm"] == "layernorm" and b))
    block = (h+b)*(q+2*kv+up) + h*(q+f+2*b) + 2*norm
    params = h*v*(2-int(a["tieWeights"])) + h*t*(a["position"] == "absolute") + l*block + norm
    retained = 1 if a["gradient_checkpointing"] else l
    item = 4 if a["precision"] == "fp32" else 2
    per_item = t * (4*l*h + retained*item*(6*h+4*q+2*up+2*a["heads"]*t) + v*12)
    return params, per_item
