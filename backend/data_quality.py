"""Split source records before tokenization. Reports contain counts and fingerprints only."""
from collections import Counter, defaultdict
from hashlib import sha256
import importlib.metadata
import json
import os
import platform
from array import array
import tempfile
import random
import re
from pathlib import Path

import numpy as np
import torch


def initialize(c):
    seed = int(c.setdefault("seed", c.get("data_seed",42)))
    c["data_seed"] = seed
    random.seed(seed)
    np.random.seed(seed % (2**32))
    torch.manual_seed(seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)
    if c.get("deterministic"):
        torch.use_deterministic_algorithms(True)
        torch.backends.cudnn.benchmark = False
    return seed


def digest(value):
    return sha256(value.encode()).hexdigest()


def write_json(path, data):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data,ensure_ascii=False,indent=2),encoding="utf8")
    os.replace(tmp,path)


def manifest(c, tokenizer=None):
    versions = {}
    for package in ("torch","numpy","tokenizers","transformers","peft","accelerate","safetensors"):
        try:
            versions[package] = importlib.metadata.version(package)
        except importlib.metadata.PackageNotFoundError:
            pass
    cfg = {k:v for k,v in c.items() if not k.startswith("_") and k not in
           ("pairs","data","exclude","system","out","tokenizerPath","teacherApi","reward_rules")
           and not re.search(r"secret|password|key|credential|bearer|api|token$", k, re.I)
           and isinstance(v,(str,float,int,bool))}
    info = dict(settings=cfg,seed=c.get("seed",42),dependencies=versions,
                hardware=dict(platform=platform.platform(),cpu=platform.processor(),python=platform.python_version(),
                              cuda=torch.version.cuda,gpus=[torch.cuda.get_device_name(i) for i in range(torch.cuda.device_count())]),
                data=c.get("_quality"),tokenizerHash=tokenizer)
    out = Path(c["out"])
    write_json(out/"run-manifest.json",info)
    if "_run" in c:
        write_json(out/c["_run"], info)


def distribution(values):
    if not values:
        return {}
    return dict(zip(("min","p50","p95","max"),np.percentile(values,[0,50,95,100]).tolist()))


class PreparationStopped(Exception):
    pass


def check_stop(c):
    if c.get("out") and (Path(c["out"])/".stop").exists():
        raise PreparationStopped()


def split_media(groups, val_ratio, test_ratio, seed):
    """Split by independent source, never by a chunk, frame or duplicate file."""
    if not (0 <= val_ratio < 1 and 0 <= test_ratio < 1 and val_ratio + test_ratio < 1):
        raise ValueError("Invalid validation and test ratios")
    keys = sorted(groups)
    random.Random(seed).shuffle(keys)
    n = len(keys)
    nt = max(1, round(n*test_ratio)) if n >= 5 and test_ratio else 0
    nv = max(1, round(n*val_ratio)) if n >= 3 and val_ratio else 0
    nv = min(nv, max(0, n-2))
    nt = min(nt, max(0, n-2-nv))
    def collect(selection):
        return [item for key in selection for item in groups[key]]
    return collect(keys[nt+nv:]), collect(keys[nt:nt+nv]), collect(keys[:nt])


