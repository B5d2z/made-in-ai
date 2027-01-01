import csv, hashlib, json, os, random, re, shutil, sqlite3, struct, sys, time, uuid
import urllib.error, urllib.parse, urllib.request
from dataclean import ARABIC, LATIN, ROLES, CATEGORIES, Damaged, category_of, clean, decode, language_of, strings

HUB = os.environ.get("MIA_HF_ENDPOINT", "https://huggingface.co").rstrip("/")
VIEWER = os.environ.get("MIA_HF_VIEWER", "https://datasets-server.huggingface.co").rstrip("/")
FORMATS = (".jsonl", ".json", ".csv", ".txt", ".parquet")
MAX_ERRORS = 50
MAX_RECORD = 16 * 1024 * 1024

def emit(kind, **data):
    print(json.dumps({"type": kind, **data}, ensure_ascii=False, default=str), flush=True)

class Throttle:
    def __init__(self):
        self.last = 0

    def __call__(self, **data):
        now = time.time()
        if now - self.last >= 0.3:
            self.last = now
            emit("progress", **data)


def read_jsonl(path):
    done = number = 0
    with open(path, "rb") as f:
        while True:
            raw = f.readline(MAX_RECORD + 1)
            if not raw:
                return
            number += 1
            done += len(raw)
            if len(raw) > MAX_RECORD:
                while raw and not raw.endswith(b"\n"):
                    raw = f.readline(MAX_RECORD)
                    done += len(raw)
                yield number, None, "السطر أكبر من الحد المسموح", done
                continue
            try:
                text = decode(raw)[0].strip()
                if not text:
                    continue
                yield number, json.loads(text), None, done
            except UnicodeDecodeError:
                yield number, None, "ترميز غير صالح (المطلوب UTF-8)", done
            except ValueError as e:
                yield number, None, "JSON غير صالح: " + str(e), done

def read_json(path):
    decoder = json.JSONDecoder()
    with open(path, "rb") as probe:
        head_bytes = probe.read(1 << 20)
    try:
        head_bytes.decode("utf-8-sig")
        encoding = "utf-8-sig"
    except UnicodeDecodeError as e:
        encoding = "utf-8-sig" if e.start > len(head_bytes) - 4 else "cp1256"
    with open(path, "r", encoding=encoding, errors="replace") as f:
        buf, pos, consumed, line, eof = f.read(1 << 20), 0, 0, 1, False
        start = buf.find("[")
        head = buf.lstrip()[:1]
        if head == "{" and not re.match(r'\s*\{\s*"(data|rows|examples|items)"\s*:\s*\[', buf):
            yield from read_jsonl(path)
            return
        if start < 0:
            yield 1, None, "الملف ليس مصفوفة JSON", 0
            return
        pos = start + 1
        while True:
            while True:
                while pos < len(buf) and buf[pos] in " \t\r\n,":
                    line += buf[pos] == "\n"
                    pos += 1
                if pos < len(buf) or eof:
                    break
                more = f.read(1 << 20)
                eof = not more
                consumed += pos
                buf, pos = buf[pos:] + more, 0
            if pos >= len(buf):
                yield line, None, "نهاية غير متوقعة: القوس ] مفقود", consumed
                return
            if buf[pos] == "]":
                return
            try:
                value, end = decoder.raw_decode(buf, pos)
                if end == len(buf) and not eof:
                    raise ValueError("partial")
            except ValueError as e:
                if not eof and len(buf) - pos < MAX_RECORD:
                    more = f.read(1 << 20)
                    eof = not more
                    consumed += pos
                    buf, pos = buf[pos:] + more, 0
                    continue
                yield line, None, "JSON غير صالح: " + str(e), consumed + pos
                return
            yield line, value, None, consumed + end
            line += buf.count("\n", pos, end)
            pos = end

def read_csv(path):
    csv.field_size_limit(MAX_RECORD)
    done = [0]

    def lines(f):
        for raw in f:
            done[0] += len(raw)
            try:
                yield decode(raw)[0]
            except UnicodeDecodeError:
                yield raw.decode("utf-8", "replace")

    with open(path, "rb") as f:
        reader = csv.DictReader(lines(f))
        try:
            for row in reader:
                extra = row.pop(None, None)
                error = "عدد الأعمدة أكبر من رأس الملف" if extra else None
                yield reader.line_num, row, error, done[0]
        except csv.Error as e:
            yield reader.line_num, None, "CSV غير صالح: " + str(e), done[0]

def read_parquet(path):
    import pyarrow.parquet as pq
    size = os.path.getsize(path)
    pf = pq.ParquetFile(path)
    total = max(1, pf.metadata.num_rows)
    number = 0
    for batch in pf.iter_batches(batch_size=512):
        for row in batch.to_pylist():
            number += 1
            yield number, row, None, size * number // total

