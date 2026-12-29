from architecture import resolve, budget
import gc
import os
import time
from contextlib import nullcontext


def codec(serialized):
    if serialized:
        from tokenizers import Tokenizer
        return Tokenizer.from_str(serialized)
    return None


def train_codec(rows, encoding="bpe", size=4096):
    from tokenizers import Tokenizer, decoders, models, pre_tokenizers, trainers
    common = dict(vocab_size=size, show_progress=False, initial_alphabet=pre_tokenizers.ByteLevel.alphabet())
    if encoding == "unigram":
        tok = Tokenizer(models.Unigram())
        trainer = trainers.UnigramTrainer(**common, unk_token="<unk>", special_tokens=["<unk>"])
    elif encoding == "wordpiece":
        tok = Tokenizer(models.WordPiece(unk_token="<unk>", continuing_subword_prefix=""))
        trainer = trainers.WordPieceTrainer(**common, continuing_subword_prefix="", special_tokens=["<unk>"])
    else:
        tok = Tokenizer(models.BPE())
        trainer = trainers.BpeTrainer(**common, min_frequency=2)
    tok.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=False)
    tok.decoder = decoders.ByteLevel()
    tok.train_from_iterator(rows, trainer=trainer)
    return tok


def encode(tok, text):
    return tok.encode(text).ids if tok else list(text.encode("utf-8"))


def decode(tok, ids):
    return tok.decode(list(ids)) if tok else bytes(ids).decode("utf-8", "ignore")


def precision(enabled):
    if not enabled:
        return nullcontext()
    import torch
    return torch.autocast(device_type="cuda", dtype=torch.float16)


def capacity(c, device, vocab):
    import torch
    import psutil
    params, per_item = budget(c, vocab)
    ram = psutil.virtual_memory()
    host = max(0, ram.available - max(1024**3, ram.total*.07))
    fixed = 10 if c.get('optimizer')=='sgd' else 18
    if device == "cuda":
        free, total = torch.cuda.mem_get_info()
        hybrid = os.getenv("MIA_DEVICE", "").startswith("hybrid")
        if host < params * (18 if hybrid else 4):
            return 0
        available = min(free, total*.82)*.80 - params*(10 if hybrid else fixed)
    else:
        available = host*.80 - params*fixed
    return max(0, int(available / per_item))


def benchmark(c, device, factory, vocab):
    import torch
    width, layers, heads, ctx = (int(c[k]) for k in ("hidden", "layers", "heads", "ctx"))
    resolve(c)
    cap = min(64, max(1, int(c["batch"])), capacity(c, device, vocab))
    if not cap:
        raise ValueError("Insufficient memory for one sequence. Reduce context or width.")
    cuda = device == "cuda"
    if cuda:
        torch.cuda.set_per_process_memory_fraction(.82)
    torch.set_num_threads(max(1,min(8,(os.cpu_count() or 2)//2)))
    results = []
    def trial(batch, half):
        model = factory(layers, width, heads, ctx, vocab, c).to(device)
        opt = torch.optim.AdamW(model.parameters(), lr=0.0003)
        scaler = torch.amp.GradScaler("cuda", enabled=half, init_scale=1024)
        tokens = torch.randint(vocab, (batch, ctx), device=device)
        for i in range(3):
            if i == 1:
                if cuda:
                    torch.cuda.synchronize()
                begin = time.perf_counter()
            opt.zero_grad(set_to_none=True)
            with precision(half):
                loss = model(tokens, tokens)[1]
            scaler.scale(loss).backward()
            scaler.step(opt)
            scaler.update()
            if not torch.isfinite(loss).item():
                return
        if cuda:
            torch.cuda.synchronize()
        if half and scaler.get_scale() < 1024:
            return
        elapsed = time.perf_counter() - begin
        results.append(dict(batch=batch, fp16=half, tps=round(2 * batch * ctx / elapsed, 1)))
    for batch in sorted({1, max(1, cap // 2), cap}):
        if c.get("out") and os.path.exists(os.path.join(c["out"],".stop")):
            raise InterruptedError("Benchmark cancelled")
        for half in ([False, True] if cuda and c.get("engine") != "accelerate" and not os.getenv("MIA_DEVICE","").startswith("hybrid") else [False]):
            try:
                trial(batch, half)
            except torch.cuda.OutOfMemoryError:
                pass
            gc.collect()
            if cuda:
                torch.cuda.empty_cache()
    if not results:
        raise ValueError("No stable batch. Reduce model size or context.")
    return dict(device=device, trials=results, best=max(results, key=lambda x:x["tps"]))
