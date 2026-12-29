import torch
from torch import nn
from torch.nn import functional as F
from architecture import resolve


class RMSNorm(nn.Module):
    def __init__(self, width):
        super().__init__()
        self.weight = nn.Parameter(torch.ones(width))

    def forward(self, x):
        y = x.float()
        return (y * torch.rsqrt(y.square().mean(-1, keepdim=True) + 1e-6)).to(x.dtype) * self.weight


def normalization(a):
    return RMSNorm(a["hidden"]) if a["norm"] == "rmsnorm" else nn.LayerNorm(a["hidden"], bias=a["bias"])


class SwiGLU(nn.Module):
    def forward(self, x):
        gate, value = x.chunk(2, dim=-1)
        return F.silu(gate) * value


def rotate(x, cos, sin):
    first, second = x.chunk(2, dim=-1)
    return torch.cat((first*cos - second*sin, second*cos + first*sin), dim=-1)


class Block(nn.Module):
    def __init__(self, a):
        super().__init__()
        h, f, bias = a["hidden"], a["intermediate"], a["bias"]
        self.nh, self.kv, self.dim = a["heads"], a["kvHeads"], a["headDim"]
        self.l1 = normalization(a)
        self.qkv = nn.Linear(h, (self.nh + 2*self.kv)*self.dim, bias=bias)
        self.o = nn.Linear(self.nh*self.dim, h, bias=bias)
        self.l2 = normalization(a)
        act = {"gelu": nn.GELU, "silu": nn.SiLU, "swiglu": SwiGLU}[a["activation"]]
        self.ff = nn.Sequential(nn.Linear(h, f*2 if act is SwiGLU else f, bias=bias), act(),
                                nn.Linear(f, h, bias=bias))
        self.drop = nn.Dropout(a["dropout"])

    def forward(self, x, angles):
        b, t, _ = x.shape
        packed = self.qkv(self.l1(x)).reshape(b, t, self.nh + 2*self.kv, self.dim).transpose(1, 2)
        q, k, v = packed.split((self.nh, self.kv, self.kv), dim=1)
        if angles is not None:
            cos, sin = (value.to(q.dtype) for value in angles)
            q, k = rotate(q, cos, sin), rotate(k, cos, sin)
        if self.nh != self.kv:
            k = k.repeat_interleave(self.nh // self.kv, dim=1)
            v = v.repeat_interleave(self.nh // self.kv, dim=1)
        att = F.scaled_dot_product_attention(q, k, v, is_causal=True,
                                              dropout_p=self.drop.p if self.training else 0.0)
        x = x + self.drop(self.o(att.transpose(1, 2).reshape(b, t, self.nh*self.dim)))
        return x + self.drop(self.ff(self.l2(x)))


class GPT(nn.Module):
    def __init__(self, L, H, nh, ctx, vocab=256, config=None):
        super().__init__()
        a = resolve(dict(config or {}, layers=L, hidden=H, heads=nh, ctx=ctx))
        self.architecture = {k:v for k,v in a.items() if k not in ("lr", "batch", "epochs", "optimizer", "lr_scheduler", "warmup_steps", "precision", "gradient_checkpointing", "accumulation","seed","validationRatio","testRatio","maskSpecial")}
        self.checkpointing = a["gradient_checkpointing"]
        self.ctx = ctx
        self.emb = nn.Embedding(vocab, H)
        self.pos = nn.Embedding(ctx, H) if a["position"] == "absolute" else None
        if self.pos is None:
            dim = a["headDim"]
            freq = 10000.0 ** (-torch.arange(0, dim, 2, dtype=torch.float32) / dim)
            self.register_buffer("freq", freq, persistent=False)
        self.blocks = nn.ModuleList([Block(a) for _ in range(L)])
        self.ln = normalization(a)
        self.head = nn.Linear(H, vocab, bias=False)
        if a["tieWeights"]:
            self.head.weight = self.emb.weight

    def features(self, x):
        h = self.emb(x)
        positions = torch.arange(x.shape[1], device=x.device)
        angles = None
        if self.pos is not None:
            h = h + self.pos(positions)
        else:
            theta = positions[:, None] * self.freq
            angles = theta.cos(), theta.sin()
        for block in self.blocks:
            if self.training and self.checkpointing:
                from torch.utils.checkpoint import checkpoint
                h = checkpoint(block, h, angles, use_reentrant=False)
            else:
                h = block(h, angles)
        return self.ln(h)

    def forward(self, x, y=None):
        logits = self.head(self.features(x))
        loss = F.cross_entropy(logits.flatten(0, 1), y.reshape(-1)) if y is not None else None
        return logits, loss
