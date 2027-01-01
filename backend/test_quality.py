import json
import unittest
from unittest.mock import patch
from pathlib import Path
import tempfile
import os
os.environ.setdefault("USE_TF","0")
import torch
import data_quality as quality
import trainer
from tokenizer_lab import train_tokenizer, encode_with_tokenizer
from scratch_performance import codec


class Quality(unittest.TestCase):
    def setUp(self):
        folder=tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root=Path(folder.name)
        self.c=dict(out=folder.name,seed=45,ctx=96,epochs=1,batch=3,lr=.003,method="dpo",base="test")
        torch.set_num_threads(1)
        env=patch.dict(os.environ,MIA_DEVICE="cpu",HF_HUB_OFFLINE="1",TOKENIZERS_PARALLELISM="false")
        env.start()
        self.addCleanup(env.stop)
        quality.initialize(self.c)

    def rows(self, records):
        self.c["pairs"]=records
        rows=trainer.data(self.c)
        for stream in rows.files:
            self.addCleanup(stream.close)
        return rows

    def test_partition(self):
        records=[dict(text=f"Document {i} continues "+str(j)+" lorem ipsum "*10,document_id=i+1)
                 for i in range(22) for j in range(3)]
        records.append(records[0])
        rows=self.rows(records)
        self.assertEqual(len(rows),66)
        for i in range(0,66,3):
            self.assertEqual(len(set(rows.split[i:i+3])),1)
        self.assertEqual(set(rows.split),{"train","validation","test"})
        self.assertEqual(self.c["_quality"]["duplicates"],1)

    def test_labels(self):
        row=dict(messages=[dict(role=role,content=msg) for role,msg in
            [("system","sys"),("user","Q"),("assistant","أهلا"),("user","again"),("assistant","answer")]])
        ids, use=quality.targets(row,self.c)
        self.assertEqual(bytes(t for t,m in zip(ids,use) if m).decode(),"أهلاanswer")
        enc,labels=quality.collate([([0,1,2],[-100,1,2]),([0,1],[-100,1])],0,"cpu")
        self.assertTrue((labels[enc["attention_mask"]==0]==-100).all())
        self.assertTrue(all(quality.targets({"text":"abc"},self.c)[1]))

    def test_lab(self):
        src=self.root/"data.jsonl"
        texts=["أهلًا بالعالم 🌐","Hello world!","def run(x):\n    return x+1","a\tb"]
        src.write_text("\n".join(json.dumps(x) for x in [
            dict(prompt=texts[0],response=texts[1]),dict(messages=[dict(content=texts[2])]),
            dict(conversations=[dict(value=texts[3])])]),encoding="utf8")
        result=train_tokenizer(src,self.root/"tokenizer",320)
        self.assertEqual(result["texts"],4)
        tok=codec(Path(result["path"]).read_text(encoding="utf8"))
        for text in texts:
            self.assertEqual(tok.decode(encode_with_tokenizer(result["path"],text)["ids"]),text)

    def test_rewards_only_use_training_split(self):
        from rl_training import collect_prompts, collect_pairs
        self.c["method"]="rl"
        rows=self.rows([dict(prompt=f"record {i}",chosen="one",rejected="two") for i in range(30)]+[dict(prompt="test prompt")])
        expected=[rows[i]["prompt"] for i in range(len(rows)) if rows.split[i]=="train"]
        self.assertEqual(collect_prompts(self.c),expected)
        self.assertEqual([item["prompt"] for item in collect_pairs(self.c)],[p for p in expected if p!="test prompt"])

    def test_hf_roundtrip(self):
        from tokenizers import Tokenizer, models, pre_tokenizers, trainers
        from transformers import PreTrainedTokenizerFast, GPT2Config, GPT2LMHeadModel
        from model_info import inspect_project_model
        raw = Tokenizer(models.BPE())
        raw.pre_tokenizer=pre_tokenizers.ByteLevel(add_prefix_space=False)
        raw.train_from_iterator(["test"],trainers.BpeTrainer(vocab_size=257, initial_alphabet=pre_tokenizers.ByteLevel.alphabet(),
                                special_tokens=["<pad>"],show_progress=False))
        tok=PreTrainedTokenizerFast(tokenizer_object=raw,pad_token="<pad>")
        base=GPT2LMHeadModel(GPT2Config(n_positions=96,n_layer=1,n_head=2,n_embd=16,vocab_size=len(tok),
                                        bos_token_id=None,eos_token_id=None))
        self.c.update(method="full", batch=4, pairs=[dict(prompt=f"q {i}",response="answer") for i in range(20)])
        with patch.object(trainer,"hf_load",return_value=(tok,base,"cpu")), patch.object(trainer,"emit"):
            trainer.train(self.c)
        saved=trainer.load_train_state(self.c["out"])
        self.assertEqual(saved["step"],4)
        self.assertEqual(saved["phase"],"sft")
        self.assertEqual(saved["step"],json.loads((self.root/"meta.json").read_text())["step"])
        self.assertGreater(inspect_project_model(self.c,self.root)["params"],0)
        saved_model=trainer.load_model(self.root)["m"]
        for name, value in base.state_dict().items():
            torch.testing.assert_close(saved_model.state_dict()[name],value)

    def test_dpo(self):
        from tokenizers import Tokenizer, models, pre_tokenizers, trainers
        from transformers import PreTrainedTokenizerFast,GPT2Config,GPT2LMHeadModel
        from peft import LoraConfig,get_peft_model
        raw=Tokenizer(models.BPE())
        raw.pre_tokenizer=pre_tokenizers.ByteLevel(add_prefix_space=False)
        raw.train_from_iterator(["sample"],trainers.BpeTrainer(vocab_size=257,
            initial_alphabet=pre_tokenizers.ByteLevel.alphabet(),special_tokens=["<pad>"],show_progress=False))
        tok=PreTrainedTokenizerFast(tokenizer_object=raw,pad_token="<pad>")
        base=GPT2LMHeadModel(GPT2Config(n_positions=96,n_layer=1,n_head=2,n_embd=16,vocab_size=len(tok),bos_token_id=None,eos_token_id=None))
        model=get_peft_model(base,LoraConfig(r=2,lora_alpha=4,target_modules=["c_attn"],task_type="CAUSAL_LM"))
        rows=self.rows([dict(prompt=f"sample {i}?",chosen="yes",rejected="no") for i in range(20)])
        pref=trainer.View(rows,[i for i in rows.pref if rows.split[i]=="train"])
        seen=set()
        original=trainer.logp
        def observe(m,t,p,*args):
            if torch.is_grad_enabled():
                seen.update(p)
            return original(m,t,p,*args)
        old=[x.detach().clone() for x in model.parameters() if x.requires_grad]
        with patch.object(trainer,"logp",observe),patch.object(trainer,"emit"),patch.object(trainer,"save_checkpoint"):
            trainer.dpo_loop(model,tok,pref,self.c,"cpu")
        self.assertEqual(seen,{trainer.pfx("",r["prompt"]) for r in pref})
        self.assertEqual(len(seen),16)
        self.assertTrue(any(not torch.equal(a,b) for a,b in zip(old,[x for x in model.parameters() if x.requires_grad])))
        report=json.loads((self.root/"dpo-evaluation.json").read_text())
        for name in ("before","after","test"):
            self.assertTrue(torch.isfinite(torch.tensor(list(report[name].values()))).all())
        print("DPO",report)


if __name__=="__main__":
    unittest.main()