def read_txt(path, kind):
    done = number = first = 0
    block, question = [], None
    with open(path, "rb") as f:
        for raw in f:
            number += 1
            done += len(raw)
            try:
                text = decode(raw)[0].strip()
            except UnicodeDecodeError:
                text = raw.decode("utf-8", "replace").strip()
            if kind == "train":
                if text:
                    first = first or number
                    block.append(text)
                if block and (not text or sum(map(len, block)) > 200_000):
                    yield first, {"text": "\n".join(block)}, None, done
                    block, first = [], 0
                continue
            if not text or text.startswith("#"):
                continue
            answer = re.match(r"^(?:ج|A)\s*[:：]\s*(.*)$", text)
            if answer and question:
                question[1]["answer"] = answer.group(1)
                continue
            if question:
                yield question[0], question[1], None, done
            question = (number, {"question": re.sub(r"^(?:س|Q)\s*[:：]\s*", "", text)})
    if block:
        yield first, {"text": "\n".join(block)}, None, done
    if question:
        yield question[0], question[1], None, done

def records(path, kind="train"):
    ext = os.path.splitext(path)[1].lower()
    if ext == ".jsonl":
        return read_jsonl(path)
    if ext == ".json":
        return read_json(path)
    if ext == ".csv":
        return read_csv(path)
    if ext == ".parquet":
        return read_parquet(path)
    if ext == ".txt":
        return read_txt(path, kind)
    raise ValueError("صيغة غير مدعومة: " + ext)


def text_of(value):
    if value is None:
        return ""
    if isinstance(value, (dict, list)):
        return json.dumps(value, ensure_ascii=False, default=str) if value else ""
    return str(value).strip(" \t\r\n")

def pick(o, *keys):
    for key in keys:
        value = text_of(o.get(key))
        if value:
            return value
    return ""

EMPTY = "سجل فارغ"

def turns_of(items):
    out = []
    for item in items:
        if not isinstance(item, dict):
            return None
        role = ROLES.get(str(item.get("role") or item.get("from") or "").lower())
        content = clean(text_of(item.get("content") if item.get("content") is not None else item.get("value")))
        if not role:
            return None
        if content:
            out.append({"role": role, "content": content})
    return out

def normalize(o, kind):
    if isinstance(o, str):
        o = {"text" if kind == "train" else "question": o}
    if not isinstance(o, dict):
        return None, "السجل ليس كائناً"
    o = {str(k).strip().lower(): v for k, v in o.items()}
    if not any(text_of(v) for v in o.values()):
        return None, EMPTY
    try:
        items = o.get("messages") if isinstance(o.get("messages"), list) else o.get("conversations")
        if isinstance(items, list):
            turns = turns_of(items)
            roles = {t["role"] for t in turns or []}
            if not {"user", "assistant"} <= roles:
                return None, "محادثة ناقصة: يلزم دور user ودور assistant"
            if kind == "train":
                return {"messages": turns}, None
            o = {"question": next(t["content"] for t in turns if t["role"] == "user"),
                 "answer": next(t["content"] for t in turns if t["role"] == "assistant")}
        def take(*keys):
            return clean(pick(o, *keys))
        if kind != "train":
            q = take("question", "prompt", "instruction", "input", "text")
            if not q:
                return None, "لا يوجد سؤال (question)"
            out = {"question": q}
            answer, category = take("answer", "response", "output", "completion"), take("category", "topic")
            if answer:
                out["answer"] = answer
            if category:
                out["category"] = category
            return out, None
        p = take("prompt", "instruction", "question")
        extra = take("input")
        p = p + "\n\n" + extra if p and extra else p or extra
        r = take("response", "output", "answer", "completion")
        chosen, rejected = take("chosen"), take("rejected")
        if "chosen" in o or "rejected" in o:
            if not (p and chosen and rejected) or chosen == rejected:
                return None, "بيانات تفضيل ناقصة: يلزم prompt و chosen و rejected مختلفة"
            return {"prompt": p, "chosen": chosen, "rejected": rejected}, None
        if p and r:
            return {"prompt": p, "response": r}, None
        text = take("text", "content", "article", "body")
        if text:
            return {"text": text}, None
        if p or r:
            return None, "سؤال بلا إجابة أو إجابة بلا سؤال"
        if any(k in o for k in ("text", "content", "article", "body", "prompt", "response", "question", "answer")):
            return None, EMPTY
        return None, "أعمدة غير معروفة: " + "، ".join(list(o)[:6])
    except Damaged as e:
        return None, str(e)

FIELD = re.compile(r"\{([^{}\n]+)\}")

def render(template, row, defaults):
    found = []

    def fill(match):
        name = match.group(1).strip()
        value = text_of(row.get(name))
        if value:
            found.append(name)
        return value or text_of(defaults.get(name))

    result = FIELD.sub(fill, template).strip()
    return result, bool(found) or not FIELD.search(template)

def apply_template(row, template, kind):
    if not isinstance(row, dict):
        return None, "السجل ليس كائناً"
    defaults = template.get("defaults") or {}
    prompt, has_p = render(template.get("prompt", ""), row, defaults)
    response, has_r = render(template.get("response", ""), row, defaults)
    needs_response = kind == "train"
    if not has_p or not prompt or (needs_response and (not has_r or not response)):
        return None, "سجل فارغ بعد تطبيق القالب"
    if kind == "train":
        return {"prompt": prompt, "response": response}, None
    return {"question": prompt, **({"answer": response} if has_r and response else {})}, None