class Partition:
    def __init__(self):
        self.parent, self.groups, self.seen, self.near = {}, {}, set(), {}
        self.keys, self.lengths = [], []
        self.invalid = self.low = self.duplicates = self.similar = 0
        self.roles, self.lang, self.categories = Counter(), Counter(), Counter()
        self.hash = sha256()
        self.candidates = tempfile.SpooledTemporaryFile(max_size=2**20)

    def root(self,x):
        self.parent.setdefault(x,x)
        while self.parent[x] != x:
            self.parent[x] = self.parent[self.parent[x]]
            x = self.parent[x]
        return x

    def add(self, raw, row, doc):
        parts = row.get("messages") or []
        text = "\n".join(m["content"] for m in parts) if parts else "\n".join(str(row[k]) for k in
                ("text","prompt","response","chosen","rejected") if k in row)
        clean = " ".join(text.casefold().split())
        key = digest(clean)
        self.hash.update(key.encode())
        self.roles.update(m["role"] for m in parts)
        if not parts and "prompt" in row:
            self.roles.update(["user","assistant"])
        self.lengths.append(len(text))
        ar, en = bool(re.search("[ء-ي]",text)), bool(re.search("[a-zA-Z]",text))
        self.lang["mixed" if ar and en else "ar" if ar else "en" if en else "other"] += 1
        self.low += int(len(clean)<8 or len(set(clean))<3)
        for field in ("category","topic","label"):
            if raw.get(field) is not None:
                self.categories[field+"-"+digest(str(raw[field]))[:10]] += 1
        doc_id = next((raw[k] for k in ("document_id", "doc_id", "source_id")
                       if raw.get(k) not in (None, "")), doc)
        prompt = row.get("prompt") or next((m["content"] for m in parts if m["role"]=="user"),None)
        links = [key]
        if doc_id is not None:
            links.append("doc:"+digest(str(doc_id)))
        if prompt:
            links.append("prompt:"+digest(" ".join(prompt.casefold().split())))
        if len(clean)>=64:
            # Candidate retrieval by prefix followed by a word-shingle similarity check.
            prefix = digest(clean[:32])
            if prefix in self.near:
                other, offset, size = self.near[prefix]
                if other != key:
                    self.candidates.seek(offset)
                    prior_words = self.candidates.read(size).decode().split()
                    words = clean.split()
                    grams = set(zip(words, words[1:]))
                    prior = set(zip(prior_words, prior_words[1:]))
                    if grams and len(grams & prior)/len(grams | prior) >= .9:
                        self.similar += 1
                        links.append(other)
            elif len(self.near) < 20000:
                offset = self.candidates.seek(0, os.SEEK_END)
                size = self.candidates.write(clean.encode())
                self.near[prefix] = key, offset, size
        for link in links[1:]:
            self.parent[self.root(link)] = self.root(key)
        if key in self.seen:
            self.duplicates += 1
            return False
        self.seen.add(key)
        self.keys.append(key)
        return True

    def finish(self, c):
        self.candidates.close()
        self.near.clear()
        groups = defaultdict(list)
        for i,k in enumerate(self.keys):
            groups[self.root(k)].append(i)
        keys = sorted(groups)
        random.Random(c.get("seed",42)).shuffle(keys)
        val, test = float(c.get("validationRatio",.1)), float(c.get("testRatio",.1))
        if not (0<=val<1 and 0<=test<1 and val+test<1):
            raise ValueError("Invalid validation and test ratios")
        n = len(keys)
        nv, nt = int(n*val), int(n*test)
        split = ["train"]*len(self.keys)
        for j,key in enumerate(keys[:nv+nt]):
            for i in groups[key]:
                split[i] = "validation" if j<nv else "test"
        total = len(self.lengths)+self.invalid
        report = dict(fingerprint=self.hash.hexdigest(),counts=dict(Counter(split)),groups=n,
                      duplicates=self.duplicates,nearDuplicates=self.similar,invalid=self.invalid,
                      lowQuality=self.low,lowQualityRatio=(self.low+self.invalid)/max(1,total),
                      languages=dict(self.lang),roles=dict(self.roles),characters=distribution(self.lengths),
                      categories=dict(self.categories.most_common(100)),groupOverlap=sum(len({split[i] for i in ids})>1 for ids in groups.values()),
                      reliableValidation=nv>=10)
        c["_quality"]=report
        if c.get("out"):
            write_json(Path(c["out"])/"dataset-report.json",report)
        return split


def messages(row,system):
    turns = row.get("messages") or [{"role":"user","content":row["prompt"]},{"role":"assistant","content":row["response"]}]
    return ([{"role":"system","content":system}] if system else [])+turns


