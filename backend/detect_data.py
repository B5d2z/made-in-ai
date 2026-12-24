import hashlib
import json
import os
import xml.etree.ElementTree as ET
from pathlib import Path

from PIL import Image

IMAGE_SUFFIXES = (".png", ".jpeg", ".jpg", ".webp", ".bmp")


def _sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            chunk = f.read(65536)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def _is_image(path):
    return Path(path).suffix.lower() in IMAGE_SUFFIXES


def _read_image_size(path):
    with Image.open(path) as im:
        im.load()
        return im.size


def _clip_box(box, width, height):
    x1 = max(0.0, min(float(width), float(box["x1"])))
    y1 = max(0.0, min(float(height), float(box["y1"])))
    x2 = max(0.0, min(float(width), float(box["x2"])))
    y2 = max(0.0, min(float(height), float(box["y2"])))
    if x2 < x1:
        x1, x2 = x2, x1
    if y2 < y1:
        y1, y2 = y2, y1
    return {"cls": int(box["cls"]), "x1": x1, "y1": y1, "x2": x2, "y2": y2, "name": box.get("name")}


def _yolo_to_xyxy(cx, cy, w, h, width, height):
    bw, bh = float(w) * width, float(h) * height
    x1 = float(cx) * width - bw / 2
    y1 = float(cy) * height - bh / 2
    return x1, y1, x1 + bw, y1 + bh


def _xyxy_to_yolo(box, width, height):
    x1, y1, x2, y2 = box["x1"], box["y1"], box["x2"], box["y2"]
    bw = max(1e-6, x2 - x1)
    bh = max(1e-6, y2 - y1)
    return (x1 + x2) / 2 / width, (y1 + y2) / 2 / height, bw / width, bh / height


def load_classes(root):
    root = Path(root)
    for name in ("classes.txt", "obj.names", "labels.txt"):
        p = root / name
        if p.is_file():
            return [line.strip() for line in p.read_text(encoding="utf-8").splitlines() if line.strip()]
    meta = root / "annotations.json"
    if meta.is_file():
        data = json.loads(meta.read_text(encoding="utf-8"))
        if isinstance(data.get("classes"), list) and data["classes"]:
            return [str(x) for x in data["classes"]]
    coco = _find_coco(root)
    if coco:
        data = json.loads(Path(coco).read_text(encoding="utf-8"))
        cats = sorted(data.get("categories") or [], key=lambda c: int(c.get("id", 0)))
        return [str(c.get("name") or c.get("id")) for c in cats]
    names = []
    for xml in root.rglob("*.xml"):
        try:
            tree = ET.parse(xml)
            for obj in tree.findall("object"):
                name = (obj.findtext("name") or "").strip()
                if name and name not in names:
                    names.append(name)
        except Exception:
            continue
    return names


def _find_coco(root):
    root = Path(root)
    for cand in [root / "annotations.json", root / "instances.json", root / "_annotations.coco.json"]:
        if cand.is_file():
            try:
                data = json.loads(cand.read_text(encoding="utf-8"))
                if "images" in data and "annotations" in data:
                    return str(cand)
            except Exception:
                pass
    for cand in root.rglob("*.json"):
        try:
            data = json.loads(cand.read_text(encoding="utf-8"))
            if isinstance(data, dict) and "images" in data and "annotations" in data and "categories" in data:
                return str(cand)
        except Exception:
            continue
    return None


def _image_index(root):
    files = {}
    for p in Path(root).rglob("*"):
        if p.is_file() and _is_image(p):
            files[p.name] = str(p)
            files[str(p.relative_to(root))] = str(p)
    return files


def load_native(root):
    path = Path(root) / "annotations.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    classes = [str(x) for x in data.get("classes") or []]
    images = []
    for item in data.get("images") or []:
        file = item.get("file") or item.get("path")
        if not file:
            continue
        full = file if os.path.isabs(file) else str(Path(root) / file)
        images.append({
            "file": full,
            "width": int(item.get("width") or 0),
            "height": int(item.get("height") or 0),
            "boxes": list(item.get("boxes") or []),
        })
    return classes, images, "native"