def key_of(record):
    joined = "\x1f".join(" ".join(str(record.get(k, "")).split()).casefold()
                         for k in ("prompt", "question", "response", "answer", "text", "chosen", "rejected", "messages"))
    return hashlib.blake2b(joined.encode("utf-8"), digest_size=16).digest()


def folder(root, dataset_id):
    if not re.fullmatch(r"ds-[a-f0-9]{12}", dataset_id or ""):
        raise ValueError("معرّف مجموعة البيانات غير صالح")
    return os.path.join(root, dataset_id)

def load_meta(root, dataset_id):
    with open(os.path.join(folder(root, dataset_id), "meta.json"), encoding="utf-8") as f:
        return json.load(f)

def save_json(path, value):
    with open(path + ".tmp", "w", encoding="utf-8") as f:
        json.dump(value, f, ensure_ascii=False)
    os.replace(path + ".tmp", path)

def allowed_categories(classes, rows):
    if not rows:
        return []
    out = []
    if classes["preference"] == rows:
        out.append("preference")
    if classes["preference"] == 0:
        out.append("raw")
        if classes["raw"] == 0:
            out += ["instruction", "conversation"]
    return out

class Writer:

    def __init__(self, root, job, dedupe=False):
        os.makedirs(root, exist_ok=True)
        self.root, self.tmp = root, os.path.join(root, ".tmp-" + job)
        os.makedirs(self.tmp)
        self.data = open(os.path.join(self.tmp, "data.jsonl"), "wb")
        self.index = open(os.path.join(self.tmp, "index.bin"), "wb")
        self.rows = self.size = self.duplicates = 0
        self.classes = dict.fromkeys(CATEGORIES, 0)
        self.arabic = self.latin = self.tokens = 0
        self.repeated = []
        self.line = None
        self.db = None
        if dedupe:
            self.db = sqlite3.connect(os.path.join(self.tmp, "seen.db"))
            self.db.execute("PRAGMA journal_mode=OFF")
            self.db.execute("PRAGMA synchronous=OFF")
            self.db.execute("CREATE TABLE seen(k BLOB PRIMARY KEY) WITHOUT ROWID")

    def add(self, record):
        if self.db and not self.db.execute("INSERT OR IGNORE INTO seen VALUES(?)", (key_of(record),)).rowcount:
            self.duplicates += 1
            if len(self.repeated) < 10 and self.line:
                self.repeated.append(self.line)
            return
        self.count(record)
        line = (json.dumps(record, ensure_ascii=False) + "\n").encode("utf-8", "replace")
        self.index.write(struct.pack("<q", self.size))
        self.data.write(line)
        self.size += len(line)
        self.rows += 1

    def count(self, record):
        kind = category_of(record)
        if kind:
            self.classes[kind] += 1
        for text in strings(record):
            self.tokens += max(1, len(text) // 3)
            if self.rows % 20 == 0:
                sample = text[:2000]
                self.arabic += len(ARABIC.findall(sample))
                self.latin += len(LATIN.findall(sample))

    def stats(self, meta):
        if meta.get("kind") != "train":
            return {"language": language_of(self.arabic, self.latin), "tokens": self.tokens}
        present = {k for k, v in self.classes.items() if v}
        if present and present <= {"instruction", "conversation"}:
            category = "conversation" if self.classes["conversation"] >= self.classes["instruction"] else "instruction"
        elif len(present) == 1:
            category = next(iter(present))
        else:
            category = "unknown"
        if meta.get("manual") and meta.get("category") in allowed_categories(self.classes, self.rows):
            category = meta["category"]
        return {"category": category, "classes": self.classes, "allowed": allowed_categories(self.classes, self.rows),
                "language": language_of(self.arabic, self.latin), "tokens": self.tokens}

    def close(self):
        self.data.close()
        self.index.close()
        if self.db:
            self.db.close()
            os.remove(os.path.join(self.tmp, "seen.db"))
            self.db = None

    def publish(self, meta, dataset_id=None):
        self.close()
        dataset_id = dataset_id or "ds-" + uuid.uuid4().hex[:12]
        meta = {**meta, **self.stats(meta), "id": dataset_id, "rows": self.rows, "size": self.size, "updated": int(time.time() * 1000)}
        save_json(os.path.join(self.tmp, "meta.json"), meta)
        target = folder(self.root, dataset_id)
        if os.path.exists(target):
            old = target + ".old"
            os.replace(target, old)
            os.replace(self.tmp, target)
            shutil.rmtree(old, ignore_errors=True)
        else:
            os.replace(self.tmp, target)
        return meta

    def discard(self):
        self.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

REASONS = {
    "empty": ("سجلات فارغة", "احذف الأسطر الفارغة أو املأ الحقول المطلوبة."),
    "duplicate": ("سجلات مكررة", "لا حاجة لإجراء: أُبقيت نسخة واحدة."),
    "damaged": ("سجلات تالفة (JSON أو ترميز)", "احفظ الملف بترميز UTF-8 وتأكد أن كل سطر كائن JSON مكتمل."),
    "structure": ("بنية غير مكتملة", "استخدم الأعمدة prompt/response أو text أو messages، أو فعّل تحويل الأعمدة بقالب."),
    "mismatch": ("تصنيف مختلف عن بقية الملف", "افصل كل نوع من البيانات في ملف مستقل."),
}

def reason_of(message):
    if message in (EMPTY, "سجل فارغ بعد تطبيق القالب"):
        return "empty"
    if message.startswith(("JSON", "ترميز", "النص يحتوي", "السطر أكبر", "CSV", "نهاية", "الملف ليس")):
        return "damaged"
    return "structure"

def process(paths, kind, template, sink, limit=0, at=None):
    total = sum(os.path.getsize(p) for p in paths) or 1
    before = valid = seen = 0
    excluded = dict.fromkeys(REASONS, 0)
    errors, progress = [], Throttle()
    for path in paths:
        for line, value, error, consumed in records(path, kind):
            record = None
            seen += 1
            if not error:
                try:
                    if template:
                        record, error = apply_template(value, template, kind)
                        if record:
                            record, error = normalize(record, kind)
                    else:
                        record, error = normalize(value, kind)
                except Damaged as e:
                    error = str(e)
            if error:
                reason = reason_of(error)
                excluded[reason] += 1
                if reason != "empty" and len(errors) < MAX_ERRORS:
                    errors.append({"file": os.path.basename(path), "line": line, "message": error})
            else:
                valid += 1
                if at:
                    at(line)
                sink(record)
            progress(percent=round(min(99.0, 100 * (before + consumed) / total), 1), rows=valid,
                     invalid=excluded["damaged"] + excluded["structure"])
            if limit and valid >= limit:
                return {"before": seen, "valid": valid, "excluded": excluded, "errors": errors}
        before += os.path.getsize(path)
    return {"before": seen, "valid": valid, "excluded": excluded, "errors": errors}

def cmd_inspect(a):
    columns, sample = [], []
    for path in a["paths"][:1]:
        for _, value, error, _ in records(path, a.get("kind", "train")):
            if error:
                continue
            row = value if isinstance(value, dict) else {"question": value}
            columns += [k for k in row if k not in columns]
            sample.append({k: text_of(v)[:600] for k, v in row.items()})
            if len(sample) >= 100:
                break
    return {"columns": columns, "sample": sample[:8]}

def cmd_preview(a):
    out = []
    for path in a["paths"][:1]:
        for _, value, error, _ in records(path, a.get("kind", "train")):
            if error:
                continue
            record, _ = apply_template(value, a["template"], a.get("kind", "train"))
            if record:
                out.append({k: v[:600] for k, v in record.items()})
            if len(out) >= 8:
                break
    return {"sample": out}

def cmd_import(a):
    if "text" in a:
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "input." + (a.get("format") if a.get("format") in ("jsonl", "json", "csv", "txt") else "txt"))
            with open(path, "w", encoding="utf-8", newline="") as f:
                f.write(a.pop("text"))
            return cmd_import({**a, "paths": [path], "source": a.get("source", "text")})
    kind = a.get("kind", "train")
    writer = Writer(a["root"], a["job"], dedupe=True)
    try:
        def at(line):
            writer.line = line
        report = process(a["paths"], kind, a.get("template"), writer.add, int(a.get("limit") or 0), at)
        excluded = report["excluded"]
        excluded["duplicate"] = writer.duplicates
        broken = excluded["damaged"] + excluded["structure"]
        considered = report["before"] - excluded["empty"]
        meta = {"name": a["name"], "kind": kind, "source": a.get("source", "file"), "origin": a.get("origin", "")}
        rejection = None
        if not writer.rows:
            rejection = "لا يوجد أي سجل صالح بعد التنظيف"
        elif broken > considered / 2:
            rejection = "أكثر من نصف السجلات تالف أو غير مفهوم البنية"

        removed = 0
        if not rejection and kind == "train" and writer.stats(meta)["category"] == "unknown":
            groups = {"raw": ("raw",), "preference": ("preference",), "conversation": ("instruction", "conversation")}
            name, keep = max(groups.items(), key=lambda g: sum(writer.classes[c] for c in g[1]))
            if sum(writer.classes[c] for c in keep) * 2 <= writer.rows:
                rejection = "تعذّر تحديد تصنيف البيانات لأنها خليط من أنواع مختلفة"
            else:
                writer.close()
                filtered = Writer(a["root"], a["job"] + "-f")
                with open(os.path.join(writer.tmp, "data.jsonl"), "rb") as f:
                    for line in f:
                        record = json.loads(line)
                        if category_of(record) in keep:
                            filtered.add(record)
                        else:
                            removed += 1
                filtered.duplicates = writer.duplicates
                writer.discard()
                writer = filtered
        excluded["mismatch"] = removed
        summary = {
            "before": report["before"], "after": 0 if rejection else writer.rows, "excluded": excluded,
            "sizeBefore": sum(os.path.getsize(p) for p in a["paths"]), "errors": report["errors"],
            "duplicateLines": writer.repeated,
            "reasons": [{"code": k, "count": v, "label": REASONS[k][0], "fix": REASONS[k][1]} for k, v in excluded.items() if v],
            "rejection": rejection,
        }
        if rejection:
            writer.discard()
            return {"ok": False, "report": summary}
        summary["sizeAfter"] = writer.size
        meta = writer.publish({**meta, "created": int(time.time() * 1000), "sizeBefore": summary["sizeBefore"],
                               "invalid": report["before"] - writer.rows, "duplicates": writer.duplicates,
                               "status": "cleaned" if report["before"] != writer.rows else "verified", "report": summary})
        return {"ok": True, "dataset": meta, "report": summary}
    except BaseException:
        writer.discard()
        raise

