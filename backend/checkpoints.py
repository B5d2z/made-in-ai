"""Model files are the atomic source of truth. Sidecars are derived from that same generation."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import tempfile
import torch
from train_state import save_train_state


def signature(text):
    return hashlib.sha256((text or "mia:utf8:bytes:v1").encode()).hexdigest()


def verify(ck):
    if "sd" in ck and "cfg" in ck:
        from scratch_performance import codec
        text = ck.get("tokenizer")
        if ck.get("tokenizerHash", signature(text)) != signature(text):
            raise ValueError("Tokenizer fingerprint mismatch")
        tok = codec(text)
        size = tok.get_vocab_size() if tok else 256
        if any(ck["sd"][k].shape[0] != size for k in ("emb.weight", "head.weight")):
            raise ValueError("Tokenizer and embedding sizes differ")
        if not ck["sd"]["emb.weight"].is_meta and ck.get("architecture", {}).get("tieWeights") and not torch.equal(ck["sd"]["emb.weight"], ck["sd"]["head.weight"]):
            raise ValueError("Inconsistent tied embeddings")
    state = ck.get("train_state")
    if state and state["step"] != ck["step"]:
        raise ValueError("Mismatched training step")


def state_for(ck, folder):
    if not ck:
        return None
    if "train_state" in ck:
        return ck["train_state"]
    from train_state import load_train_state
    old = load_train_state(folder)
    if old and old.get("step") == ck.get("step"):
        return old
    return {k:v for k,v in ck.items() if k in ("step","epoch","data_pos","total","opt_sd","sched_sd","scaler","lr","best_loss","best_step","best_val_loss","bad_evals")}


def publish(root, stage, files):
    """Replace staged files in order. Keep old files until the last rename succeeds."""
    root, stage = Path(root).resolve(), Path(stage)
    rollback = Path(tempfile.mkdtemp(prefix=".rollback-", dir=root))
    changed = []
    try:
        for src_name, name in files:
            target = root / name
            if target.is_symlink() or not target.resolve().is_relative_to(root):
                raise ValueError("Unexpected checkpoint destination")
            target.parent.mkdir(parents=True, exist_ok=True)
            backup = rollback / str(len(changed))
            if target.exists():
                try:
                    os.link(target, backup)
                except OSError:
                    shutil.copy2(target, backup)
            os.replace(stage / src_name, target)
            changed.append((backup, target))
    except BaseException as exc:
        errors = []
        for backup, target in reversed(changed):
            try:
                if backup.exists():
                    os.replace(backup, target)
                else:
                    target.unlink(missing_ok=True)
            except OSError:
                errors.append(target.name)
        if errors:
            raise RuntimeError(f"Could not restore {errors}. Recovery files: {rollback}") from exc
        shutil.rmtree(rollback, ignore_errors=True)
        raise
    shutil.rmtree(rollback, ignore_errors=True)


def save_native(file, payload, meta):
    file = Path(file)
    state = payload["train_state"]
    if state["step"] != payload["step"]:
        raise ValueError("Mismatched training step")
    with tempfile.TemporaryDirectory(prefix=".checkpoint-", dir=file.parent) as directory:
        stage = Path(directory)
        torch.save(payload, stage / file.name)
        save_train_state(directory, state)
        (stage / "meta.json").write_text(json.dumps(meta, ensure_ascii=False), encoding="utf8")
        names = ["train_state.pt", "meta.json", file.name]
        publish(file.parent, stage, [(name, name) for name in names])


def copy_snapshot(source, target):
    target = Path(target)
    with tempfile.TemporaryDirectory(dir=target.parent) as directory:
        tmp = Path(directory) / target.name
        shutil.copy2(source, tmp)
        os.replace(tmp, target)


def restore(folder, source):
    root = Path(folder).resolve(strict=True)
    undo = root / ".undo.pt"
    src = undo if source == "undo" else Path(source).resolve(strict=True)
    if src != undo and (src.parent != root / "checkpoints" or src.suffix != ".pt"):
        raise ValueError("Select a checkpoint from this project")
    file = next(p for p in (root / n for n in ("detector.pt","classifier.pt","model.pt")) if p.is_file())
    if file.is_symlink() or src.is_symlink():
        raise ValueError("Unexpected checkpoint link")
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        stage = Path(tmp)
        shutil.copyfile(src, stage / "next.pt")
        ck = torch.load(stage / "next.pt", weights_only=True, map_location="cpu")
        verify(ck)
        current = torch.load(file, weights_only=True, map_location="cpu")
        verify(current)
        if current.get("cfg") != ck.get("cfg") or current.get("architecture") != ck.get("architecture"):
            if current.get("cfg") or ck.get("cfg"):
                from architecture import checkpoint_config
                if checkpoint_config(current) != checkpoint_config(ck):
                    raise ValueError("Architecture mismatch")
        if signature(current.get("tokenizer")) != signature(ck.get("tokenizer")):
            raise ValueError("Incompatible tokenizer")
        if "train_state" not in current:
            current["train_state"] = state_for(current, str(root))
        torch.save(current, stage / "previous.pt")
        del current
        legacy = "train_state" not in ck
        if legacy:
            ck["train_state"] = state_for(ck, str(stage))
            torch.save(ck, stage / "next.pt")
        state = ck["train_state"]
        save_train_state(str(stage), state)
        meta = root / "meta.json"
        data = json.loads(meta.read_text(encoding="utf8")) if meta.exists() else {}
        data.update(step=ck["step"], best_val_loss=state.get("best_val_loss"))
        for key in ("eval_report","best_map"):
            if key in data:
                data[key] = ck.get(key, ck.get("metrics") if key == "eval_report" else state.get(key))
        (stage / "meta.json").write_text(json.dumps(data), encoding="utf8")
        history = root/"history.json"
        related=[]
        if history.is_file():
            series=json.loads(history.read_text(encoding="utf8"))
            items=state.get("history",[x for x in series if x.get("step",0)<=ck["step"]])
            (stage/history.name).write_text(json.dumps(items),encoding="utf8")
            related.append((history.name,history.name))
        publish(root, stage, [*related, ("previous.pt", undo.name), ("train_state.pt","train_state.pt"),
                              ("meta.json","meta.json"), ("next.pt",file.name)])
    return {"step": ck["step"], "total": state.get("total"), "legacy": legacy}