def load_yolo(root):
    root = Path(root)
    classes = load_classes(root)
    images = []
    label_dirs = [root / "labels", root]
    image_files = [p for p in root.rglob("*") if p.is_file() and _is_image(p)]
    for img in image_files:
        label = None
        for folder in label_dirs:
            cand = folder / (img.stem + ".txt")
            if cand.is_file():
                label = cand
                break
        if label is None:
            rel = img.relative_to(root)
            cand = root / "labels" / rel.with_suffix(".txt")
            if cand.is_file():
                label = cand
        width, height = _read_image_size(img)
        boxes = []
        if label and label.is_file():
            for line in label.read_text(encoding="utf-8").splitlines():
                parts = line.strip().split()
                if len(parts) < 5:
                    continue
                cls = int(float(parts[0]))
                x1, y1, x2, y2 = _yolo_to_xyxy(parts[1], parts[2], parts[3], parts[4], width, height)
                name = classes[cls] if 0 <= cls < len(classes) else str(cls)
                boxes.append({"cls": cls, "x1": x1, "y1": y1, "x2": x2, "y2": y2, "name": name})
        images.append({"file": str(img), "width": width, "height": height, "boxes": boxes})
    if not classes:
        max_cls = max((b["cls"] for im in images for b in im["boxes"]), default=-1)
        classes = [str(i) for i in range(max_cls + 1)]
    return classes, images, "yolo"


def load_coco(root):
    coco_path = _find_coco(root)
    data = json.loads(Path(coco_path).read_text(encoding="utf-8"))
    cats = sorted(data.get("categories") or [], key=lambda c: int(c.get("id", 0)))
    id_to_cls = {int(c["id"]): i for i, c in enumerate(cats)}
    classes = [str(c.get("name") or c.get("id")) for c in cats]
    index = _image_index(root)
    by_id = {}
    images = []
    for item in data.get("images") or []:
        file_name = item.get("file_name") or item.get("file")
        full = index.get(file_name) or index.get(Path(str(file_name)).name)
        if not full:
            continue
        width = int(item.get("width") or 0) or _read_image_size(full)[0]
        height = int(item.get("height") or 0) or _read_image_size(full)[1]
        rec = {"file": full, "width": width, "height": height, "boxes": []}
        by_id[int(item["id"])] = rec
        images.append(rec)
    for ann in data.get("annotations") or []:
        rec = by_id.get(int(ann.get("image_id", -1)))
        if not rec:
            continue
        bbox = ann.get("bbox") or [0, 0, 0, 0]
        x, y, w, h = [float(v) for v in bbox]
        cls = id_to_cls.get(int(ann.get("category_id", 0)), 0)
        rec["boxes"].append({
            "cls": cls,
            "x1": x,
            "y1": y,
            "x2": x + w,
            "y2": y + h,
            "name": classes[cls] if cls < len(classes) else str(cls),
        })
    return classes, images, "coco"


def load_voc(root):
    root = Path(root)
    classes = load_classes(root)
    images = []
    index = _image_index(root)
    for xml in sorted(root.rglob("*.xml")):
        try:
            tree = ET.parse(xml)
        except Exception:
            continue
        filename = tree.findtext("filename") or (xml.stem + ".jpg")
        full = index.get(filename) or index.get(Path(filename).name)
        if not full:
            for suffix in IMAGE_SUFFIXES:
                cand = xml.with_suffix(suffix)
                if cand.is_file():
                    full = str(cand)
                    break
        if not full:
            continue
        size = tree.find("size")
        width = int(size.findtext("width")) if size is not None and size.findtext("width") else _read_image_size(full)[0]
        height = int(size.findtext("height")) if size is not None and size.findtext("height") else _read_image_size(full)[1]
        boxes = []
        for obj in tree.findall("object"):
            name = (obj.findtext("name") or "").strip() or "object"
            if name not in classes:
                classes.append(name)
            cls = classes.index(name)
            bb = obj.find("bndbox")
            if bb is None:
                continue
            boxes.append({
                "cls": cls,
                "x1": float(bb.findtext("xmin") or 0),
                "y1": float(bb.findtext("ymin") or 0),
                "x2": float(bb.findtext("xmax") or 0),
                "y2": float(bb.findtext("ymax") or 0),
                "name": name,
            })
        images.append({"file": full, "width": width, "height": height, "boxes": boxes})
    return classes, images, "voc"