def offsets(root, dataset_id, start, count):
    with open(os.path.join(folder(root, dataset_id), "index.bin"), "rb") as f:
        f.seek(start * 8)
        raw = f.read(count * 8)
    return [v[0] for v in struct.iter_unpack("<q", raw)]

def data_path(root, dataset_id):
    return os.path.join(folder(root, dataset_id), "data.jsonl")

def cmd_page(a):
    meta = load_meta(a["root"], a["id"])
    start, limit = max(0, int(a.get("cursor", 0))), min(100, int(a.get("limit", 25)))
    query = (a.get("query") or "").casefold()
    out, row, began = [], start, time.time()
    if start < meta["rows"]:
        with open(data_path(a["root"], a["id"]), "rb") as f:
            f.seek(offsets(a["root"], a["id"], start, 1)[0])
            while len(out) < limit and row < meta["rows"] and time.time() - began < 4:
                record = json.loads(f.readline())
                if not query or any(query in str(v).casefold() for v in record.values()):
                    out.append({"row": row, "record": {k: (v[:2000] if isinstance(v, str) else v) for k, v in record.items()},
                                "truncated": any(isinstance(v, str) and len(v) > 2000 for v in record.values())})
                row += 1
    return {"items": out, "next": row if row < meta["rows"] else None, "total": meta["rows"]}

