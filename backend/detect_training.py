import checkpoints as snapshots
import json
import math
import shutil
import time
from pathlib import Path

import torch
from torch import nn
import torch.nn.functional as F
from image_input import open_image

from detect_data import (
    find_split_leakage,
    load_detection_dataset,
    split_detection_dataset,
)
from train_state import build_scheduler, pack_state, restore_rng


def has_torchvision_detection():
    try:
        import torchvision.models.detection as detection
        return hasattr(detection, "fasterrcnn_mobilenet_v3_large_fpn")
    except Exception:
        return False


class TinyDet(nn.Module):
    def __init__(self, classes, grid=8):
        super().__init__()
        self.classes = classes
        self.grid = grid
        self.backbone = nn.Sequential(
            nn.Conv2d(3, 32, 3, stride=2, padding=1), nn.BatchNorm2d(32), nn.ReLU(),
            nn.Conv2d(32, 64, 3, stride=2, padding=1), nn.BatchNorm2d(64), nn.ReLU(),
            nn.Conv2d(64, 128, 3, stride=2, padding=1), nn.BatchNorm2d(128), nn.ReLU(),
            nn.Conv2d(128, 128, 3, padding=1), nn.BatchNorm2d(128), nn.ReLU(),
        )
        self.head = nn.Conv2d(128, 5 + classes, 1)

    def forward(self, x):
        feat = self.backbone(x)
        feat = F.adaptive_avg_pool2d(feat, (self.grid, self.grid))
        return self.head(feat)


def build_detector(arch, classes, pretrained=False):
    if arch == "fasterrcnn_mobilenet":
        if not has_torchvision_detection():
            raise ValueError("torchvision غير متوفر لمعمارية Faster R-CNN.")
        from torchvision.models.detection import fasterrcnn_mobilenet_v3_large_fpn
        weights = "DEFAULT" if pretrained else None
        model = fasterrcnn_mobilenet_v3_large_fpn(weights=weights, weights_backbone=None)
        in_features = model.roi_heads.box_predictor.cls_score.in_features
        from torchvision.models.detection.faster_rcnn import FastRCNNPredictor
        model.roi_heads.box_predictor = FastRCNNPredictor(in_features, classes + 1)
        return model
    return TinyDet(classes)


def image_tensor(path, size):
    with open_image(path) as im:
        im = im.convert("RGB").resize((size, size))
        arr = torch.frombuffer(bytearray(im.tobytes()), dtype=torch.uint8).clone()
        ten = arr.view(size, size, 3).permute(2, 0, 1).float() / 255.0
    return ten


def encode_targets(boxes, width, height, grid, classes):
    target = torch.zeros(5 + classes, grid, grid)
    for box in boxes:
        cx = ((box["x1"] + box["x2"]) / 2) / max(1, width)
        cy = ((box["y1"] + box["y2"]) / 2) / max(1, height)
        bw = max(1e-6, (box["x2"] - box["x1"]) / max(1, width))
        bh = max(1e-6, (box["y2"] - box["y1"]) / max(1, height))
        gx = min(grid - 1, max(0, int(cx * grid)))
        gy = min(grid - 1, max(0, int(cy * grid)))
        target[0, gy, gx] = 1.0
        target[1, gy, gx] = cx * grid - gx
        target[2, gy, gx] = cy * grid - gy
        target[3, gy, gx] = bw
        target[4, gy, gx] = bh
        cls = int(box["cls"])
        if 0 <= cls < classes:
            target[5 + cls, gy, gx] = 1.0
    return target


def decode_tiny(pred, size, conf=0.25, iou=0.45):
    pred = pred.detach().cpu()
    grid = pred.shape[-1]
    boxes, scores, labels = [], [], []
    obj = torch.sigmoid(pred[0])
    for gy in range(grid):
        for gx in range(grid):
            score = float(obj[gy, gx])
            if score < conf:
                continue
            cx = (gx + float(torch.sigmoid(pred[1, gy, gx]))) / grid
            cy = (gy + float(torch.sigmoid(pred[2, gy, gx]))) / grid
            bw = float(torch.sigmoid(pred[3, gy, gx]))
            bh = float(torch.sigmoid(pred[4, gy, gx]))
            cls_scores = torch.softmax(pred[5:, gy, gx], 0)
            cls = int(cls_scores.argmax())
            cls_score = float(cls_scores[cls]) * score
            if cls_score < conf:
                continue
            x1 = max(0.0, (cx - bw / 2) * size)
            y1 = max(0.0, (cy - bh / 2) * size)
            x2 = min(float(size), (cx + bw / 2) * size)
            y2 = min(float(size), (cy + bh / 2) * size)
            boxes.append([x1, y1, x2, y2])
            scores.append(cls_score)
            labels.append(cls)
    if not boxes:
        return []
    keep = []
    for i in sorted(range(len(boxes)), key=scores.__getitem__, reverse=True):
        if not any(labels[i] == labels[j] and box_iou(boxes[i], boxes[j]) > iou for j in keep):
            keep.append(i)
    out = []
    for i in keep:
        out.append({"cls": labels[i], "score": scores[i], "x1": boxes[i][0], "y1": boxes[i][1], "x2": boxes[i][2], "y2": boxes[i][3]})
    return out


