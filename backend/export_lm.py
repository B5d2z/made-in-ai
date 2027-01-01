import json
import tempfile
from pathlib import Path

import torch


class _Logits(torch.nn.Module):
    def __init__(self, model, kind):
        super().__init__()
        self.model = model
        self.kind = kind

    def forward(self, input_ids):
        if self.kind == "scratch":
            logits, _ = self.model(input_ids)
            return logits
        return self.model(input_ids=input_ids).logits


def save_torchscript(model, dummy, target):
    target = Path(target)
    try:
        trace = getattr(torch.jit, "trace", None)
        if trace is None:
            # Python 3.14 no longer exposes the legacy entry point on torch.jit.
            from torch.jit._trace import trace
        with tempfile.TemporaryDirectory(dir=target.parent) as folder:
            staged = Path(folder)/"model.pt"
            trace(model, dummy).save(str(staged))
            staged.replace(target)
    except (AttributeError, ImportError, NotImplementedError) as exc:
        raise ValueError("TorchScript غير مدعوم في بيئة Python الحالية. اختر PyTorch Export أو بيئة تدعم TorchScript.") from exc


def export_language_model(folder, dest, fmt="safetensors"):
    from trainer import load_model
    folder = str(folder)
    dest = Path(dest)
    dest.parent.mkdir(parents=True, exist_ok=True)
    state = load_model(folder)
    kind = state["kind"]
    model = state["m"].eval()
    if fmt == "safetensors":
        try:
            from safetensors.torch import save_file
        except ImportError as exc:
            raise ValueError("تصدير SafeTensors يتطلب حزمة safetensors.") from exc
        tensors = {name: tensor.detach().cpu().contiguous() for name, tensor in model.state_dict().items()}
        target = dest if dest.suffix == ".safetensors" else dest / "model.safetensors"
        if target.suffix != ".safetensors":
            target = dest / "model.safetensors"
        target.parent.mkdir(parents=True, exist_ok=True)
        if kind=="scratch":
            from checkpoints import signature
            if model.architecture["tieWeights"]:
                tensors["head.weight"]=tensors["head.weight"].clone()
            serialized=state["codec"].to_str() if state.get("codec") else None
            cfg=dict(model.architecture,vocabSize=model.emb.num_embeddings)
            config={"model_type":"made_in_ai","architecture":cfg,"tokenizerHash":signature(serialized)}
            (target.parent/"config.json").write_text(json.dumps(config),encoding="utf8")
            (target.parent/"tokenizer.json").write_text(serialized or "null",encoding="utf8")
        elif state.get("tok") is not None:
            state["tok"].save_pretrained(str(target.parent))
            model.config.save_pretrained(str(target.parent))
        seen=set()
        for key,value in tensors.items():
            if value.untyped_storage().data_ptr() in seen:
                tensors[key]=value.clone()
            seen.add(value.untyped_storage().data_ptr())
        save_file(tensors, str(target))
        meta = {"format": "safetensors", "kind": kind}
        (target.parent / "export.json").write_text(json.dumps(meta), encoding="utf-8")
        return {"path": str(target), "format": fmt, "bytes": target.stat().st_size}
    wrapped = _Logits(model, "scratch" if kind == "scratch" else "hf").eval()
    ctx = int(getattr(model, "ctx", 64) or 64)
    dummy = torch.zeros(2, min(16, ctx), dtype=torch.long,device=next(model.parameters()).device)
    if dest.suffix not in (".onnx", ".pt", ".pt2"):
        dest.mkdir(parents=True,exist_ok=True)
    if fmt == "onnx":
        try:
            __import__("onnx")
        except ImportError as exc:
            raise ValueError("تصدير ONNX يحتاج حزمة اختيارية غير مثبتة بعد.") from exc
        target = dest if dest.suffix == ".onnx" else dest / "model.onnx"
        torch.onnx.export(wrapped, dummy, str(target), input_names=["input_ids"], output_names=["logits"], opset_version=17, dynamo=False, dynamic_axes={"input_ids": {0: "batch", 1: "tokens"}, "logits": {0: "batch", 1: "tokens"}})
        return {"path": str(target), "format": fmt, "bytes": target.stat().st_size}
    if fmt == "torchscript":
        target = dest if dest.suffix==".pt" else dest / "model.torchscript.pt"
        save_torchscript(wrapped, dummy, target)
        return {"path":str(target),"format":fmt,"bytes":target.stat().st_size}
    if fmt=="export":
        target=dest if dest.suffix==".pt2" else dest / "model.pt2"
        dims={0:torch.export.Dim("batch",min=1)}
        if ctx>1:
            dims[1]=torch.export.Dim("tokens",min=1,max=ctx)
        exported = torch.export.export(wrapped, (dummy,), dynamic_shapes=(dims,))
        torch.export.save(exported, str(target))
        return {"path": str(target), "format": fmt, "bytes": target.stat().st_size}
    raise ValueError("صيغة التصدير غير مدعومة")


def load_scratch_bundle(folder):
    from safetensors.torch import load_file
    from checkpoints import signature
    from scratch_model import GPT
    from scratch_performance import codec
    folder=Path(folder)
    config=json.loads((folder/"config.json").read_text(encoding="utf8"))
    a=config["architecture"]
    text=(folder/"tokenizer.json").read_text(encoding="utf8")
    text=None if text=="null" else text
    if signature(text)!=config["tokenizerHash"]:
        raise ValueError("Tokenizer fingerprint mismatch")
    tok=codec(text)
    v=tok.get_vocab_size() if tok else 256
    if v!=a["vocabSize"]:
        raise ValueError("Tokenizer vocabulary mismatch")
    from architecture import budget
    from safetensors import safe_open
    import psutil
    params,_=budget(a,v)
    if params*8>psutil.virtual_memory().available*.7:
        raise ValueError("Insufficient RAM to import the model")
    with safe_open(str(folder/"model.safetensors"),framework="pt") as metadata:
        if len(metadata.keys())<a["layers"]:
            raise ValueError("Model configuration differs from tensors")
    weights=load_file(str(folder/"model.safetensors"))
    if a.get("tieWeights") and not torch.equal(weights["emb.weight"],weights["head.weight"]):
        raise ValueError("Shared weights mismatch")
    model=GPT(a["layers"],a["hidden"],a["heads"],a["ctx"],v,a)
    model.load_state_dict(weights)
    return model.eval(),tok