def cmd_sample(a):
    meta = load_meta(a["root"], a["id"])
    picks = random.sample(range(meta["rows"]), min(int(a.get("count", 1)), meta["rows"], 5000))
    out = []
    with open(data_path(a["root"], a["id"]), "rb") as f:
        for row in picks:
            f.seek(offsets(a["root"], a["id"], row, 1)[0])
            out.append({"row": row, "record": json.loads(f.readline())})
    if a.get("name"):
        writer = Writer(a["root"], a["job"])
        for item in out:
            writer.add(item["record"])
        return {"dataset": writer.publish({**meta, "report": None, "name": a["name"], "source": "sample", "created": int(time.time() * 1000)})}
    return {"items": out}

def rewrite(a, sources, meta, dataset_id=None, dedupe=False, change=None, extra=()):
    writer = Writer(a["root"], a["job"], dedupe)
    try:
        total = sum(load_meta(a["root"], s)["rows"] for s in sources) or 1
        progress, seen = Throttle(), 0
        for source in sources:
            with open(data_path(a["root"], source), "rb") as f:
                for row, line in enumerate(f):
                    record = json.loads(line)
                    if change and row in change:
                        record = change[row]
                    if record is not None:
                        writer.add(record)
                    seen += 1
                    progress(percent=round(100 * seen / total, 1), rows=writer.rows)
        for record in extra:
            writer.add(record)
        return writer.publish({**meta, "duplicates": writer.duplicates}, dataset_id)
    except BaseException:
        writer.discard()
        raise

def cmd_edit(a):
    meta = load_meta(a["root"], a["id"])
    def checked(record):
        value, error = normalize(record, meta["kind"])
        if error:
            raise ValueError(error)
        return value
    change = {int(k): (None if v is None else checked(v)) for k, v in (a.get("set") or {}).items()}
    added = [checked(r) for r in a.get("add") or []]
    return {"dataset": rewrite(a, [a["id"]], meta, a["id"], change=change, extra=added)}

def cmd_classify(a):
    meta = load_meta(a["root"], a["id"])
    writer = Writer.__new__(Writer)
    writer.classes = dict.fromkeys(CATEGORIES, 0)
    writer.arabic = writer.latin = writer.tokens = writer.rows = 0
    total, done, progress = os.path.getsize(data_path(a["root"], a["id"])) or 1, 0, Throttle()
    with open(data_path(a["root"], a["id"]), "rb") as f:
        for line in f:
            done += len(line)
            writer.count(json.loads(line))
            writer.rows += 1
            progress(percent=round(100 * done / total, 1))
    meta.update(writer.stats(meta))
    save_json(os.path.join(folder(a["root"], a["id"]), "meta.json"), meta)
    return {"dataset": meta}

def cmd_category(a):
    meta = load_meta(a["root"], a["id"])
    if a["category"] not in meta.get("allowed", []):
        raise ValueError("بنية السجلات لا تسمح بهذا التصنيف")
    meta.update(category=a["category"], manual=True)
    save_json(os.path.join(folder(a["root"], a["id"]), "meta.json"), meta)
    return {"dataset": meta}

def cmd_dedupe(a):
    return {"dataset": rewrite(a, [a["id"]], load_meta(a["root"], a["id"]), a["id"], dedupe=True)}