def box_iou(a, b):
    x1 = max(a[0], b[0]); y1 = max(a[1], b[1]); x2 = min(a[2], b[2]); y2 = min(a[3], b[3])
    inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    area_a = max(0.0, a[2] - a[0]) * max(0.0, a[3] - a[1])
    area_b = max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1])
    union = area_a + area_b - inter
    return inter / union if union > 0 else 0.0


def average_precision(recalls, precisions):
    mrec = [0.0] + recalls + [1.0]
    mpre = [0.0] + precisions + [0.0]
    for i in range(len(mpre) - 2, -1, -1):
        mpre[i] = max(mpre[i], mpre[i + 1])
    ap = 0.0
    for i in range(1, len(mrec)):
        if mrec[i] != mrec[i - 1]:
            ap += (mrec[i] - mrec[i - 1]) * mpre[i]
    return ap


def evaluate_detections(gts, preds, classes, iou_thresholds):
    maps = []
    per_class = []
    for thr in iou_thresholds:
        aps = []
        for cls in range(classes):
            gt_cls = []
            for img_i, boxes in enumerate(gts):
                for box in boxes:
                    if int(box["cls"]) == cls:
                        gt_cls.append((img_i, box, False))
            pred_cls = []
            for img_i, boxes in enumerate(preds):
                for box in boxes:
                    if int(box["cls"]) == cls:
                        pred_cls.append((img_i, box))
            pred_cls.sort(key=lambda x: -x[1]["score"])
            tp, fp = [], []
            matched = [False] * len(gt_cls)
            for img_i, pred in pred_cls:
                best_iou, best_j = 0.0, -1
                for j, (g_img, g_box, _) in enumerate(gt_cls):
                    if g_img != img_i or matched[j]:
                        continue
                    iou = box_iou([pred["x1"], pred["y1"], pred["x2"], pred["y2"]], [g_box["x1"], g_box["y1"], g_box["x2"], g_box["y2"]])
                    if iou > best_iou:
                        best_iou, best_j = iou, j
                if best_iou >= thr and best_j >= 0:
                    matched[best_j] = True
                    tp.append(1); fp.append(0)
                else:
                    tp.append(0); fp.append(1)
            if not gt_cls:
                continue
            tp_c = fp_c = 0
            recalls, precisions = [], []
            for t, f in zip(tp, fp):
                tp_c += t; fp_c += f
                recalls.append(tp_c / len(gt_cls))
                precisions.append(tp_c / max(1, tp_c + fp_c))
            aps.append(average_precision(recalls, precisions) if recalls else 0.0)
        maps.append(sum(aps) / len(aps) if aps else 0.0)
        if abs(thr - 0.5) < 1e-6:
            per_class = aps
    map50 = maps[0] if maps else 0.0
    map5095 = sum(maps) / len(maps) if maps else 0.0
    tp = fp = fn = 0
    ious = []
    for gt, pred in zip(gts, preds):
        used = set()
        for p in pred:
            best, bj = 0.0, -1
            for j, g in enumerate(gt):
                if j in used or int(g["cls"]) != int(p["cls"]):
                    continue
                iou = box_iou([p["x1"], p["y1"], p["x2"], p["y2"]], [g["x1"], g["y1"], g["x2"], g["y2"]])
                if iou > best:
                    best, bj = iou, j
            if best >= 0.5 and bj >= 0:
                tp += 1
                used.add(bj)
                ious.append(best)
            else:
                fp += 1
        fn += max(0, len(gt) - len(used))
    precision = tp / max(1, tp + fp)
    recall = tp / max(1, tp + fn)
    f1 = 2 * precision * recall / max(1e-9, precision + recall)
    return {
        "map50": round(map50, 4),
        "map50_95": round(map5095, 4),
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "f1": round(f1, 4),
        "iou": round(sum(ious) / len(ious), 4) if ious else 0.0,
        "per_class_ap50": [round(x, 4) for x in per_class],
    }


