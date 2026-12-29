import copy
import json
import math
import os
import random
import re

import torch
import torch.nn as nn
import torch.nn.functional as F

from train_state import load_train_state, pack_state, restore_rng, save_train_state


def _rules(c):
    raw = c.get("reward_rules") or []
    return [item for item in raw if isinstance(item, dict) and item.get("type")]


def score_rules(text, rules):
    if not rules:
        return 0.0
    total = 0.0
    value = str(text or "")
    for rule in rules:
        kind = str(rule.get("type") or "")
        weight = float(rule.get("weight", 1) or 1)
        hit = 0.0
        if kind == "length":
            n = len(value)
            lo = int(rule.get("min", 0) or 0)
            hi = int(rule.get("max", 10**9) or 10**9)
            hit = 1.0 if lo <= n <= hi else 0.0
        elif kind == "keyword":
            needle = str(rule.get("value") or "")
            hit = 1.0 if needle and needle in value else 0.0
        elif kind == "regex":
            pattern = str(rule.get("value") or "")
            try:
                hit = 1.0 if pattern and re.search(pattern, value) else 0.0
            except re.error:
                hit = 0.0
        elif kind == "exact":
            hit = 1.0 if value.strip() == str(rule.get("value") or "").strip() else 0.0
        elif kind == "format":
            prefix = str(rule.get("prefix") or "")
            suffix = str(rule.get("suffix") or "")
            contains = str(rule.get("value") or "")
            ok = True
            if prefix and not value.startswith(prefix):
                ok = False
            if suffix and not value.endswith(suffix):
                ok = False
            if contains and contains not in value:
                ok = False
            hit = 1.0 if ok and (prefix or suffix or contains) else 0.0
        total += weight * hit
    denom = sum(abs(float(rule.get("weight", 1) or 1)) for rule in rules) or 1.0
    return total / denom


class PairReward:
    def __init__(self, dim=2048):
        self.dim = dim
        self.w = torch.zeros(dim)
        self.b = torch.zeros(())

    def features(self, text):
        vec = torch.zeros(self.dim)
        raw = str(text or "").encode("utf-8", "ignore")
        for n in (1, 2, 3):
            for i in range(max(0, len(raw) - n + 1)):
                vec[hash(raw[i:i + n]) % self.dim] += 1.0
        norm = float(vec.norm()) + 1e-6
        return vec / norm

    def score(self, prompt, response):
        feat = self.features(str(prompt or "") + "\n" + str(response or ""))
        return float(torch.dot(self.w, feat) + self.b)

    def state_dict(self):
        return {"w": self.w, "b": self.b, "dim": self.dim}

    def load_state_dict(self, state):
        if not isinstance(state, dict):
            return
        if state.get("w") is not None:
            self.w = state["w"].detach().cpu().float()
            self.dim = int(self.w.numel())
        if state.get("b") is not None:
            self.b = state["b"].detach().cpu().float().reshape(())

    def fit(self, pairs, steps=80, lr=0.25):
        clean = [p for p in pairs if p.get("prompt") and p.get("chosen") and p.get("rejected")]
        if not clean:
            return 0
        for _ in range(max(1, int(steps))):
            random.shuffle(clean)
            for pair in clean:
                chosen = self.features(pair["prompt"] + "\n" + pair["chosen"])
                rejected = self.features(pair["prompt"] + "\n" + pair["rejected"])
                gap = torch.dot(self.w, chosen) - torch.dot(self.w, rejected)
                grad = torch.sigmoid(-gap)
                self.w += lr * grad * (chosen - rejected)
        return len(clean)


class HfReward:
    def __init__(self, path, device):
        from transformers import AutoModelForSequenceClassification, AutoTokenizer
        self.tok = AutoTokenizer.from_pretrained(path, local_files_only=os.path.isdir(path), trust_remote_code=False)
        if self.tok.pad_token is None:
            self.tok.pad_token = self.tok.eos_token
        self.model = AutoModelForSequenceClassification.from_pretrained(path, local_files_only=os.path.isdir(path), trust_remote_code=False)
        self.model.to(device)
        self.model.eval()
        self.device = device

    def score(self, prompt, response):
        text = str(prompt or "") + "\n" + str(response or "")
        enc = self.tok(text, return_tensors="pt", truncation=True, max_length=512).to(self.device)
        with torch.no_grad():
            logits = self.model(**enc).logits
        if logits.shape[-1] == 1:
            return float(logits.reshape(-1)[0])
        return float(torch.softmax(logits, dim=-1)[0, -1])