def cmd_merge(a):
    metas = [load_meta(a["root"], i) for i in a["ids"]]
    groups = {("conversation" if m.get("category") == "instruction" else m.get("category")) for m in metas if m["kind"] == "train"}
    if len(groups) > 1:
        raise ValueError("لا يمكن دمج تصنيفات غير متوافقة")
    kinds = {m["kind"] for m in metas}
    if len(kinds) != 1:
        raise ValueError("لا يمكن دمج أنواع مختلفة (تدريب / أسئلة / اختبار)")
    meta = {"name": a["name"], "kind": kinds.pop(), "source": "merge", "origin": "", "invalid": 0,
            "status": "verified", "created": int(time.time() * 1000)}
    return {"dataset": rewrite(a, a["ids"], meta, dedupe=a.get("dedupe", True))}

def cmd_create(a):
    writer = Writer(a["root"], a["job"])
    try:
        for item in a.get("records") or []:
            record, error = normalize(item, a.get("kind", "train"))
            if error:
                raise ValueError(error)
            writer.add(record)
        return {"dataset": writer.publish({
            "name": a["name"], "kind": a.get("kind", "train"), "source": a.get("source", "manual"), "origin": a.get("origin", ""),
            "created": int(time.time() * 1000), "invalid": 0, "duplicates": 0, "status": "verified"})}
    except BaseException:
        writer.discard()
        raise

def cmd_export(a):
    source, target = data_path(a["root"], a["id"]), a["dest"]
    total, done, progress = os.path.getsize(source) or 1, 0, Throttle()
    with open(source, "rb") as src, open(target + ".part", "wb") as dst:
        while chunk := src.read(4 << 20):
            dst.write(chunk)
            done += len(chunk)
            progress(percent=round(100 * done / total, 1))
    os.replace(target + ".part", target)
    return {"path": target}


class SafeRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        new = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new and urllib.parse.urlsplit(newurl).netloc != urllib.parse.urlsplit(req.full_url).netloc:
            new.remove_header("Authorization")
        return new

def open_url(url, headers=None):
    headers = {"User-Agent": "Made-In-AI", **(headers or {})}
    token = os.environ.get("HF_TOKEN")
    if token and urllib.parse.urlsplit(url).netloc in {urllib.parse.urlsplit(x).netloc for x in (HUB, VIEWER)}:
        headers["Authorization"] = "Bearer " + token
    try:
        return urllib.request.build_opener(SafeRedirect).open(urllib.request.Request(url, headers=headers), timeout=60)
    except urllib.error.HTTPError as e:
        if e.code in (401, 403):
            raise ValueError("تتطلب هذه البيانات صلاحية وصول: وافق على شروطها في صفحتها وأضف HF Token صالحاً") from e
        if e.code == 404:
            raise ValueError("لم يتم العثور على مجموعة البيانات أو الملف") from e
        raise

def get_json(url, optional=False):
    try:
        with open_url(url) as r:
            return json.load(r)
    except (urllib.error.URLError, ValueError, OSError):
        if optional:
            return None
        raise

def repo_id(value):
    value = value.strip().split("?")[0].rstrip("/")
    match = re.search(r"/datasets/([\w.-]+(?:/[\w.-]+)?)", value)
    value = match.group(1) if match else value
    if not re.fullmatch(r"[\w-][\w.-]*(/[\w-][\w.-]*)?", value):
        raise ValueError("رابط أو معرّف مجموعة البيانات غير صالح")
    return value

def tree(repo):
    url = f"{HUB}/api/datasets/{repo}/tree/main?recursive=true"
    out = []
    while url and len(out) < 20000:
        with open_url(url) as r:
            out += json.load(r)
            link = re.search(r'<([^>]+)>;\s*rel="next"', r.headers.get("Link") or "")
            url = link.group(1) if link else None
    return out

def hf_files(repo):
    groups = {}
    converted = get_json(f"{VIEWER}/parquet?dataset={urllib.parse.quote(repo)}", True)
    for item in (converted or {}).get("parquet_files") or []:
        groups.setdefault(item["config"], {}).setdefault(item["split"], []).append(
            {"name": f"{item['config']}/{item['split']}/{item['filename']}", "url": item["url"], "size": item.get("size") or 0})
    if groups and not (converted or {}).get("partial"):
        return groups
    groups = {}
    for item in tree(repo):
        path = item.get("path", "")
        if item.get("type") != "file" or not path.lower().endswith(FORMATS):
            continue
        base = path.rsplit("/", 1)[-1].lower()
        if base in ("readme.txt", "dataset_info.json", "dataset_infos.json", "requirements.txt"):
            continue
        split = next((s for s in ("train", "validation", "test") if re.search(rf"(^|[/_.-]){s}([/_.-]|$)", path.lower())),
                     "validation" if re.search(r"(^|[/_.-])(dev|valid)([/_.-]|$)", path.lower()) else "train")
        groups.setdefault("default", {}).setdefault(split, []).append({
            "name": path, "size": (item.get("lfs") or item).get("size") or 0,
            "url": f"{HUB}/datasets/{repo}/resolve/main/{urllib.parse.quote(path)}"})
    return groups