def detect_format(root):
    root = Path(root)
    native = root / "annotations.json"
    if native.is_file():
        try:
            data = json.loads(native.read_text(encoding="utf-8"))
            if isinstance(data, dict) and "images" in data and "annotations" not in data:
                return "native"
            if isinstance(data, dict) and "images" in data and "annotations" in data:
                return "coco"
        except Exception:
            pass
    if _find_coco(root):
        return "coco"
    if any(root.rglob("*.xml")):
        return "voc"
    if any(root.rglob("*.txt")):
        return "yolo"
    return "native"


def load_detection_dataset(root, fmt=None):
    fmt = fmt or detect_format(root)
    if fmt == "coco":
        return load_coco(root)
    if fmt == "voc":
        return load_voc(root)
    if fmt == "yolo":
        return load_yolo(root)
    if (Path(root) / "annotations.json").is_file():
        return load_native(root)
    classes = load_classes(root)
    images = []
    for p in Path(root).rglob("*"):
        if p.is_file() and _is_image(p):
            w, h = _read_image_size(p)
            images.append({"file": str(p), "width": w, "height": h, "boxes": []})
    return classes, images, "native"


def validate_boxes(images, classes):
    issues = []
    for item in images:
        w, h = item["width"], item["height"]
        for i, box in enumerate(item["boxes"]):
            if box["x2"] <= box["x1"] or box["y2"] <= box["y1"]:
                issues.append({"file": item["file"], "index": i, "reason": "empty"})
            if box["x1"] < -1 or box["y1"] < -1 or box["x2"] > w + 1 or box["y2"] > h + 1:
                issues.append({"file": item["file"], "index": i, "reason": "outside"})
            if classes and not (0 <= int(box["cls"]) < len(classes)):
                issues.append({"file": item["file"], "index": i, "reason": "class"})
    return issues


def inspect_detection_dataset(root):
    classes, images, fmt = load_detection_dataset(root)
    corrupt = []
    valid = []
    hashes = {}
    duplicates = []
    for item in images:
        try:
            if not item["width"] or not item["height"]:
                item["width"], item["height"] = _read_image_size(item["file"])
            digest = _sha256(item["file"])
            if digest in hashes:
                duplicates.append({"file": item["file"], "duplicateOf": hashes[digest]})
            else:
                hashes[digest] = item["file"]
            valid.append(item)
        except Exception as exc:
            corrupt.append({"file": item["file"], "error": str(exc)[:120]})
    unlabeled = [im["file"] for im in valid if not im["boxes"]]
    counts = {name: 0 for name in classes}
    for im in valid:
        for box in im["boxes"]:
            name = classes[box["cls"]] if 0 <= box["cls"] < len(classes) else str(box["cls"])
            counts[name] = counts.get(name, 0) + 1
    issues = validate_boxes(valid, classes)
    return {
        "folder": str(root),
        "format": fmt,
        "classes": classes,
        "images": len(valid),
        "boxes": sum(len(im["boxes"]) for im in valid),
        "unlabeled": unlabeled,
        "classCounts": counts,
        "corrupted": corrupt,
        "duplicates": duplicates,
        "issues": issues,
        "samples": [
            {
                "file": im["file"],
                "width": im["width"],
                "height": im["height"],
                "boxes": im["boxes"][:20],
            }
            for im in valid[:12]
        ],
    }


def save_native(root, classes, images):
    root = Path(root)
    root.mkdir(parents=True, exist_ok=True)
    payload = {
        "classes": list(classes),
        "images": [
            {
                "file": os.path.relpath(im["file"], root) if str(im["file"]).startswith(str(root)) else im["file"],
                "width": im["width"],
                "height": im["height"],
                "boxes": im["boxes"],
            }
            for im in images
        ],
    }
    path = root / "annotations.json"
    tmp = root / "annotations.json.tmp"
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)
    (root / "classes.txt").write_text("\n".join(classes) + ("\n" if classes else ""), encoding="utf-8")
    return str(path)


def export_yolo(root, classes, images, dest):
    dest = Path(dest)
    (dest / "images").mkdir(parents=True, exist_ok=True)
    (dest / "labels").mkdir(parents=True, exist_ok=True)
    (dest / "classes.txt").write_text("\n".join(classes) + "\n", encoding="utf-8")
    for im in images:
        src = Path(im["file"])
        target = dest / "images" / src.name
        if src.resolve() != target.resolve():
            target.write_bytes(src.read_bytes())
        lines = []
        for box in im["boxes"]:
            cx, cy, w, h = _xyxy_to_yolo(box, im["width"], im["height"])
            lines.append(f"{int(box['cls'])} {cx:.6f} {cy:.6f} {w:.6f} {h:.6f}")
        (dest / "labels" / (src.stem + ".txt")).write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")
    return str(dest)