def collect_prompts(c):
    from trainer import data
    rows = data(c)
    prompts = []
    seen = set()
    def add(text):
        value = str(text or "").strip()
        if value and value not in seen:
            seen.add(value)
            prompts.append(value)
    for index in list(rows.sft) + list(rows.raw) + list(rows.pref):
        row = rows[index]
        if row.get("prompt"):
            add(row["prompt"])
        elif row.get("messages"):
            users = [m["content"] for m in row["messages"] if m.get("role") == "user"]
            if users:
                add(users[-1])
        elif row.get("text"):
            add(row["text"][:240])
    for pair in c.get("pairs") or []:
        if isinstance(pair, dict):
            add(pair.get("prompt"))
    return prompts


def collect_pairs(c):
    from trainer import data
    rows = data(c)
    pairs = []
    for index in rows.pref:
        row = rows[index]
        if row.get("prompt") and row.get("chosen") and row.get("rejected"):
            pairs.append({"prompt": row["prompt"], "chosen": row["chosen"], "rejected": row["rejected"]})
    for pair in c.get("pairs") or []:
        if isinstance(pair, dict) and pair.get("prompt") and pair.get("chosen") and pair.get("rejected"):
            pairs.append({"prompt": str(pair["prompt"]), "chosen": str(pair["chosen"]), "rejected": str(pair["rejected"])})
    return pairs


import scratch_performance as perf

def _scratch_ids(text, ctx, model):
    ids = perf.encode(model._codec, str(text or ""))
    return ids[-max(1, ctx - 1):]


def generate_scratch(model, prompt, max_new, temperature, ctx, device):
    ids = _scratch_ids(prompt, ctx, model)
    x = torch.tensor([ids or [10]], device=device, dtype=torch.long)
    produced = []
    model.eval()
    with torch.no_grad():
        for _ in range(max(1, int(max_new))):
            logits, _ = model(x[:, -ctx:])
            step = logits[:, -1] / max(float(temperature), 1e-5)
            nxt = torch.multinomial(torch.softmax(step, dim=-1), 1)
            produced.append(int(nxt.item()))
            x = torch.cat([x, nxt], dim=1)
            if x.shape[1] >= ctx:
                break
    model.train()
    return perf.decode(model._codec, produced)


def scratch_logp(model, prompt, response, ctx, device):
    prompt_ids = perf.encode(model._codec, str(prompt or ""))
    response_ids = perf.encode(model._codec, str(response or ""))
    seq = (prompt_ids + response_ids)[-ctx:]
    if len(seq) < 2 or not response_ids:
        return torch.zeros((), device=device)
    x = torch.tensor([seq[:-1]], device=device, dtype=torch.long)
    y = torch.tensor(seq[1:], device=device, dtype=torch.long)
    logits, _ = model(x)
    logp = torch.log_softmax(logits[0], dim=-1)
    keep = min(len(response_ids), y.numel())
    chosen = logp[-keep:].gather(-1, y[-keep:].unsqueeze(-1)).squeeze(-1)
    return chosen.sum()


def generate_hf(model, tok, prompt, max_new, temperature, ctx, device, system=""):
    text = (system + "\n" if system else "") + str(prompt or "")
    enc = tok(text, return_tensors="pt", truncation=True, max_length=max(8, ctx - max_new)).to(device)
    options = {"temperature": max(float(temperature), 1e-5), "top_p": 0.9}
    with torch.no_grad():
        out = model.generate(**enc, max_new_tokens=max_new, do_sample=True, pad_token_id=tok.pad_token_id, **options)
    return tok.decode(out[0, enc["input_ids"].shape[1]:], skip_special_tokens=True)


def hf_logp(model, tok, prompt, response, ctx, device, system=""):
    prefix = (system + "\n" if system else "") + str(prompt or "")
    full = prefix + str(response or "")
    enc = tok(full, return_tensors="pt", truncation=True, max_length=ctx).to(device)
    logits = model(**enc).logits[:, :-1].float()
    logp = torch.log_softmax(logits, dim=-1).gather(-1, enc["input_ids"][:, 1:].unsqueeze(-1)).squeeze(-1)
    mask = enc["attention_mask"][:, 1:].clone()
    cut = max(0, len(tok(prefix, add_special_tokens=False)["input_ids"]) - 1)
    mask[:, :cut] = 0
    return (logp * mask).sum()