def tinydet_loss(pred, target):
    obj_t = target[:, 0]
    obj_p = pred[:, 0]
    obj_loss = F.binary_cross_entropy_with_logits(obj_p, obj_t)
    mask = obj_t > 0.5
    if mask.any():
        box_p = torch.sigmoid(pred[:, 1:5])
        box_t = target[:, 1:5]
        box_loss = F.smooth_l1_loss(box_p.permute(0, 2, 3, 1)[mask], box_t.permute(0, 2, 3, 1)[mask])
        cls_p = pred[:, 5:].permute(0, 2, 3, 1)[mask]
        cls_t = target[:, 5:].permute(0, 2, 3, 1)[mask].argmax(-1)
        cls_loss = F.cross_entropy(cls_p, cls_t)
    else:
        box_loss = pred.new_tensor(0.0)
        cls_loss = pred.new_tensor(0.0)
    return obj_loss + box_loss + cls_loss, obj_loss.detach(), box_loss.detach(), cls_loss.detach()


def scale_boxes(boxes, src_w, src_h, size):
    out = []
    for box in boxes:
        out.append({
            **box,
            "x1": box["x1"] * size / max(1, src_w),
            "y1": box["y1"] * size / max(1, src_h),
            "x2": box["x2"] * size / max(1, src_w),
            "y2": box["y2"] * size / max(1, src_h),
        })
    return out


