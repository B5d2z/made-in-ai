import json
import os
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch

import torch

import data_quality as quality
import local_api
import model_info
import trainer
import checkpoints


class Reliability(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.c = dict(out=folder.name, method="scratch", layers=1, heads=2, hidden=16,
                      ctx=16, batch=2, epochs=1, pairs=[{"text": "مرحبا hello world!"}])
        device = patch.dict(os.environ, MIA_DEVICE="cpu")
        device.start()
        self.addCleanup(device.stop)
        torch.set_num_threads(1)

    def test_spilled_examples_preserve_order_and_mask(self):
        examples = quality.Examples(threshold=10)
        self.addCleanup(examples.close)
        for index in range(1000):
            examples.append(([index, 2, 99999], [-100, 2, 99999]))
        self.assertEqual(examples[-1], ([999, 2, 99999], [-100, 2, 99999]))
        self.assertEqual(examples[10:12][1][0][0], 11)
        self.assertEqual(examples[0][1][0], -100)
        with self.assertRaises(IndexError):
            _ = examples[len(examples)]
        data = quality.examples([{"prompt": "سؤال", "response": "رد"}], [0], self.c, None, 8)
        self.addCleanup(data.close)
        self.assertEqual(bytes(x for _, labels in data for x in labels[1:] if x != -100).decode(), "رد")

    def test_partition_keeps_similar_documents_together(self):
        partition = quality.Partition()
        for suffix in ("yes", "no", "yes"):
            row = {"text": " ".join(str(i) for i in range(100)) + " " + suffix}
            partition.add(row, row, None)
        self.assertEqual(partition.finish(self.c), ["train", "train"])
        self.assertEqual(self.c["_quality"]["groups"], 1)
        self.assertEqual(self.c["_quality"]["duplicates"], 1)

    def test_cancel_before_first_batch(self):
        (self.root/".stop").touch()
        with patch.object(trainer, "emit") as emit:
            trainer.train(self.c)
        self.assertFalse((self.root/"model.pt").exists())
        self.assertEqual(emit.call_args.args[0], "done")

    def test_nonfinite_loss_preserves_weights(self):
        weight = torch.nn.Parameter(torch.tensor(1.0))
        update = trainer.optimizer_step(self.c, [weight], 0.01)
        with self.assertRaisesRegex(ValueError, "Non-finite"):
            update(weight*float("nan"))
        self.assertEqual(weight.item(), 1.)

    def test_scratch_stop_and_inspection(self):
        def listener(kind, **payload):
            if kind == "progress":
                (self.root/".stop").touch()
        with patch.object(trainer, "emit", listener):
            trainer.train(self.c)
        ck = torch.load(self.root/"model.pt", weights_only=True, map_location="cpu")
        self.assertLess(ck["step"], ck["total"])
        self.assertEqual(ck["step"], ck["train_state"]["step"])
        info = model_info.inspect_project_model(self.c, self.root)
        self.assertEqual(info["params"], sum(p.numel() for p in trainer.load_model(self.root)["m"].parameters()))

    def test_write_failure_rolls_back_model_state_and_metadata(self):
        target = self.root/"model.pt"
        def save(step):
            checkpoints.save_native(target, {"step":step, "train_state":{"step":step}}, {"step":step})
        save(50)
        replace = os.replace

        def fail_last(source, dest):
            if Path(dest) == target:
                raise OSError("simulated disk write failure")
            replace(source, dest)

        with patch.object(os, "replace", fail_last), self.assertRaises(OSError):
            save(60)
        for name in ("model.pt", "train_state.pt"):
            self.assertEqual(torch.load(self.root/name, weights_only=True)["step"], 50)
        self.assertEqual(json.loads((self.root/"meta.json").read_text())["step"], 50)
        self.assertEqual(len(list(self.root.iterdir())), 3)

    def test_hf_state_tracks_model_and_tokenizer(self):
        class Saved:
            def __init__(self, name):
                self.name = name

            def save_pretrained(self, directory):
                (Path(directory)/self.name).write_text("data")

        self.c.update(method="full", resume=True)
        trainer.save_checkpoint(self.c, Saved("model.safetensors"), Saved("tokenizer.json"),
                                {"step":3}, {"step":3, "total":6})
        self.assertEqual(trainer._resume_blob(self.c)["step"], 3)
        for name in ("model.safetensors", "tokenizer.json", "meta.json", "train_state.pt"):
            self.assertTrue((self.root/name).exists())
        trainer.save_checkpoint(self.c, Saved("model.safetensors"), Saved("tokenizer.json"),
                                {"step":6}, {"step":6, "total":6})
        self.assertIsNone(trainer._resume_blob(self.c))

    def test_streamed_retrieval(self):
        path = self.root/"doc.txt"
        path.write_text("cat dog cat dog cat cat ", encoding="utf8")
        self.assertEqual(trainer.retrieve([path], "cat", k=2, size=8), ["cat cat ", "cat dog "])
        self.assertEqual(trainer.retrieve([path], "missing"), [])
        with self.assertRaises(ValueError):
            trainer.retrieve([path], "cat", size=0)

    def test_media_splits_keep_files_and_segments_together(self):
        groups = {str(i): [(i, j) for j in range(4)] for i in range(9)}
        split = quality.split_media(groups, .2, .2, 7)
        self.assertTrue(all(split))
        self.assertEqual(sum(len({i for i,_ in items}) for items in split), len(groups))
        self.assertEqual(quality.split_media({"a":[1,2]},.2,.2,7), ([1,2],[],[]))
        self.assertEqual(quality.split_media(groups,0,0,7)[1:],([],[]))

    def test_media_models_train_and_reload(self):
        from PIL import Image
        import media_training
        import detect_training
        import wave
        import numpy as np
        gen = np.random.default_rng(7)
        for kind in ("image", "audio", "detect"):
            with self.subTest(method=kind):
                root = self.root/kind
                source, out = root/"data", root/"model"
                source.mkdir(parents=True)
                if kind == "detect":
                    (source/"classes.txt").write_text("object")
                for i in range(12):
                    folder = source if kind=="detect" else source/str(i%2)
                    folder.mkdir(exist_ok=True)
                    if kind == "audio":
                        example = folder/f"{i}.wav"
                        with wave.open(str(example),"wb") as audio:
                            audio.setparams((1,2,16000,0,"NONE","NONE"))
                            audio.writeframes(gen.integers(-2000,2000,16000,dtype=np.int16).tobytes())
                    else:
                        example = folder/f"{i}.png"
                        Image.new("RGB",(64,64),(i,50,70)).save(example)
                        if kind=="detect":
                            (folder/f"{i}.txt").write_text("0 0.5 0.5 0.25 0.25")
                cfg = dict(method=kind, data=[str(source)], out=str(out), epochs=1, batch=2,
                           size=64, seconds=1, detect_format="yolo", seed=1)
                with patch.object(trainer, "emit"):
                    trainer.train(cfg)
                meta = json.loads((out/"meta.json").read_text(encoding="utf8"))
                state = torch.load(out/"train_state.pt", map_location="cpu", weights_only=True)
                self.assertGreater(meta["step"], 0)
                self.assertEqual(state["step"], meta["step"])
                if kind == "detect":
                    detect_training.load_detector(out, "cpu")
                else:
                    media_training.predict(out, str(example), "cpu")

    def test_document_zero_does_not_split(self):
        part = quality.Partition()
        for i in range(50):
            row = {"document_id": i//2, "text": str(i)}
            part.add(row, row, None)
        part.finish(self.c)
        self.assertEqual(self.c["_quality"]["groups"], 25)

    def test_gpu_readout(self):
        with patch.object(trainer.subprocess, "check_output", return_value="65, 46.3") as read:
            self.assertEqual(trainer._gpu_telemetry(1), {"gpu_temp":65, "gpu_power":46.3})
            self.assertIn("1", read.call_args.args[0])

    def test_image_format_and_memory_guard(self):
        from image_input import open_image
        from PIL import Image
        from types import SimpleNamespace
        im = Image.new("RGB", (16,16))
        path = self.root/"input.png"
        im.save(path, format="TIFF")
        with self.assertRaises(OSError), open_image(path):
            self.fail("unexpected format")
        im.save(path)
        with patch("image_input.psutil.virtual_memory", return_value=SimpleNamespace(available=32)):
            with self.assertRaises(ValueError), open_image(path):
                self.fail("memory guard missing")

    def test_local_generation_serializes_work_and_recovers(self):
        entered, finish = threading.Event(), threading.Event()

        def generate(directory, text, payload):
            entered.set()
            if not finish.wait(5):
                raise TimeoutError()
            return text

        server = local_api.LocalServer(("127.0.0.1", 0), local_api.make_handler(generate, "test-only"))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)

        def request(limit, key="test-only"):
            conn = HTTPConnection("127.0.0.1", server.server_port, timeout=6)
            try:
                conn.request("POST", "/generate", json.dumps({"dir": "test", "text": "أهلا", "max": limit}),
                             {"Content-Type": "application/json", "Authorization": "Bearer "+key})
                reply = conn.getresponse()
                return reply.status, json.loads(reply.read())
            finally:
                conn.close()

        self.assertEqual(request(1, "")[0], 401)
        self.assertEqual(request(-1)[0], 400)
        with ThreadPoolExecutor(max_workers=1) as pool:
            active = pool.submit(request, 10)
            try:
                self.assertTrue(entered.wait(3))
                self.assertEqual(request(1)[0], 429)
            finally:
                finish.set()
            self.assertEqual(active.result(), (200, {"reply": "أهلا"}))
        self.assertEqual(request(1)[0], 200)


if __name__ == "__main__":
    unittest.main()
