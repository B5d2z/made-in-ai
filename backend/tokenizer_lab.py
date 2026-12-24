import json
import os
from pathlib import Path

from tokenizers import Tokenizer, models, pre_tokenizers, trainers, processors


def iter_texts(path):
    path = Path(path)
    files = [path] if path.is_file() else [p for p in path.rglob("*") if p.is_file() and p.suffix.lower() in (".txt", ".jsonl", ".json", ".md")]
    for file in files:
        if file.suffix.lower() == ".jsonl":
            with open(file, encoding="utf-8", errors="ignore") as f:
                for line in f:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        obj = json.loads(line)
                    except Exception:
                        yield line
                        continue
                    if isinstance(obj, dict):
                        yield str(obj.get("text") or obj.get("prompt") or obj.get("response") or obj.get("question") or "")
                    else:
                        yield str(obj)
        elif file.suffix.lower() == ".json":
            try:
                data = json.loads(file.read_text(encoding="utf-8", errors="ignore"))
            except Exception:
                continue
            rows = data if isinstance(data, list) else [data]
            for obj in rows:
                if isinstance(obj, dict):
                    yield str(obj.get("text") or obj.get("prompt") or "")
                else:
                    yield str(obj)
        else:
            text = file.read_text(encoding="utf-8", errors="ignore")
            lines = [line.strip() for line in text.splitlines() if line.strip()]
            if len(lines) >= 2:
                yield from lines
            elif text.strip():
                yield text


def train_tokenizer(source, dest, vocab_size=8000, min_frequency=2):
    texts = [text for text in iter_texts(source) if text and text.strip()]
    if len(texts) < 2:
        raise ValueError("تحتاج بيانات كافية لتدريب المُرمِّز.")
    vocab_size = max(100, min(64000, int(vocab_size or 8000)))
    tokenizer = Tokenizer(models.BPE(unk_token="<unk>"))
    tokenizer.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=False)
    trainer = trainers.BpeTrainer(
        vocab_size=vocab_size,
        min_frequency=max(1, int(min_frequency or 2)),
        special_tokens=["<unk>", "<pad>", "<s>", "</s>"],
    )
    tokenizer.train_from_iterator(texts, trainer)
    tokenizer.post_processor = processors.ByteLevel(trim_offsets=False)
    dest = Path(dest)
    dest.mkdir(parents=True, exist_ok=True)
    tokenizer.save(str(dest / "tokenizer.json"))
    sample = texts[0][:200]
    encoded = tokenizer.encode(sample)
    report = {
        "vocab_size": tokenizer.get_vocab_size(),
        "texts": len(texts),
        "sample": sample,
        "tokens": encoded.tokens[:40],
        "ids": encoded.ids[:40],
        "path": str(dest / "tokenizer.json"),
    }
    (dest / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return report


def encode_with_tokenizer(path, text):
    tokenizer = Tokenizer.from_file(str(path))
    encoded = tokenizer.encode(text)
    return {"tokens": encoded.tokens, "ids": encoded.ids, "vocab_size": tokenizer.get_vocab_size()}
