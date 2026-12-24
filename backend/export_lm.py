import json
import os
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
        save_file(tensors, str(target))
        meta = {"format": "safetensors", "kind": kind}
        (target.parent / "export.json").write_text(json.dumps(meta), encoding="utf-8")
        return {"path": str(target), "format": fmt, "bytes": target.stat().st_size}
    wrapped = _Logits(model, "scratch" if kind == "scratch" else "hf").eval()
    ctx = int(getattr(model, "ctx", 64) or 64)
    dummy = torch.zeros(1, min(16, ctx), dtype=torch.long)
    if fmt == "onnx":
        try:
            import onnx
        except ImportError as exc:
            raise ValueError("تصدير ONNX يتطلب حزمة onnx. ثبّتها اختيارياً لهذا المشروع.") from exc
        target = dest if dest.suffix == ".onnx" else dest / "model.onnx"
        torch.onnx.export(wrapped, dummy, str(target), input_names=["input_ids"], output_names=["logits"], opset_version=17, dynamic_axes={"input_ids": {0: "batch", 1: "tokens"}, "logits": {0: "batch", 1: "tokens"}})
        return {"path": str(target), "format": fmt, "bytes": target.stat().st_size}
    if fmt == "torchscript":
        target = dest if dest.suffix in (".pt", ".pt2") else dest / "model.pt2"
        exported = torch.export.export(wrapped, (dummy,))
        torch.export.save(exported, str(target))
        return {"path": str(target), "format": fmt, "bytes": target.stat().st_size}
    raise ValueError("صيغة التصدير غير مدعومة")
