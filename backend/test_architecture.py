import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import torch
import trainer
import architecture
import checkpoints
from scratch_performance import codec, encode, decode

CASES = [
    dict(encoding="bytes"),
    dict(encoding="bpe", vocabSize=300, attention="gqa", kvHeads=2, headDim=6, activation="swiglu",
         norm="rmsnorm", position="rope", intermediate=35, bias=False, tieWeights=True, dropout=.1),
    dict(encoding="unigram", precision="bf16", accumulation=2, optimizer="sgd", gradient_checkpointing=True, vocabSize=300, attention="mqa", activation="silu", norm="rmsnorm"),
    dict(encoding="wordpiece", optimizer="adam", lr_scheduler="linear", vocabSize=300, attention="mha", position="rope", tieWeights=True)
]


class Engine(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        env = patch.dict(os.environ, MIA_DEVICE="cpu", TOKENIZERS_PARALLELISM="false")
        env.start()
        self.addCleanup(env.stop)
        torch.set_num_threads(1)
        self.cfg = dict(out=self.temp.name, method="scratch", layers=1, hidden=16, heads=4, ctx=16,
                        batch=2, epochs=1, pairs=[{"text":"Hello world مرحبا بالعالم"}]*12)

    def train(self, **kw):
        c = {**self.cfg, **kw}
        with patch.object(trainer, "emit"):
            try:
                trainer.train_scratch(c)
            finally:
                if "_rows" in c:
                    for f in c["_rows"].files:
                        f.close()
        return self.load("model.pt")

    def load(self, name):
        return torch.load(self.root/name, map_location="cpu", weights_only=True)

    def test_training(self):
        for case in CASES:
            with self.subTest(case=case):
                ck = self.train(**case)
                self.assertEqual(ck["step"], 30)
                model = trainer.load_model(self.temp.name)["m"]
                tok = codec(ck["tokenizer"])
                size = tok.get_vocab_size() if tok else 256
                self.assertEqual(model.emb.num_embeddings, size)
                self.assertEqual(model.head.out_features, size)
                self.assertEqual(sum(p.numel() for p in model.parameters()), architecture.budget(ck["architecture"],size)[0])
                self.assertEqual(decode(tok,encode(tok,"Hello مرحبا")), "Hello مرحبا")
                self.assertTrue(torch.isfinite(model(torch.tensor([[1,2,3]]))[0]).all())
                print("trained", case["encoding"], size, ck["step"])

    def test_restore(self):
        cfg = dict(**CASES[1], epochs=2, checkpoint_steps=10, lr_scheduler="cosine", warmup_steps=3)
        last = self.train(**cfg)
        self.assertEqual(last["step"],60)
        snap = "checkpoints/step-000050.pt"
        before = self.load(snap)
        def restore(name):
            return checkpoints.restore(self.root, self.root/name if name != "undo" else name)["step"]
        self.assertEqual(restore(snap),50)
        self.assertEqual(restore("undo"),60)
        self.assertEqual(restore(snap),50)
        state = self.load("train_state.pt")
        self.assertEqual(state["step"],50)
        self.assertEqual(state["sched_sd"]["last_epoch"],50)
        self.assertEqual(state["opt_sd"]["state"][0]["step"],50)
        self.assertTrue(torch.equal(state["rng"]["torch"],before["train_state"]["rng"]["torch"]))
        again = self.train(**cfg, resume=True)
        self.assertEqual(again["step"],60)
        for key, weight in last["sd"].items():
            torch.testing.assert_close(again["sd"][key], weight, rtol=0, atol=0)

    def test_export(self):
        from export_lm import export_language_model,load_scratch_bundle
        self.train(**CASES[1])
        original=trainer.load_model(self.temp.name)["m"]
        dest=self.root/"bundle"
        for fmt in ("safetensors","torchscript","export"):
            with self.subTest(fmt=fmt):
                result=export_language_model(self.root,dest,fmt)
                if fmt=="safetensors":
                    model,tok=load_scratch_bundle(dest)
                    self.assertIs(model.emb.weight,model.head.weight)
                    self.assertTrue(tok)
                    with patch("sys.argv",["trainer","import-scratch",str(dest),str(self.root/"imported.pt")]),patch.object(trainer,"emit"):
                        trainer._cli_main("import-scratch")
                    checkpoints.verify(self.load("imported.pt"))
                elif fmt=="torchscript":
                    load = getattr(torch.jit, "load", None)
                    if load is None:
                        from torch.jit._serialization import load
                    model=load(result["path"])
                else:
                    model=torch.export.load(result["path"]).module()
                for b,n in [(1,5),(3,12)]:
                    x=torch.randint(0,100,(b,n))
                    y=model(x)
                    torch.testing.assert_close(y[0] if fmt=="safetensors" else y,original(x)[0])

    def test_legacy_and_seed(self):
        first=self.train(seed=123)
        second=self.train(seed=123)
        for k,w in first["sd"].items():
            self.assertTrue(torch.equal(w,second["sd"][k]))
        for key in ("training","architecture","tokenizerHash","formatVersion","train_state"):
            first.pop(key,None)
        first.update(step=20,total=30)
        torch.save(first,self.root/"model.pt")
        self.assertTrue(trainer.load_model(self.temp.name)["m"])
        self.assertEqual(self.train(resume=True)["step"],30)

    @unittest.skipUnless(torch.cuda.is_available(),"CUDA unavailable")
    def test_fp16(self):
        with patch.dict(os.environ,MIA_DEVICE="cuda:0"):
            ck=self.train(precision="fp16",accumulation=2)
            self.assertTrue(ck["scaler"])
            self.assertEqual(ck["step"],30)

    def test_invalid(self):
        for cfg in (dict(heads=3),dict(attention="gqa",kvHeads=3),dict(position="rope",headDim=3),dict(dropout=1),dict(vocabSize=123)):
            with self.assertRaises(ValueError):
                architecture.resolve({**self.cfg, **cfg})


if __name__ == "__main__":
    unittest.main()
