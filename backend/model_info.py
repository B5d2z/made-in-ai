import json
import os
from pathlib import Path

import torch


def _count_module(module):
    total = 0
    trainable = 0
    rows = []
    for name, param in module.named_parameters():
        n = int(param.numel())
        total += n
        if param.requires_grad:
            trainable += n
        rows.append({
            "name": name,
            "shape": list(param.shape),
            "params": n,
            "trainable": bool(param.requires_grad),
        })
    return total, trainable, rows


def _disk_bytes(folder):
    total = 0
    if not folder or not os.path.isdir(folder):
        return 0
    for root, _, files in os.walk(folder):
        for name in files:
            if name.startswith("."):
                continue
            try:
                total += os.path.getsize(os.path.join(root, name))
            except OSError:
                pass
    return total


def _memory_estimates(params):
    return {
        "fp32": int(params * 4),
        "fp16": int(params * 2),
        "int8": int(params * 1),
        "int4": int(params * 0.5),
    }


def _scratch_estimate(c):
    from architecture import resolve, budget
    a=resolve(c)
    params,_=budget(c)
    h,v=a["hidden"],a["vocabSize"]
    rows=[{"name":"emb","shape":[v,h],"params":v*h,"trainable":True}]
    if a["position"]=="absolute":
        rows.append({"name":"pos","shape":[a["ctx"],h],"params":a["ctx"]*h,"trainable":True})
    if not a["tieWeights"]:
        rows.append({"name":"head","shape":[v,h],"params":v*h,"trainable":True})
    rows.append({"name":"blocks + norm","shape":[a["layers"],h],"params":params-sum(r["params"] for r in rows),"trainable":True})
    return params, params, rows


def _lora_estimate(base_params, rank, hidden_guess=None):
    rank = max(1, int(rank or 16))
    hidden = int(hidden_guess or max(256, int((base_params or 1) ** 0.5)))
    adapter = max(rank * hidden * 8, rank * 1024)
    return adapter


def _media_estimate(c):
    from media_training import network
    kind = c.get("method")
    labels = c.get("class_names") or ["a", "b"]
    classes = max(2, len(labels) if isinstance(labels, list) else 2)
    arch = c.get("arch") or ("tiny_cnn" if kind == "image" else "audio_cnn")
    channels = int(c.get("channels", 3 if kind == "image" else 1) or 1)
    try:
        model = network(kind, classes, arch=arch, in_channels=channels, init_mode="scratch")
        return _count_module(model)
    except Exception:
        size = int(c.get("size", 96) or 96)
        params = max(5000, size * size * channels * 32)
        return params, params, [{"name": arch, "shape": [classes], "params": params, "trainable": True}]


def _detect_estimate(c):
    from detect_training import build_detector
    classes = c.get("class_names") or ["object"]
    n = max(1, len(classes) if isinstance(classes, list) else 1)
    arch = c.get("arch") or "tinydet"
    try:
        model = build_detector(arch, n, pretrained=False)
        return _count_module(model)
    except Exception:
        params = 250000 + n * 128
        return params, params, [{"name": arch, "shape": [n], "params": params, "trainable": True}]