def format_row(row,system="",tok=None):
    if "text" in row:
        return row["text"],None
    turns=messages(row,system)
    spans=[]
    if getattr(tok,"chat_template",None):
        text=tok.apply_chat_template(turns,tokenize=False,add_generation_prompt=False)
        cursor=0
        for m in turns:
            value=m["content"]
            start=text.find(value,cursor)
            if start<0:
                raise ValueError("Chat template transformed message content. Cannot safely align assistant labels.")
            cursor=start+len(value)
            if m["role"]=="assistant":
                spans.append((start,cursor))
        return text,spans
    text=""
    for m in turns:
        role=m["role"]
        text+={"assistant":"### المساعد:\n","user":"### المستخدم:\n","system":""}[role]
        start=len(text)
        text+=m["content"]
        if role=="assistant":
            spans.append((start,len(text)))
        text+="\n\n" if role=="system" else "\n"
    return text.rstrip("\n"),spans


def targets(row,c,tok=None,hf=False):
    text, spans = format_row(row,c.get("system",""),tok if hf else None)
    if not hf:
        text+="\n\n"
    if tok is None:
        values=list(text.encode())
        mask=bytearray([int(spans is None)])*len(values)
        for a,b in spans or []:
            i,j=len(text[:a].encode()),len(text[:b].encode())
            mask[i:j]=bytes([1])*(j-i)
        return values,mask
    if hf:
        if not getattr(tok,"is_fast",False):
            if spans is not None:
                raise ValueError("Assistant masking requires a fast tokenizer with offsets")
            values=tok(text,add_special_tokens=False)["input_ids"]
            return values,bytearray([1])*len(values)
        enc=tok(text,add_special_tokens=False,return_offsets_mapping=True)
        values, offsets=enc["input_ids"],enc["offset_mapping"]
    else:
        enc=tok.encode(text)
        values,offsets=enc.ids,enc.offsets
    special=set(getattr(tok,"all_special_ids",[])) if c.get("maskSpecial",True) else set()
    mask=bytearray(int(v not in special and b>a and (spans is None or any(a>=l and b<=r for l,r in spans)))
                   for v,(a,b) in zip(values,offsets))
    return values,mask


class Examples:
    """Keep offsets in RAM while large token/label pairs spill to a private temporary file."""
    def __init__(self, threshold=4*1024**2):
        self.file = tempfile.SpooledTemporaryFile(max_size=threshold)
        self.offsets = array("Q", [0])

    def __len__(self):
        return len(self.offsets)-1

    def append(self, pair):
        ids, labels = pair
        if len(ids) != len(labels):
            raise ValueError("Unaligned labels")
        self.file.seek(self.offsets[-1])
        self.file.write(array("q", ids))
        self.file.write(array("q", labels))
        self.offsets.append(self.file.tell())

    def __getitem__(self, index):
        if isinstance(index, slice):
            return [self[i] for i in range(*index.indices(len(self)))]
        if index < 0:
            index += len(self)
        if index < 0 or index >= len(self):
            raise IndexError(index)
        start, end = self.offsets[index], self.offsets[index+1]
        self.file.seek(start)
        block = self.file.read(end-start)
        if len(block) != end-start:
            raise OSError("Incomplete example cache")
        values = memoryview(block).cast("q")
        n = len(values)//2
        return values[:n].tolist(), values[n:].tolist()

    def close(self):
        self.file.close()

    def __del__(self):
        if hasattr(self, "file"):
            self.close()


def examples(rows,indices,c,tok,length):
    result = Examples()
    lengths = array("Q")
    for count, i in enumerate(indices):
        if count % 128 == 0:
            check_stop(c)
        ids, mask=targets(rows[i],c,tok,True)
        lengths.append(len(ids))
        if len(ids)<2:
            continue
        for start in range(0,len(ids)-1,max(1,length-1)):
            seq=ids[start:start+length]
            lab=[v if use else -100 for v,use in zip(seq,mask[start:start+length])]
            if any(x!=-100 for x in lab[1:]):
                result.append((seq,lab))
    if lengths and "_quality" in c:
        c["_quality"]["tokens"]=distribution(lengths)
    return result


def collate(batch,pad,d):
    size=max(len(x) for x,_ in batch)
    inputs, labels, masks=[],[],[]
    for x,y in batch:
        n=size-len(x)
        inputs.append(x+[pad]*n)
        labels.append(y+[-100]*n)
        masks.append([1]*len(x)+[0]*n)
    return dict(input_ids=torch.tensor(inputs,device=d),attention_mask=torch.tensor(masks,device=d)),torch.tensor(labels,device=d)
