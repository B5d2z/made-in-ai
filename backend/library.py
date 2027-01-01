import csv, hashlib, json, os, sqlite3, sys, time, uuid
from pathlib import Path

def rows(file):
    p = Path(file)
    ext = p.suffix.lower()
    if ext == ".parquet":
        import pyarrow.parquet as pq
        for batch in pq.ParquetFile(p).iter_batches(batch_size=256):
            yield from batch.to_pylist()
        return
    with p.open(encoding="utf-8-sig", newline="") as f:
        if ext == ".csv":
            yield from csv.DictReader(f)
        elif ext == ".json":
            import ijson
            first = next((s for s in iter(lambda:f.read(1),"") if not s.isspace()), "")
            f.seek(0)
            if first == "[":
                yield from ijson.items(f,"item",use_float=True)
            else:
                yield from ijson.items(f,"",multiple_values=True,use_float=True)
        else:
            for line in f:
                if ext == ".txt":
                    yield {"text":line.strip()}
                else:
                    try: yield json.loads(line)
                    except ValueError: yield None

def send(**kw):
    print(json.dumps(kw,ensure_ascii=False,default=str), flush=True)

def remote(a,root):
    import requests
    repo=a["repo"].strip().split("huggingface.co/datasets/")[-1].split("?")[0].strip("/")
    repo="/".join(repo.split("/")[:2])
    from huggingface_hub.utils import validate_repo_id
    validate_repo_id(repo)
    auth={"Authorization":"Bearer "+os.environ["HF_TOKEN"]} if os.getenv("HF_TOKEN") else {}
    def get(url,params=None):
        r=requests.get(url,params=params,headers=auth,timeout=45)
        if not r.ok: raise ValueError("Hugging Face HTTP "+str(r.status_code))
        return r.json()
    base="https://datasets-server.huggingface.co/"
    if a["op"]=="info":
        d=get("https://huggingface.co/api/datasets/"+repo)
        splits=get(base+"splits",dict(dataset=repo))["splits"]
        card=d.get("cardData") or {}
        return dict(description=(d.get("description") or "")[:900],license=card.get("license"),size=d.get("usedStorage"),splits=splits)
    params=dict(dataset=repo,config=a["config"],split=a["split"])
    if a["op"]=="preview":
        d=get(base+"rows",dict(**params,offset=0,length=4))
        return dict(count=d.get("num_rows_total"),sample=[r["row"] for r in d["rows"]])
    files=get(base+"parquet",params)["parquet_files"]
    cache=root/".cache"
    cache.mkdir(exist_ok=True)
    paths=[]
    for i,item in enumerate(files):
        url=item["url"]
        if not url.startswith("https://huggingface.co/"): raise ValueError("Unexpected host")
        target=cache/(hashlib.sha256((url+str(item.get("size"))).encode()).hexdigest()+".parquet")
        paths.append(str(target))
        if target.exists(): continue
        partial=target.with_suffix(".part")
        offset=partial.stat().st_size if partial.exists() else 0
        with requests.get(url,headers={**auth,"Range":f"bytes={offset}-"},stream=True,timeout=60) as r:
            if r.status_code not in (200,206): raise ValueError("Download HTTP "+str(r.status_code))
            if r.status_code==200: offset=0
            total=int(item.get("size") or 0)
            start=last=time.monotonic()
            with partial.open("ab" if offset else "wb") as dest:
                for block in r.iter_content(262144):
                    dest.write(block)
                    now=time.monotonic()
                    if now-last>.4:
                        last=now
                        n=dest.tell()
                        speed=(n-offset)/(now-start)
                        send(progress=f"{(i+n/max(total,n))*100/len(files):.1f}% · {speed/1048576:.2f} MB/s · {max(0,total-n)/max(speed,1):.0f}s")
        if total and partial.stat().st_size!=total: raise ValueError("Incomplete download")
        os.replace(partial,target)
    return paths