def cmd_hf_info(a):
    repo = repo_id(a["repo"])
    info = get_json(f"{HUB}/api/datasets/{repo}")
    card = info.get("cardData") or {}
    size = get_json(f"{VIEWER}/size?dataset={urllib.parse.quote(repo)}", True)
    rows = {}
    for split in ((size or {}).get("size") or {}).get("splits") or []:
        rows[f"{split['config']}/{split['split']}"] = split.get("num_rows")
    groups = hf_files(repo)
    license_name = card.get("license") or next((t[8:] for t in info.get("tags", []) if t.startswith("license:")), "")
    return {
        "repo": repo, "license": ", ".join(license_name) if isinstance(license_name, list) else license_name,
        "description": re.sub(r"\s+", " ", info.get("description") or card.get("pretty_name") or "").strip()[:700],
        "gated": bool(info.get("gated")),
        "configs": [{"name": c, "splits": [{"name": s, "rows": rows.get(f"{c}/{s}"), "files": len(f),
                                            "size": sum(x["size"] for x in f)} for s, f in splits.items()]}
                    for c, splits in groups.items()],
    }

def download_file(item, target, progress):
    if os.path.isfile(target) and (not item["size"] or os.path.getsize(target) == item["size"]):
        progress(os.path.getsize(target), cached=True)
        return
    os.makedirs(os.path.dirname(target), exist_ok=True)
    part = target + ".part"
    have = os.path.getsize(part) if os.path.exists(part) else 0
    if item["size"] and have >= item["size"]:
        if have == item["size"]:
            os.replace(part, target)
            progress(have, cached=True)
            return
        have = 0
    with open_url(item["url"], {"Range": f"bytes={have}-"} if have else None) as response:
        if have and response.status != 206:
            have = 0
        progress(have, cached=True)
        expected = response.headers.get("Content-Length")
        received = 0
        with open(part, "ab" if have else "wb") as f:
            while chunk := response.read(1 << 18):
                f.write(chunk)
                received += len(chunk)
                progress(len(chunk))
    if (expected and received != int(expected)) or (item["size"] and have + received != item["size"]):
        raise ValueError("انقطع التنزيل قبل اكتماله. أعد المحاولة للاستئناف.")
    os.replace(part, target)

def count_rows(path):
    if path.lower().endswith(".parquet"):
        import pyarrow.parquet as pq
        return pq.ParquetFile(path).metadata.num_rows
    with open(path, "rb") as f:
        return sum(chunk.count(b"\n") for chunk in iter(lambda: f.read(1 << 20), b""))

def hf_download(a):
    repo = repo_id(a["repo"])
    files = hf_files(repo).get(a["config"], {}).get(a["split"])
    if not files:
        raise ValueError("لا توجد ملفات مدعومة لهذا Config / Split")
    cache = os.path.join(a["cache"], repo.replace("/", "--"))
    total = sum(f["size"] for f in files)
    if total and not a.get("limit") and shutil.disk_usage(os.path.dirname(a["cache"])).free < total * 2:
        raise ValueError("لا توجد مساحة كافية على القرص")
    state = {"done": 0, "fresh": 0, "start": time.time()}
    throttle = Throttle()

    def progress(count, cached=False):
        state["done"] += count
        if not cached:
            state["fresh"] += count
        speed = state["fresh"] / max(0.001, time.time() - state["start"])
        throttle(phase="download", bytes=state["done"], total=total, speed=round(speed),
                 percent=round(min(99.0, 100 * state["done"] / total), 1) if total else None,
                 eta=round((total - state["done"]) / speed) if total and speed else None)

    paths, counted, limit = [], 0, int(a.get("limit") or 0)
    for item in files:
        parts = [p for p in item["name"].split("/") if p not in ("", ".", "..")]
        target = os.path.join(cache, *[re.sub(r'[<>:"\\|?*]', "_", p) for p in parts])
        download_file(item, target, progress)
        paths.append(target)
        if limit:
            counted += count_rows(target)
            if counted >= limit * 1.1:
                break
    return paths

def cmd_hf_preview(a):
    repo = repo_id(a["repo"])
    q = urllib.parse.urlencode({"dataset": repo, "config": a["config"], "split": a["split"]})
    data = get_json(f"{VIEWER}/first-rows?{q}", True)
    if data and data.get("rows"):
        rows = [r["row"] for r in data["rows"][:8]]
    else:
        files = hf_files(repo).get(a["config"], {}).get(a["split"]) or []
        small = next((f for f in files if f["name"].lower().endswith((".jsonl", ".csv"))), None)
        if not small:
            raise ValueError("المعاينة غير متوفرة قبل التنزيل لهذه الصيغة")
        with open_url(small["url"]) as r:
            lines = r.read(1 << 18).decode("utf-8", "ignore").splitlines()[:-1]
        rows = ([json.loads(x) for x in lines[:8] if x.strip()] if small["name"].lower().endswith(".jsonl")
                else list(csv.DictReader(lines))[:8])
    columns = []
    for row in rows:
        columns += [k for k in row if k not in columns]
    return {"columns": columns, "sample": [{k: text_of(v)[:600] for k, v in row.items()} for row in rows]}

def normalize_text(text):
    return " ".join(str(text).split()).casefold()