def _load_saved(c, out):
    method = c.get("method")
    out = Path(out) if out else None
    if not out or not out.is_dir():
        return None
    if method in ("scratch", "rl") and (out / "model.pt").is_file():
        ck = torch.load(out / "model.pt", map_location="meta", weights_only=True)
        from trainer import make_gpt
        with torch.device("meta"):
            model = make_gpt()(*ck["cfg"], ck["sd"]["emb.weight"].shape[0], ck.get("architecture"))
        model.load_state_dict(ck["sd"])
        total, trainable, rows = _count_module(model)
        return {
            "source": "checkpoint",
            "estimated": False,
            "params": total,
            "trainable_params": trainable,
            "adapter_params": 0,
            "layers": rows,
            "cfg": ck.get("cfg"),
            "vocab": model.emb.num_embeddings,
            "ctx": ck["cfg"][3] if isinstance(ck.get("cfg"), (list, tuple)) and len(ck["cfg"]) > 3 else c.get("ctx"),
            "tokenizer": (ck.get("architecture") or {}).get("encoding", "BPE") if ck.get("tokenizer") else "byte-level",
        }
    if method in ("image", "audio") and (out / "classifier.pt").is_file():
        ck = torch.load(out / "classifier.pt", map_location="cpu", weights_only=True)
        from media_training import network
        model = network(ck["kind"], len(ck["labels"]), arch=ck.get("arch"), in_channels=ck.get("channels"), init_mode="scratch")
        model.load_state_dict(ck["weights"])
        total, trainable, rows = _count_module(model)
        return {
            "source": "checkpoint",
            "estimated": False,
            "params": total,
            "trainable_params": trainable,
            "adapter_params": 0,
            "layers": rows,
            "classes": ck.get("labels"),
            "arch": ck.get("arch"),
        }
    if method == "detect" and ((out / "best_detector.pt").is_file() or (out / "detector.pt").is_file()):
        path = out / "best_detector.pt" if (out / "best_detector.pt").is_file() else out / "detector.pt"
        ck = torch.load(path, map_location="cpu", weights_only=True)
        from detect_training import build_detector
        model = build_detector(ck.get("arch") or "tinydet", len(ck["classes"]))
        model.load_state_dict(ck["weights"])
        total, trainable, rows = _count_module(model)
        return {
            "source": "checkpoint",
            "estimated": False,
            "params": total,
            "trainable_params": trainable,
            "adapter_params": 0,
            "layers": rows,
            "classes": ck.get("classes"),
            "arch": ck.get("arch"),
        }
    config_path = out / "config.json"
    adapter_path = out / "adapter_config.json"
    if adapter_path.is_file():
        adapter = _inspect_hf(out, c) or {
            "params": 0, "trainable_params": 0, "adapter_params": 0, "layers": [],
            "vocab": None, "ctx": c.get("ctx"), "tokenizer": None,
        }
        base = _base_folder(c, adapter_path)
        base_info = _inspect_hf(Path(base), {**c, "method": "full"}) if base else None
        adapter_params = int(adapter.get("adapter_params") or adapter.get("params") or 0)
        base_params = int((base_info or {}).get("params") or 0)
        layers = []
        if base_info:
            for row in base_info.get("layers") or []:
                layers.append({**row, "trainable": False})
        layers.extend(adapter.get("layers") or [])
        return {
            "source": "checkpoint",
            "estimated": not bool(base_info),
            "params": base_params + adapter_params if base_params else adapter_params,
            "trainable_params": adapter_params,
            "adapter_params": adapter_params,
            "layers": layers[:400],
            "vocab": (base_info or adapter).get("vocab"),
            "ctx": (base_info or adapter).get("ctx") or c.get("ctx"),
            "tokenizer": (base_info or adapter).get("tokenizer"),
        }
    if config_path.is_file() or any(out.glob("*.safetensors")):
        return _inspect_hf(out, c)
    return None


def _base_folder(c, adapter_path):
    candidates = [c.get("base"), c.get("student")]
    try:
        meta = json.loads(Path(adapter_path).read_text(encoding="utf-8"))
        candidates.append(meta.get("base_model_name_or_path"))
    except Exception:
        pass
    for item in candidates:
        path = str(item or "").strip()
        if path and os.path.isdir(path):
            return path
    return None