def train(c, device, emit):
    root = c["data"][0]
    classes, images, fmt = load_detection_dataset(root, c.get("detect_format"))
    if c.get("class_names"):
        classes = list(c["class_names"])
    if len(classes) < 1:
        raise ValueError("لا توجد فئات لاكتشاف العناصر.")
    usable = []
    for im in images:
        try:
            if not im["width"] or not im["height"]:
                with open_image(im["file"]) as pic:
                    im["width"], im["height"] = pic.size
            usable.append(im)
        except Exception:
            continue
    if len(usable) < 2:
        raise ValueError("تحتاج مجموعة اكتشاف العناصر إلى صورتين صالحتين على الأقل.")
    train_items, val_items, test_items = split_detection_dataset(
        usable, float(c.get("val_split", 15)) / 100.0, float(c.get("test_split", 15)) / 100.0, int(c.get("seed",42))
    )
    leaks = find_split_leakage(train_items, test_items)
    if leaks:
        raise ValueError("Duplicate detection images across splits")
    if not val_items or not test_items:
        emit("log", msg="Insufficient independent images for all evaluation splits.")

    size = int(c.get("size", 128) or 128)
    arch = c.get("arch") or "tinydet"
    pretrained = (c.get("init_mode") or "scratch") == "pretrained"
    model = build_detector(arch, len(classes), pretrained=pretrained).to(device)
    out_dir = Path(c["out"])
    ckpt = out_dir / "detector.pt"
    prior = None
    if c.get("resume") and ckpt.is_file():
        prior = torch.load(ckpt, map_location="cpu", weights_only=True)
        model.load_state_dict(prior["weights"])
    lr = float(c.get("lr", 0.001))
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-4)
    prior_state = snapshots.state_for(prior, str(out_dir)) if c.get("resume") else None
    if prior and prior.get("opt_sd"):
        opt.load_state_dict(prior["opt_sd"])
    elif prior_state and prior_state.get("opt_sd"):
        opt.load_state_dict(prior_state["opt_sd"])

    bs = max(1, int(c.get("batch", 4)))
    epochs = max(1, int(c.get("epochs", 8)))
    steps_per = max(1, math.ceil(len(train_items) / bs))
    total = steps_per * epochs
    sched = build_scheduler(opt, c, total)
    step = int((prior_state or prior or {}).get("step", 0) or 0) if c.get("resume") else 0
    start_epoch = int((prior_state or {}).get("epoch", 0) or 0) if c.get("resume") else 0
    start_batch = int((prior_state or {}).get("batch_index", 0) or 0) if c.get("resume") else 0
    if prior_state and prior_state.get("sched_sd"):
        try:
            sched.load_state_dict(prior_state["sched_sd"])
        except Exception:
            pass
    if prior_state and prior_state.get("rng"):
        restore_rng(prior_state["rng"])
    if step >= total and not c.get("continuous"):
        step = 0
        start_epoch = 0
        start_batch = 0
    best_map = (prior_state or prior or {}).get("best_map") if c.get("resume") else None
    best_step = int((prior_state or prior or {}).get("best_step", 0) or 0) if c.get("resume") else 0
    series = []
    hist = out_dir / "history.json"
    if c.get("resume") and hist.is_file():
        try:
            series = json.loads(hist.read_text(encoding="utf-8"))
        except Exception:
            series = []
    patience = max(0, int(c.get("early_stopping_patience", 0) or 0))
    min_delta = float(c.get("early_stopping_min_delta", 0.001) or 0.001)
    max_ckpts = max(1, int(c.get("max_checkpoints", 3) or 3))
    ckpt_steps = max(0, int(c.get("checkpoint_steps", 0) or 0))
    bad = int((prior_state or {}).get("bad_evals", 0) or 0) if c.get("resume") else 0
    stop_flag = out_dir / ".stop"
    pause_flag = out_dir / ".paused"
    save_flag = out_dir / ".save"
    params = sum(p.numel() for p in model.parameters())
    data_seed = int((prior_state or {}).get("data_seed", c.get("seed", 42)))
    conf = float(c.get("conf", 0.25) or 0.25)
    iou_thr = float(c.get("iou", 0.45) or 0.45)

    def predict_items(items, score_thr=None):
        model.eval()
        preds, gts = [], []
        with torch.inference_mode():
            for im in items:
                ten = image_tensor(im["file"], size).unsqueeze(0).to(device)
                if arch == "fasterrcnn_mobilenet":
                    out = model(ten)[0]
                    boxes = []
                    for box, score, label in zip(out["boxes"].cpu(), out["scores"].cpu(), out["labels"].cpu()):
                        if float(score) < (score_thr if score_thr is not None else conf):
                            continue
                        boxes.append({
                            "cls": int(label) - 1,
                            "score": float(score),
                            "x1": float(box[0]), "y1": float(box[1]), "x2": float(box[2]), "y2": float(box[3]),
                        })
                    preds.append(boxes)
                else:
                    pred = model(ten)[0].cpu()
                    preds.append(decode_tiny(pred, size, score_thr if score_thr is not None else conf, iou_thr))
                gts.append(scale_boxes(im["boxes"], im["width"], im["height"], size))
        model.train()
        return gts, preds

    def save_now(snapshot=False, is_best=False, epoch=0, batch_index=0, metrics=None):
        payload = {
            "kind": "detect",
            "arch": arch,
            "classes": classes,
            "size": size,
            "weights": model.state_dict(),
            "opt_sd": opt.state_dict(),
            "sched_sd": sched.state_dict(),
            "step": step,
            "epoch": epoch,
            "batch_index": batch_index,
            "best_map": best_map,
            "best_step": best_step,
            "metrics": metrics,
        }
        payload["train_state"] = pack_state(
            kind="detect", step=step, epoch=epoch, batch_index=batch_index, total=total,
            data_seed=data_seed, opt_sd=opt.state_dict(), sched_sd=sched.state_dict(),
            best_map=best_map, best_step=best_step, bad_evals=bad, lr=float(opt.param_groups[0]["lr"]),
        )
        snapshots.save_native(out_dir / "detector.pt", payload, {
            "kind": "detect", "method": "detect", "arch": arch, "classes": classes, "size": size,
            "step": step, "best_map": best_map, "eval_report": metrics,
        })
        if snapshot:
            ck_dir = out_dir / "checkpoints"
            ck_dir.mkdir(parents=True, exist_ok=True)
            snapshots.copy_snapshot(out_dir / "detector.pt", ck_dir / f"step-{step:06d}.pt")
            files = sorted(ck_dir.glob("step-*.pt"), key=lambda p: p.stat().st_mtime)
            for old in files[:-max_ckpts]:
                old.unlink()
        if is_best:
            snapshots.copy_snapshot(out_dir / "detector.pt", out_dir / "best_detector.pt")
        hist.write_text(json.dumps(series[-2000:]), encoding="utf-8")

    model.train()
    epoch = start_epoch
    last_metrics = None
    rng_order = list(range(len(train_items)))
    while epoch < epochs or c.get("continuous"):
        order = list(rng_order)
        rnd = torch.Generator()
        rnd.manual_seed(data_seed + epoch)
        perm = torch.randperm(len(order), generator=rnd).tolist()
        order = [order[i] for i in perm]
        batch_index = 0
        for start in range(0, len(order), bs):
            if epoch == start_epoch and batch_index < start_batch:
                batch_index += 1
                continue
            if pause_flag.is_file() and not stop_flag.exists():
                while pause_flag.is_file() and not stop_flag.exists():
                    time.sleep(0.25)
            batch = [train_items[i] for i in order[start:start + bs]]
            images_t = torch.stack([image_tensor(im["file"], size) for im in batch]).to(device)
            if arch == "fasterrcnn_mobilenet":
                targets = []
                for im in batch:
                    boxes = scale_boxes(im["boxes"], im["width"], im["height"], size)
                    if boxes:
                        bt = torch.tensor([[b["x1"], b["y1"], b["x2"], b["y2"]] for b in boxes], dtype=torch.float32)
                        lt = torch.tensor([int(b["cls"]) + 1 for b in boxes], dtype=torch.int64)
                    else:
                        bt = torch.zeros((0, 4), dtype=torch.float32)
                        lt = torch.zeros((0,), dtype=torch.int64)
                    targets.append({"boxes": bt.to(device), "labels": lt.to(device)})
                loss_dict = model(images_t, targets)
                loss = sum(loss_dict.values())
                box_loss = float(loss_dict.get("loss_box_reg", loss).detach())
                cls_loss = float(loss_dict.get("loss_classifier", loss).detach())
            else:
                targets = torch.stack([
                    encode_targets(im["boxes"], im["width"], im["height"], model.grid, len(classes))
                    for im in batch
                ]).to(device)
                pred = model(images_t)
                loss, _, box_l, cls_l = tinydet_loss(pred, targets)
                box_loss = float(box_l)
                cls_loss = float(cls_l)
            opt.zero_grad()
            if not torch.isfinite(loss.detach()).item():
                raise ValueError("Non-finite detection loss")
            loss.backward()
            gn = torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0, error_if_nonfinite=True)
            opt.step()
            sched.step()
            step += 1
            batch_index += 1
            metrics = None
            new_best = False
            if val_items and not stop_flag.exists() and (batch_index >= math.ceil(len(order) / bs) or step == total):
                gts, preds = predict_items(val_items)
                metrics = evaluate_detections(gts, preds, len(classes), [0.5 + 0.05 * i for i in range(10)])
                last_metrics = metrics
                score = metrics["map50"]
                if best_map is None or score > best_map + min_delta:
                    best_map = score
                    best_step = step
                    bad = 0
                    new_best = True
                else:
                    bad += 1
            pt = {
                "step": step,
                "loss": round(float(loss.detach()), 4),
                "box_loss": round(box_loss, 4),
                "cls_loss": round(cls_loss, 4),
                "lr": float(opt.param_groups[0]["lr"]),
                "grad_norm": round(float(gn), 4),
            }
            if metrics:
                pt.update({"map50": metrics["map50"], "map50_95": metrics["map50_95"], "val_acc": metrics["map50"]})
            series.append(pt)
            extra = {
                "params": params,
                "trainable_params": params,
                "lr": pt["lr"],
                "grad_norm": pt["grad_norm"],
                "batch_size": bs,
                "best_map": best_map,
                "best_step": best_step,
                "box_loss": pt["box_loss"],
                "cls_loss": pt["cls_loss"],
            }
            if metrics:
                extra.update(metrics)
            extra["epochs"] = epochs
            emit("progress", step=step, total=total, loss=pt["loss"], epoch=epoch + 1, phase="detect", **extra)
            manual = False
            if save_flag.exists():
                save_flag.unlink()
                manual = True
            if manual or new_best or (ckpt_steps and step % ckpt_steps == 0):
                save_now(True, new_best, epoch, batch_index, last_metrics)
            if patience and bad >= patience:
                emit("log", msg=f"Early stopping triggered at step {step}")
                save_now(False, False, epoch, batch_index, last_metrics)
                epoch = epochs
                break
            if stop_flag.exists():
                break
        save_now(False, False, epoch, batch_index, last_metrics)
        if stop_flag.exists() or epoch >= epochs:
            break
        epoch += 1
        start_batch = 0

    if stop_flag.exists() or not test_items:
        return
    gts, preds = predict_items(test_items)
    report = evaluate_detections(gts, preds, len(classes), [0.5 + 0.05 * i for i in range(10)])
    report["labels"] = classes
    report["format"] = fmt
    report["leaks"] = leaks
    emit("eval", loss=round(1.0 - report["map50"], 4), **report)
    save_now(False, False, epoch, 0, report)