def record_fingerprint(record):
    if not isinstance(record, dict):
        text = str(record)
    else:
        parts = []
        for key in ("prompt", "question", "text", "response", "answer", "chosen", "rejected", "instruction", "output"):
            if record.get(key):
                parts.append(str(record[key]))
        if not parts and isinstance(record.get("messages"), list):
            parts = [str(item.get("content") or "") for item in record["messages"] if isinstance(item, dict)]
        text = "\n".join(parts) if parts else json.dumps(record, ensure_ascii=False, sort_keys=True)
    return normalize_text(text)


def record_prompt_key(record):
    if not isinstance(record, dict):
        return normalize_text(record)
    for key in ("prompt", "question", "text", "instruction"):
        if record.get(key):
            return normalize_text(record[key])
    if isinstance(record.get("messages"), list):
        users = [str(item.get("content") or "") for item in record["messages"] if isinstance(item, dict) and item.get("role") == "user"]
        if users:
            return normalize_text(users[0])
    return record_fingerprint(record)


def load_fingerprints(path, kind="train"):
    keys = {}
    for line, value, error, _ in records(path, kind):
        if error:
            continue
        record = value if isinstance(value, dict) else {"text": value}
        for key in (record_fingerprint(record), record_prompt_key(record)):
            if key:
                keys.setdefault(key, line)
    return keys


def cmd_leakage(a):
    left = load_meta(a["root"], a["trainId"])
    right = load_meta(a["root"], a["testId"])
    train_keys = load_fingerprints(data_path(a["root"], a["trainId"]), left.get("kind", "train"))
    test_keys = load_fingerprints(data_path(a["root"], a["testId"]), right.get("kind", "train"))
    leaks = []
    seen = set()
    for key, line in test_keys.items():
        if key in train_keys and line not in seen:
            seen.add(line)
            leaks.append({"testLine": line, "trainLine": train_keys[key], "text": key[:240]})
            if len(leaks) >= 50:
                break
    return {
        "trainId": a["trainId"],
        "testId": a["testId"],
        "trainRows": left.get("rows", 0),
        "testRows": right.get("rows", 0),
        "overlap": len(leaks),
        "leaks": leaks,
        "clean": len(leaks) == 0,
    }


def versions_dir(root, dataset_id):
    path = os.path.join(folder(root, dataset_id), "versions")
    os.makedirs(path, exist_ok=True)
    return path


def cmd_versions(a):
    base = versions_dir(a["root"], a["id"])
    items = []
    for name in sorted(os.listdir(base)):
        meta_path = os.path.join(base, name, "meta.json")
        if not os.path.isfile(meta_path):
            continue
        with open(meta_path, encoding="utf-8") as f:
            meta = json.load(f)
        items.append(meta)
    return items


def cmd_snapshot(a):
    meta = load_meta(a["root"], a["id"])
    base = versions_dir(a["root"], a["id"])
    existing = [name for name in os.listdir(base) if name.startswith("v")]
    number = len(existing) + 1
    name = f"v{number:04d}"
    target = os.path.join(base, name)
    os.makedirs(target, exist_ok=True)
    shutil.copy2(data_path(a["root"], a["id"]), os.path.join(target, "data.jsonl"))
    snap = {
        "id": name,
        "datasetId": a["id"],
        "name": meta.get("name"),
        "rows": meta.get("rows", 0),
        "size": meta.get("size", 0),
        "created": int(time.time() * 1000),
        "note": str(a.get("note") or ""),
    }
    save_json(os.path.join(target, "meta.json"), snap)
    return snap


def cmd_restore_version(a):
    version = str(a.get("version") or "")
    if not re.fullmatch(r"v[0-9]{4}", version):
        raise ValueError("إصدار مجموعة البيانات غير صالح")
    source = os.path.join(versions_dir(a["root"], a["id"]), version, "data.jsonl")
    if not os.path.isfile(source):
        raise ValueError("إصدار مجموعة البيانات غير موجود")
    cmd_snapshot({**a, "note": "قبل الاستعادة"})
    meta = load_meta(a["root"], a["id"])
    writer = Writer(a["root"], a["job"])
    try:
        with open(source, encoding="utf-8") as f:
            for line in f:
                if line.strip():
                    writer.add(json.loads(line))
        return {"dataset": writer.publish({**meta, "duplicates": writer.duplicates}, a["id"])}
    except BaseException:
        writer.discard()
        raise


def cmd_hf_import(a):
    paths = hf_download(a)
    emit("progress", phase="import", percent=0)
    return cmd_import({**a, "paths": paths, "source": "huggingface",
                       "origin": f"{repo_id(a['repo'])} · {a['config']} · {a['split']}"})

COMMANDS = {name[4:].replace("_", "-"): fn for name, fn in list(globals().items()) if name.startswith("cmd_")}

def main():
    try:
        with open(sys.argv[2], encoding="utf-8") as f:
            args = json.load(f)
        emit("result", result=COMMANDS[sys.argv[1]](args))
    except Exception as e:
        message = str(e) or e.__class__.__name__
        if isinstance(e, ImportError):
            message = "مكتبة pyarrow غير مثبتة. ثبّت المتطلبات من الإعدادات > التدريب"
        elif isinstance(e, urllib.error.URLError):
            message = "تعذّر الاتصال بـ Hugging Face. تحقق من الإنترنت ثم استأنف."
        emit("error", msg=message)
        sys.exit(1)

if __name__ == "__main__":
    main()