def export_coco(classes, images, dest):
    dest = Path(dest)
    dest.mkdir(parents=True, exist_ok=True)
    img_dir = dest / "images"
    img_dir.mkdir(parents=True, exist_ok=True)
    coco = {
        "images": [],
        "annotations": [],
        "categories": [{"id": i + 1, "name": name} for i, name in enumerate(classes)],
    }
    ann_id = 1
    for i, im in enumerate(images, 1):
        src = Path(im["file"])
        target = img_dir / src.name
        if src.resolve() != target.resolve():
            target.write_bytes(src.read_bytes())
        coco["images"].append({"id": i, "file_name": src.name, "width": im["width"], "height": im["height"]})
        for box in im["boxes"]:
            coco["annotations"].append({
                "id": ann_id,
                "image_id": i,
                "category_id": int(box["cls"]) + 1,
                "bbox": [box["x1"], box["y1"], max(0, box["x2"] - box["x1"]), max(0, box["y2"] - box["y1"])],
                "area": max(0, box["x2"] - box["x1"]) * max(0, box["y2"] - box["y1"]),
                "iscrowd": 0,
            })
            ann_id += 1
    path = dest / "annotations.json"
    path.write_text(json.dumps(coco, ensure_ascii=False), encoding="utf-8")
    return str(path)


def export_voc(classes, images, dest):
    dest = Path(dest)
    dest.mkdir(parents=True, exist_ok=True)
    for im in images:
        src = Path(im["file"])
        target = dest / src.name
        if src.resolve() != target.resolve():
            target.write_bytes(src.read_bytes())
        ann = ET.Element("annotation")
        ET.SubElement(ann, "filename").text = src.name
        size = ET.SubElement(ann, "size")
        ET.SubElement(size, "width").text = str(im["width"])
        ET.SubElement(size, "height").text = str(im["height"])
        ET.SubElement(size, "depth").text = "3"
        for box in im["boxes"]:
            obj = ET.SubElement(ann, "object")
            name = classes[box["cls"]] if 0 <= box["cls"] < len(classes) else str(box["cls"])
            ET.SubElement(obj, "name").text = name
            bb = ET.SubElement(obj, "bndbox")
            ET.SubElement(bb, "xmin").text = str(int(round(box["x1"])))
            ET.SubElement(bb, "ymin").text = str(int(round(box["y1"])))
            ET.SubElement(bb, "xmax").text = str(int(round(box["x2"])))
            ET.SubElement(bb, "ymax").text = str(int(round(box["y2"])))
        ET.ElementTree(ann).write(dest / (Path(im["file"]).stem + ".xml"), encoding="utf-8")
    return str(dest)


def convert_detection_dataset(root, dest, target):
    classes, images, _ = load_detection_dataset(root)
    if target == "yolo":
        return export_yolo(root, classes, images, dest)
    if target == "coco":
        return export_coco(classes, images, dest)
    if target == "voc":
        return export_voc(classes, images, dest)
    save_native(dest, classes, images)
    return str(dest)


def split_detection_dataset(images, val_ratio=0.15, test_ratio=0.15, seed=7):
    import random
    rng = random.Random(seed)
    items = list(images)
    rng.shuffle(items)
    n = len(items)
    n_test = int(round(n * test_ratio)) if n >= 5 else 0
    n_val = int(round(n * val_ratio)) if n >= 3 else 0
    test = items[:n_test]
    val = items[n_test:n_test + n_val]
    train = items[n_test + n_val:]
    if not train:
        train = items
        val = items[:1]
        test = items[:1]
    if not val:
        val = train[:1]
    if not test:
        test = val
    return train, val, test


def find_split_leakage(train, test):
    train_hash = {_sha256(im["file"]): im["file"] for im in train}
    leaks = []
    for im in test:
        digest = _sha256(im["file"])
        if digest in train_hash:
            leaks.append({"file": im["file"], "duplicateOf": train_hash[digest]})
    return leaks