def _kl(new_logp, ref_logp):
    return (new_logp - ref_logp).detach()


def train(c):
    from trainer import (
        Meter, dev, emit, hf_load, make_gpt, optimizer_step, save_checkpoint, save_meta,
        save_requested, sequence_length, stopping,
    )
    algorithm = str(c.get("rl_algo") or "grpo").lower()
    if algorithm not in ("grpo", "ppo"):
        raise ValueError("اختر خوارزمية GRPO أو PPO")
    prompts = collect_prompts(c)
    if not prompts:
        raise ValueError("أضف مطالبات تدريب للتعلم المعزز")
    rules = _rules(c)
    pairs = collect_pairs(c)
    reward_path = str(c.get("reward_model") or "").strip()
    if not rules and not pairs and not reward_path:
        raise ValueError("حدد مكافآت قواعد أو أزواج تفضيل أو نموذج مكافأة")
    device = dev()
    base_path = str(c.get("base") or "")
    kind = "scratch" if c.get("rl_base") == "scratch" or os.path.isfile(os.path.join(base_path, "model.pt")) or (c.get("resume") and os.path.isfile(os.path.join(c["out"], "model.pt"))) else "hf"
    tok = None
    if kind == "scratch":
        source = c["out"] if c.get("resume") and os.path.isfile(os.path.join(c["out"], "model.pt")) else c.get("base")
        if not source or not os.path.isfile(os.path.join(source, "model.pt")):
            raise ValueError("التعلم المعزز من الصفر يحتاج مجلد نموذج مدرَّب يحتوي model.pt")
        ck = torch.load(os.path.join(source, "model.pt"), map_location="cpu", weights_only=True)
        from checkpoints import verify, state_for
        verify(ck)
        model = make_gpt()(*ck["cfg"],ck["sd"]["emb.weight"].shape[0], ck.get("architecture")).to(device)
        model._codec = perf.codec(ck.get("tokenizer"))
        model.load_state_dict(ck["sd"])
        model._mia_cfg = list(ck["cfg"])
        ctx = int(ck["cfg"][3])
        hidden = int(ck["cfg"][1])
    else:
        base = c.get("base")
        if not base:
            raise ValueError("حدد النموذج الأساسي للتعلم المعزز")
        src = c["out"] if c.get("resume") and os.path.isfile(os.path.join(c["out"], "adapter_config.json")) else base
        tok, model, device = hf_load(base)
        if c.get("lora", True):
            from peft import LoraConfig, PeftModel, get_peft_model
            if c.get("resume") and os.path.isfile(os.path.join(c["out"], "adapter_config.json")):
                model = PeftModel.from_pretrained(model, c["out"], is_trainable=True)
            else:
                model = get_peft_model(model, LoraConfig(r=int(c.get("rank", 8)), lora_alpha=int(c.get("alpha", 16)), lora_dropout=0.05, target_modules="all-linear", task_type="CAUSAL_LM"))
        ctx = sequence_length(c, model)
        hidden = int(getattr(model.config, "hidden_size", 0) or getattr(model.config, "n_embd", 256) or 256)
    ref = copy.deepcopy(model).to(device)
    ref.eval()
    for param in ref.parameters():
        param.requires_grad = False
    value_head = nn.Linear(hidden, 1).to(device) if algorithm == "ppo" else None
    params = [p for p in model.parameters() if p.requires_grad]
    if value_head is not None:
        params += list(value_head.parameters())
    update = optimizer_step(c, params, float(c.get("lr", 1e-5)))
    reward_model = None
    pair_reward = PairReward()
    if reward_path:
        reward_model = HfReward(reward_path, device)
        emit("log", msg="Loaded reward model")
    elif pairs:
        fitted = pair_reward.fit(pairs, steps=int(c.get("reward_steps", 60) or 60))
        emit("log", msg=f"Trained reward model from {fitted} preference pairs")
    prior = (state_for(ck,c["out"]) if kind=="scratch" else load_train_state(c["out"])) if c.get("resume") else None
    step = int((prior or {}).get("step", 0) or 0)
    start_epoch = int((prior or {}).get("epoch", 0) or 0)
    start_index = int((prior or {}).get("batch_index", 0) or 0)
    data_seed = int((prior or {}).get("data_seed") or c.get("data_seed") or 17)
    if prior:
        if prior.get("opt_sd"):
            try:
                update.load_state_dict(prior["opt_sd"])
            except Exception:
                pass
        if prior.get("rng"):
            restore_rng(prior["rng"])
        if prior.get("pair_reward"):
            pair_reward.load_state_dict(prior["pair_reward"])
        if value_head is not None and prior.get("value_sd"):
            try:
                value_head.load_state_dict(prior["value_sd"])
            except Exception:
                pass
    epochs = max(1, int(c.get("epochs", 1) or 1))
    group = max(2, int(c.get("group_size", 4) or 4))
    max_new = max(4, int(c.get("max_new", 32) or 32))
    temperature = float(c.get("temperature", 0.8) or 0.8)
    kl_coef = float(c.get("kl", 0.05) or 0.05)
    clip = float(c.get("ppo_clip", 0.2) or 0.2)
    total = epochs * len(prompts)
    update.bind_scheduler(total)
    if prior and prior.get("sched_sd"):
        try:
            update.load_sched(prior["sched_sd"])
        except Exception:
            pass
    meter = Meter(c, model=model, updater=update, ctx=ctx, batch_size=group, prior=prior)
    if prior:
        meter.bad_evals = int(prior.get("bad_evals", 0) or 0)
    system = str(c.get("system") or "")

    def score(prompt, response):
        value = 0.0
        parts = 0
        if rules:
            value += score_rules(response, rules)
            parts += 1
        if reward_model is not None:
            value += reward_model.score(prompt, response)
            parts += 1
        elif pairs:
            value += pair_reward.score(prompt, response)
            parts += 1
        return value / max(1, parts)

    def persist(epoch, index):
        payload = pack_state(
            kind="rl",
            phase=algorithm,
            step=step,
            epoch=epoch,
            batch_index=index,
            data_seed=data_seed,
            total=total,
            opt_sd=update.state_dict(),
            sched_sd=update.sched_state(),
            lr=update.lr(),
            best_loss=meter.best_loss,
            best_val_loss=meter.best_val_loss,
            best_step=meter.best_step,
            bad_evals=meter.bad_evals,
        )
        payload["pair_reward"] = pair_reward.state_dict()
        if value_head is not None:
            payload["value_sd"] = value_head.state_dict()
        save_train_state(c["out"], payload)
        meter.save_history()

    def save_policy(snapshot=False):
        if kind == "scratch":
            path = os.path.join(c["out"], "model.pt")
            payload = {"architecture": model.architecture, "formatVersion": 2, "tokenizer": model._codec.to_str() if model._codec else None, "sd": model.state_dict(), "cfg": list(getattr(model, "_mia_cfg", [len(model.blocks), hidden, model.blocks[0].nh, ctx])), "step": step, "total": total, "opt_sd": update.state_dict()}
            from checkpoints import signature
            payload["tokenizerHash"] = signature(payload["tokenizer"])
            payload["train_state"] = load_train_state(c["out"])
            torch.save(payload, path + ".tmp")
            os.replace(path + ".tmp", path)
            if snapshot:
                ck_dir = os.path.join(c["out"], "checkpoints")
                os.makedirs(ck_dir, exist_ok=True)
                torch.save(payload, os.path.join(ck_dir, f"step-{step:06d}.pt"))
            save_meta(c, {"kind": "scratch", "method": "rl", "step": step})
        else:
            save_checkpoint(c, model, tok, {"kind": "hf", "base": c.get("base"), "method": "rl"})

    def hidden_value(prompt):
        if value_head is None:
            return torch.zeros((), device=device)
        if kind == "scratch":
            ids = _scratch_ids(prompt, ctx, model) or [10]
            x = torch.tensor([ids], device=device)
            pooled = model.features(x).mean(dim=1)
            return value_head(pooled).reshape(())
        text = (system + "\n" if system else "") + prompt
        enc = tok(text, return_tensors="pt", truncation=True, max_length=ctx).to(device)
        out = model(**enc, output_hidden_states=True)
        pooled = out.hidden_states[-1].mean(dim=1)
        if pooled.shape[-1] != hidden:
            return value_head(F.pad(pooled, (0, max(0, hidden - pooled.shape[-1])))[:, :hidden]).reshape(())
        return value_head(pooled).reshape(())

    model.train()
    for epoch in range(start_epoch, epochs):
        order = list(range(len(prompts)))
        random.Random(data_seed + epoch).shuffle(order)
        begin = start_index if epoch == start_epoch else 0
        for offset, prompt_index in enumerate(order[begin:], start=begin):
            if stopping(c):
                persist(epoch, offset)
                save_policy(True)
                return
            prompt = prompts[prompt_index]
            responses = []
            for _ in range(group):
                if kind == "scratch":
                    responses.append(generate_scratch(model, prompt, max_new, temperature, ctx, device))
                else:
                    responses.append(generate_hf(model, tok, prompt, max_new, temperature, ctx, device, system))
            rewards = torch.tensor([score(prompt, text) for text in responses], device=device, dtype=torch.float32)
            lengths = [len(text) for text in responses]
            mean_reward = float(rewards.mean())
            std = float(rewards.std(unbiased=False)) if group > 1 else 1.0
            advantages = (rewards - rewards.mean()) / (std + 1e-6)
            policy_loss = torch.zeros((), device=device)
            kl_value = torch.zeros((), device=device)
            value_loss = torch.zeros((), device=device)
            if algorithm == "grpo":
                for response, advantage in zip(responses, advantages):
                    if kind == "scratch":
                        new_lp = scratch_logp(model, prompt, response, ctx, device)
                        with torch.no_grad():
                            ref_lp = scratch_logp(ref, prompt, response, ctx, device)
                    else:
                        new_lp = hf_logp(model, tok, prompt, response, ctx, device, system)
                        with torch.no_grad():
                            ref_lp = hf_logp(ref, tok, prompt, response, ctx, device, system)
                    policy_loss = policy_loss - advantage.detach() * new_lp
                    kl_value = kl_value + (new_lp - ref_lp)
                policy_loss = policy_loss / group
                kl_value = kl_value / group
                loss = policy_loss + kl_coef * kl_value
            else:
                old_logps = []
                with torch.no_grad():
                    for response in responses:
                        if kind == "scratch":
                            old_logps.append(scratch_logp(model, prompt, response, ctx, device))
                        else:
                            old_logps.append(hf_logp(model, tok, prompt, response, ctx, device, system))
                value = hidden_value(prompt)
                returns = rewards.mean()
                value_loss = F.mse_loss(value, returns.detach())
                for response, reward, old_lp in zip(responses, rewards, old_logps):
                    if kind == "scratch":
                        new_lp = scratch_logp(model, prompt, response, ctx, device)
                        with torch.no_grad():
                            ref_lp = scratch_logp(ref, prompt, response, ctx, device)
                    else:
                        new_lp = hf_logp(model, tok, prompt, response, ctx, device, system)
                        with torch.no_grad():
                            ref_lp = hf_logp(ref, tok, prompt, response, ctx, device, system)
                    ratio = torch.exp(new_lp - old_lp.detach())
                    adv = (reward - value.detach())
                    unclipped = ratio * adv
                    clipped = torch.clamp(ratio, 1 - clip, 1 + clip) * adv
                    policy_loss = policy_loss - torch.min(unclipped, clipped)
                    kl_value = kl_value + (new_lp - ref_lp)
                policy_loss = policy_loss / group
                kl_value = kl_value / group
                loss = policy_loss + 0.5 * value_loss + kl_coef * kl_value
            update(loss)
            step += 1
            meter.report(
                step, total, float(loss.detach()), epoch + 1, algorithm, sum(lengths),
                force=True, sample=lambda: responses[0], samples=group,
                rl={
                    "reward": round(mean_reward, 4),
                    "kl": round(float(kl_value.detach()), 4),
                    "policy_loss": round(float(policy_loss.detach()), 4),
                    "response_length": round(sum(lengths) / max(1, len(lengths)), 2),
                },
            )
            if save_requested(c) or meter.checkpoint_due(step) or meter.new_best:
                persist(epoch, offset + 1)
                save_policy(True)
                meter.mark_checkpoint("checkpoint", step)
            if meter.early_stopped:
                emit("log", msg=f"Early stopping triggered at step {step} (patience={meter.patience})")
                persist(epoch, offset + 1)
                save_policy(False)
                return
        start_index = 0
    persist(epochs, 0)
    save_policy(False)
    emit("eval", loss=float(meter.best_loss or 0), ppl=math.exp(min(float(meter.best_loss or 0), 20)))