def load_detector(folder, device):
    folder = Path(folder)
    target = folder / "best_detector.pt"
    if not target.is_file():
        target = folder / "detector.pt"
    info = torch.load(target, map_location="cpu", weights_only=True)
    model = build_detector(info.get("arch") or "tinydet", len(info["classes"]))
    model.load_state_dict(info["weights"])
    model.to(device).eval()
    return model, info


def predict_image(folder, filename, device, conf=0.25, iou=0.45):
    model, info = load_detector(folder, device)
    size = int(info.get("size", 128))
    arch = info.get("arch") or "tinydet"
    ten = image_tensor(filename, size).unsqueeze(0).to(device)
    t0 = time.time()
    with torch.inference_mode():
        if arch == "fasterrcnn_mobilenet":
            out = model(ten)[0]
            dets = []
            for box, score, label in zip(out["boxes"].cpu(), out["scores"].cpu(), out["labels"].cpu()):
                if float(score) < conf:
                    continue
                dets.append({
                    "cls": int(label) - 1,
                    "name": info["classes"][int(label) - 1] if 0 < int(label) <= len(info["classes"]) else str(int(label)),
                    "score": float(score),
                    "x1": float(box[0]), "y1": float(box[1]), "x2": float(box[2]), "y2": float(box[3]),
                })
        else:
            raw = decode_tiny(model(ten)[0].cpu(), size, conf, iou)
            dets = []
            for item in raw:
                name = info["classes"][item["cls"]] if 0 <= item["cls"] < len(info["classes"]) else str(item["cls"])
                dets.append({**item, "name": name})
    elapsed = time.time() - t0
    with open_image(filename) as im:
        width, height = im.size
    scaled = []
    for det in dets:
        scaled.append({
            **det,
            "x1": det["x1"] * width / size,
            "y1": det["y1"] * height / size,
            "x2": det["x2"] * width / size,
            "y2": det["y2"] * height / size,
        })
    counts = {}
    for det in scaled:
        counts[det["name"]] = counts.get(det["name"], 0) + 1
    return {"detections": scaled, "counts": counts, "elapsed": elapsed, "size": size, "width": width, "height": height}