def run(a):
    from trainer import norm
    import re
    root=Path(sys.argv[1])
    root.mkdir(parents=True,exist_ok=True)
    op=a["op"]
    paths=a.get("paths",[])
    if a.get("repo"):
        result=remote(a,root)
        if isinstance(result,dict):return result
        paths=result
    if op=="random":
        import random
        limit=max(1,min(int(a["limit"]),1000))
        sample=[]
        for i,row in enumerate(rows(paths[0])):
            if i<limit:sample.append(row)
            else:
                j=random.randrange(i+1)
                if j<limit:sample[j]=row
        random.shuffle(sample)
        return sample
    if op=="page":
        import itertools
        start=int(a["offset"])
        query=a.get("query","").casefold()
        p=Path(paths[0])
        index=p.with_suffix(".sqlite")
        if index.is_file():
            with sqlite3.connect(index) as db:
                return [dict(json.loads(v),_id=i) for i,v in db.execute("select rowid,value from records where instr(search,?)>0 limit 25 offset ?",(query,start))]
        return list(itertools.islice((r for r in rows(p) if query in str(r).casefold()),start,start+25))
    bank=a.get("kind") in ("bank","test")
    if op=="preview":
        import itertools
        return dict(sample=list(itertools.islice(rows(paths[0]),4)))
    key=uuid.uuid4().hex
    out=root/(key+".jsonl")
    db=sqlite3.connect(out.with_suffix(".sqlite") if op=="save" else "")
    db.execute("create table records(value text,search text)")
    db.execute("create table seen(hash blob primary key)")
    def source():
        changes={x["_id"]:x for x in a.get("replace",[]) if "_id" in x}
        deleted=set(a.get("deleted",[]))
        for p in paths:
            for i,value in enumerate(rows(p),1):
                if p==a.get("base"):
                    if i in deleted:continue
                    value=changes.get(i,value)
                yield value
        for line in a.get("text","").splitlines():
            if line.strip().startswith("{"):
                try:yield json.loads(line)
                except ValueError:yield None
            elif line.strip():yield {"text":line}
    n=bad=empty=dups=0
    errors=[]
    sample=[]
    last=time.monotonic()
    with (out.with_suffix(".tmp") if op=="save" else Path(os.devnull)).open("w",encoding="utf8") as dest:
        for i,r in enumerate(source(),1):
            if time.monotonic()-last>.45:
                send(progress=str(i)+" rows")
                last=time.monotonic()
            if isinstance(r,str):r={"text":r}
            if not isinstance(r,dict):r={}
            def template(s, r=r):
                return re.sub(r"\{([^{}]+)\}",lambda m:str(r[m[1]] if r.get(m[1]) not in (None,"") else a.get("fallback","")),s).strip()
            q=template(a["prompt"]) if a.get("prompt") else str(r.get("question") or r.get("prompt") or r.get("text") or "").strip()
            ans=template(a["answer"]) if a.get("answer") else ""
            if bank: record={"question":q} if q else None
            elif a.get("prompt") or a.get("answer"):record={"prompt":q,"response":ans} if q and ans else None
            else:record=norm(r)
            if not record or not r or not all(str(v).strip() for v in record.values()):
                if not r:empty+=1
                bad+=1
                if len(errors)<8:errors.append(i)
                if op=="save" and not a.get("skip"):raise ValueError(f"Invalid record · السطر {i}")
                continue
            value=json.dumps(record,ensure_ascii=False,default=str)
            if not db.execute("insert or ignore into seen values (?)",(hashlib.sha256(value.casefold().encode()).digest(),)).rowcount:
                dups+=1
                if a.get("dedup",True):continue
            if len(sample)<4:sample.append(record)
            if op=="convert" and len(sample)>=4:break
            if op=="save":
                dest.write(value+"\n")
                db.execute("insert into records values(?,?)",(value,value.casefold()))
            n+=1
    db.commit()
    db.close()
    if op=="convert":return dict(sample=sample,errors=errors)
    if not n and op=="save":raise ValueError("لا توجد سجلات صالحة · "+str(errors))
    if op=="save":os.replace(out.with_suffix(".tmp"),out)
    else:out=Path(paths[0])
    return dict(id=key if op=="save" else hashlib.sha256(str(out).encode()).hexdigest(),name=a.get("name") or out.name,path=str(out),kind=a.get("kind","train"),source=a.get("repo") or a.get("source","file"),added=int(time.time()*1000),size=out.stat().st_size,rows=n,invalid=bad,empty=empty,duplicates=dups,quality=round(n*100/max(n+bad,1)),firstError=str(errors) if errors else None)

if __name__=="__main__":
    try:send(result=run(json.load(sys.stdin)))
    except Exception as e:send(error=str(e)[:400])

