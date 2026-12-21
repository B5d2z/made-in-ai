import sys, tempfile, trainer
sys.stdout.reconfigure(encoding='utf-8', errors='replace')
d = tempfile.mkdtemp()
c = {"method": "scratch", "out": d, "data": [], "pairs": [{"prompt": "مرحبا", "response": "أهلاً بك!"}] * 40,
     "layers": 2, "hidden": 64, "heads": 4, "ctx": 64, "epochs": 2, "lr": 3e-3}
trainer.train(c)
print("REPLY:", trainer.answer(trainer.load_model(d), {"text": "مرحبا", "max": 30}))
print("SELFTEST OK")