def predict_video(folder, filename, device, conf=0.25, iou=0.45, max_frames=12):
    import subprocess
    import tempfile
    frames = []
    tmp = Path(tempfile.mkdtemp(prefix="mia-det-vid-"))
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-i", filename, "-vf", f"fps=2", str(tmp / "frame-%03d.jpg")],
            check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        files = sorted(tmp.glob("frame-*.jpg"))[:max_frames]
        for frame in files:
            result = predict_image(folder, str(frame), device, conf, iou)
            frames.append({"file": frame.name, "detections": result["detections"], "counts": result["counts"], "elapsed": result["elapsed"]})
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return {"frames": frames, "count": len(frames)}


def export_detector(folder, dest, fmt="torchscript"):
    model, info = load_detector(folder, "cpu")
    dest = Path(dest)
    dest.parent.mkdir(parents=True, exist_ok=True)
    size = int(info.get("size", 128))
    dummy = torch.zeros(1, 3, size, size)
    if fmt == "onnx":
        try:
            __import__("onnx")
        except ImportError as exc:
            raise ValueError("تصدير ONNX يتطلب حزمة onnx. ثبّتها اختيارياً لهذا المشروع.") from exc
        torch.onnx.export(model, dummy, str(dest), input_names=["images"], output_names=["pred"], opset_version=17)
    elif fmt == "export":
        exported = torch.export.export(model.eval(), (dummy,))
        torch.export.save(exported, str(dest))
    elif fmt == "torchscript":
        from export_lm import save_torchscript
        save_torchscript(model.eval(), dummy, dest)
    elif fmt in ("pt","pytorch"):
        torch.save(info, dest)
    else:
        raise ValueError("Unknown detector export format")
    return {"path": str(dest), "format": fmt, "bytes": dest.stat().st_size}
