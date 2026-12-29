import json
from collections import Counter
from pathlib import Path
from time import perf_counter

from tokenizers import Tokenizer, decoders, models, pre_tokenizers, trainers
from architecture import resolve


def fields(obj):
    if isinstance(obj,str):
        if obj.strip():
            yield obj
    elif isinstance(obj,list):
        for record in obj:
            yield from fields(record)
    elif isinstance(obj,dict):
        for k in ("messages","conversations","content","value","system","text","instruction","input","question",
                  "prompt","response","answer","output","completion","chosen","rejected","code","body","article"):
            if k in obj:
                yield from fields(obj[k])


def array_items(stream):
    decoder=json.JSONDecoder()
    buf=""
    while True:
        chunk=stream.read(65536)
        buf+=chunk
        while buf.strip(" \t\r\n,"):
            buf=buf.lstrip(" \t\r\n,")
            if buf.startswith("]"):
                return
            try:
                item,end=decoder.raw_decode(buf)
            except json.JSONDecodeError:
                if not chunk:
                    raise
                break
            yield item
            buf=buf[end:]
        if not chunk:
            return


def iter_texts(path):
    path=Path(path)
    files=[path] if path.is_file() else sorted(p for p in path.rglob("*") if p.is_file()
              and p.suffix.lower() in (".txt",".jsonl",".json",".md",".py",".js",".ts",".cpp"))
    for file in files:
        with file.open(encoding="utf-8-sig") as stream:
            if file.suffix.lower()==".json":
                first=stream.read(1)
                while first and first.isspace():
                    first=stream.read(1)
                if first=="[":
                    for obj in array_items(stream):
                        yield from fields(obj)
                else:
                    yield from fields(json.loads(first+stream.read()))
            else:
                for line in stream:
                    if not line.strip():
                        continue
                    if file.suffix.lower()==".jsonl":
                        yield from fields(json.loads(line))
                    else:
                        yield line.rstrip("\r\n")


def compare(tokenizers,texts):
    result={}
    for name,tok in tokenizers.items():
        count=elapsed=errors=0
        for text in texts:
            start=perf_counter()
            ids=tok.encode(text).ids if tok else list(text.encode())
            elapsed+=perf_counter()-start
            count+=len(ids)
            errors+=int((tok.decode(ids,skip_special_tokens=False) if tok else bytes(ids).decode())!=text)
        result[name]=dict(tokens=count,seconds=elapsed,roundTripErrors=errors)
    return result


def train_tokenizer(source,dest,vocab_size=8000,min_frequency=2):
    resolve(dict(encoding="bpe",vocabSize=vocab_size))
    dest=Path(dest).resolve()
    src=Path(source).resolve()
    if dest==src or (src.is_dir() and src in dest.parents):
        raise ValueError("Choose a tokenizer destination outside the source folder")
    tok=Tokenizer(models.BPE())
    tok.pre_tokenizer=pre_tokenizers.ByteLevel(add_prefix_space=False)
    tok.decoder=decoders.ByteLevel()
    trainer=trainers.BpeTrainer(vocab_size=vocab_size,min_frequency=max(1,int(min_frequency)),show_progress=False,
                                initial_alphabet=pre_tokenizers.ByteLevel.alphabet())
    tok.train_from_iterator(iter_texts(src),trainer)
    hist=Counter()
    samples=[]
    count=total=raw=errors=0
    for text in iter_texts(src):
        ids=tok.encode(text).ids
        if len(samples)<128:
            samples.append(text[:2048])
        count+=1
        hist.update(ids)
        total+=len(ids)
        raw+=len(text.encode())
        errors+=int(tok.decode(ids)!=text)
    if count<2 or errors:
        raise ValueError("Need two nonempty texts with lossless tokenizer round trips")
    dest.mkdir(parents=True,exist_ok=True)
    path=dest/"tokenizer.json"
    tok.save(str(path))
    report=dict(vocab_size=tok.get_vocab_size(),texts=count,distribution=dict(hist),compressionRatio=raw/total,
                comparison=compare({"bytes":None,"bpe":tok},samples),roundTripErrors=errors,path=str(path))
    (dest/"report.json").write_text(json.dumps(report,indent=2),encoding="utf8")
    return {**report,"tokens":tok.encode(samples[0]).tokens[:40]}


def encode_with_tokenizer(path,text):
    tok=Tokenizer.from_file(str(path))
    enc=tok.encode(text)
    return dict(tokens=enc.tokens,ids=enc.ids,vocab_size=tok.get_vocab_size())