def _inspect_hf(out, c):
    total = 0
    trainable = 0
    adapter = 0
    rows = []
    vocab = None
    ctx = c.get("ctx")
    tokenizer = None
    cfg = {}
    config_file = out / "config.json"
    if config_file.is_file():
        cfg = json.loads(config_file.read_text(encoding="utf-8"))
        vocab = cfg.get("vocab_size")
        ctx = cfg.get("max_position_embeddings") or cfg.get("n_positions") or ctx
    tok_cfg = out / "tokenizer_config.json"
    if tok_cfg.is_file():
        try:
            tokenizer = json.loads(tok_cfg.read_text(encoding="utf-8")).get("tokenizer_class")
        except Exception:
            tokenizer = None
    weight_files = list(out.glob("*.safetensors")) + list(out.glob("pytorch_model*.bin")) + list(out.glob("adapter_model*.safetensors")) + list(out.glob("adapter_model.bin"))
    try:
        from safetensors import safe_open
    except Exception:
        safe_open = None
    seen = set()
    for path in weight_files:
        if path.name in seen:
            continue
        seen.add(path.name)
        tensors = {}
        try:
            if path.suffix == ".safetensors" and safe_open:
                with safe_open(str(path), framework="pt", device="cpu") as handle:
                    tensors = {key: torch.empty(handle.get_slice(key).get_shape(), device="meta")
                               for key in handle.keys()}
            elif path.suffix == ".bin":
                tensors = torch.load(path, map_location="meta", weights_only=True)
        except Exception:
            continue
        if not isinstance(tensors, dict):
            continue
        is_adapter = "adapter" in path.name or "lora" in path.name.lower()
        for name, tensor in tensors.items():
            if not hasattr(tensor, "numel"):
                continue
            n = int(tensor.numel())
            total += n
            is_train = is_adapter or "lora_" in name
            if is_train:
                trainable += n
                adapter += n
            rows.append({
                "name": name,
                "shape": list(tensor.shape),
                "params": n,
                "trainable": bool(is_train or c.get("method") == "full"),
            })
    if c.get("method") == "full":
        trainable = total
        adapter = 0
        for row in rows:
            row["trainable"] = True
    if total == 0:
        return None
    return {
        "source": "checkpoint",
        "estimated": False,
        "params": total,
        "trainable_params": trainable,
        "adapter_params": adapter,
        "layers": rows[:400],
        "vocab": vocab,
        "ctx": ctx,
        "tokenizer": tokenizer,
        "hidden": cfg.get("hidden_size") or cfg.get("n_embd"),
        "layers_count": cfg.get("num_hidden_layers") or cfg.get("n_layer"),
        "heads": cfg.get("num_attention_heads") or cfg.get("n_head"),
    }


def inspect_project_model(c, out=None):
    saved = _load_saved(c, out)
    disk = _disk_bytes(out) if out else 0
    if saved:
        saved["disk_bytes"] = disk
        saved["memory"] = _memory_estimates(saved["params"])
        return saved
    method = c.get("method")
    estimated = True
    adapter = 0
    vocab = None
    ctx = c.get("ctx")
    tokenizer = None
    if method == "scratch" or (method == "rl" and c.get("rl_base") == "scratch"):
        params, trainable, rows = _scratch_estimate(c)
        from architecture import resolve
        vocab = resolve(c)["vocabSize"]
        tokenizer = resolve(c)["encoding"]
    elif method in ("image", "audio"):
        params, trainable, rows = _media_estimate(c)
    elif method == "detect":
        params, trainable, rows = _detect_estimate(c)
    elif method == "none":
        params, trainable, rows = 0, 0, []
        estimated = False
    else:
        params = 0
        base = str(c.get("base") or c.get("student") or "")
        if base and os.path.isdir(base):
            hf = _inspect_hf(Path(base), {**c, "method": "full"})
            if hf:
                params = hf["params"]
                vocab = hf.get("vocab")
                ctx = hf.get("ctx") or ctx
                tokenizer = hf.get("tokenizer")
                rows = hf.get("layers") or []
            else:
                rows = []
        else:
            rows = []
        if method in ("lora", "qlora", "dpo") or (method == "rl" and c.get("lora", True) and c.get("rl_base") != "scratch"):
            adapter = _lora_estimate(params or 1_000_000, c.get("rank", 16))
            trainable = adapter
            params = int(params or 0) + adapter
        else:
            trainable = params
    return {
        "source": "estimate",
        "estimated": estimated,
        "params": int(params or 0),
        "trainable_params": int(trainable or 0),
        "adapter_params": int(adapter or 0),
        "layers": rows[:400],
        "disk_bytes": disk,
        "memory": _memory_estimates(int(params or 0)),
        "vocab": vocab,
        "ctx": ctx,
        "tokenizer": tokenizer,
    }
