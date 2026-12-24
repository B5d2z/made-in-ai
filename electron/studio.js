const fs = require('fs');
const os = require('os');
const path = require('path');

function runTrainer(spawnPython, trainer, args, settings, token, target) {
  return new Promise((resolve, reject) => {
    const child = spawnPython([trainer, ...args], settings, token);
    let buffer = '';
    let result;
    let error = '';
    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const event = JSON.parse(line);
          if (event.type === 'result') result = event.result;
          else if (event.type === 'error') error = event.msg;
          else if (event.type === 'progress' && target) target.send('studio:event', event);
        } catch {}
      }
    });
    child.stderr.on('data', (chunk) => { error += chunk.toString('utf8'); });
    child.on('error', reject);
    child.on('close', (code) => code === 0 ? resolve(result) : reject(new Error(error.trim() || 'انتهى السكربت بخطأ')));
  });
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

function copyTree(from, to) {
  if (!fs.existsSync(from)) return;
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(from)) {
    const source = path.join(from, name);
    const target = path.join(to, name);
    if (fs.statSync(source).isDirectory()) copyTree(source, target);
    else fs.copyFileSync(source, target);
  }
}

module.exports = function registerStudio({ ipcMain, runs, spawnPython, TRAINER, workspace, settingsOf, hfToken, app, unload, finishRun }) {
  const modelsRoot = () => path.join(workspace(), 'models');
  const noteFile = (dir) => path.join(dir, 'project.json');
  const mark = (id, name, on) => {
    const run = runs.get(id);
    if (!run?.out) return false;
    const flag = path.join(run.out, name);
    if (on) fs.writeFileSync(flag, '1');
    else fs.rmSync(flag, { force: true });
    return on;
  };
  const runMedia = (args) => runTrainer(spawnPython, TRAINER, args, settingsOf(), hfToken());

  ipcMain.handle('studio', async (event, action, payload = {}) => {
    if (action === 'pause') return mark(payload.id, '.paused', !!payload.paused);
    if (action === 'saveCheckpoint') return mark(payload.id, '.save', true);
    if (action === 'mediaCaps') return runMedia(['media-caps']);
    if (action === 'inspectImageDataset') return runMedia(['inspect-image', payload.folder]);
    if (action === 'inspectAudioDataset') return runMedia(['inspect-audio', payload.folder, JSON.stringify(payload.options || {})]);
    if (action === 'previewImageAug') return runMedia(['preview-image-aug', payload.file, JSON.stringify({ size: payload.size, channels: payload.channels, aug: payload.aug || {} })]);
    if (action === 'inspectAudioSample') return runMedia(['inspect-audio-sample', payload.file, JSON.stringify({ sampleRate: payload.sampleRate, channels: payload.channels, maxSeconds: payload.maxSeconds, preprocess: payload.preprocess, aug: payload.aug })]);
    if (action === 'predictAudioB64') {
      const tmp = path.join(os.tmpdir(), `mia-mic-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
      fs.writeFileSync(tmp, JSON.stringify({ wavBase64: payload.wavBase64 }), 'utf8');
      try {
        return await runMedia(['predict-audio-b64', payload.dir, tmp]);
      } finally {
        fs.rmSync(tmp, { force: true });
      }
    }
    if (action === 'readImageDataUrl') {
      const file = payload.file;
      if (!file || !fs.existsSync(file)) throw new Error('الملف غير موجود');
      const ext = path.extname(file).toLowerCase().replace('.', '');
      const mime = ext === 'jpg' ? 'image/jpeg' : (ext === 'webp' ? 'image/webp' : (ext === 'bmp' ? 'image/bmp' : 'image/png'));
      return `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
    }
    if (action === 'readEvalReport') {
      const meta = readJson(path.join(payload.dir, 'meta.json'));
      return meta?.eval_report || null;
    }
    if (action === 'readHistory') {
      const file = path.join(payload.dir, 'history.json');
      const data = readJson(file);
      return Array.isArray(data) ? data : [];
    }
    if (action === 'stopAndKeep') {
      const run = runs.get(payload.id);
      if (!run) return false;
      mark(payload.id, '.stop', true);
      setTimeout(() => { if (runs.get(payload.id) === run) { run.proc.kill(); finishRun(payload.id, run); } }, 8000);
      return true;
    }
    if (action === 'benchmark') {
      const score = await runTrainer(spawnPython, TRAINER, ['benchmark', payload.dir, payload.text], settingsOf(), hfToken());
      const note = readJson(noteFile(payload.dir)) || {};
      const entry = { at: Date.now(), loss: score, ppl: Math.exp(Math.min(score, 20)) };
      writeJson(noteFile(payload.dir), { ...note, benchmarks: [...(note.benchmarks || []), entry].slice(-25) });
      return entry;
    }
    if (action === 'predict') return runTrainer(spawnPython, TRAINER, ['classify', payload.dir, payload.input], settingsOf(), hfToken());
    if (action === 'inspectDetect') return runMedia(['inspect-detect', payload.folder]);
    if (action === 'loadDetect') return runMedia(['load-detect', payload.folder]);
    if (action === 'saveDetect') {
      const tmp = path.join(os.tmpdir(), `mia-detect-${Date.now()}.json`);
      fs.writeFileSync(tmp, JSON.stringify({ classes: payload.classes || [], images: payload.images || [] }), 'utf8');
      try {
        return await runMedia(['save-detect', payload.folder, tmp]);
      } finally {
        fs.rmSync(tmp, { force: true });
      }
    }
    if (action === 'convertDetect') return runMedia(['convert-detect', payload.folder, payload.dest, payload.format]);
    if (action === 'predictDetect') return runMedia(['predict-detect', payload.dir, payload.file, String(payload.conf ?? 0.25), String(payload.iou ?? 0.45)]);
    if (action === 'predictDetectVideo') return runMedia(['predict-detect-video', payload.dir, payload.file, String(payload.conf ?? 0.25), String(payload.iou ?? 0.45)]);
    if (action === 'exportDetect') return runMedia(['export-detect', payload.dir, payload.dest, payload.format || 'torchscript']);
    if (action === 'exportLm') return runMedia(['export-lm', payload.dir, payload.dest, payload.format || 'safetensors']);
    if (action === 'trainTokenizer') {
      const tmp = path.join(os.tmpdir(), `mia-tok-${Date.now()}.json`);
      fs.writeFileSync(tmp, JSON.stringify({ source: payload.source, dest: payload.dest, vocabSize: payload.vocabSize, minFrequency: payload.minFrequency }), 'utf8');
      try {
        return await runMedia(['train-tokenizer', tmp]);
      } finally {
        fs.rmSync(tmp, { force: true });
      }
    }
    if (action === 'encodeTokenizer') return runMedia(['encode-tokenizer', payload.path, payload.text || '']);
    if (action === 'modelInfo') {
      const tmp = path.join(os.tmpdir(), `mia-model-info-${Date.now()}.json`);
      fs.writeFileSync(tmp, JSON.stringify({ cfg: payload.cfg || {}, out: payload.out || null }), 'utf8');
      try {
        return await runMedia(['model-info', tmp]);
      } finally {
        fs.rmSync(tmp, { force: true });
      }
    }
    if (action === 'notes') return readJson(noteFile(payload.dir)) || {};
    if (action === 'saveNotes') {
      const next = { ...(readJson(noteFile(payload.dir)) || {}), ...payload.patch };
      writeJson(noteFile(payload.dir), next);
      return next;
    }
    if (action === 'importModel') {
      const name = path.basename(payload.source).replace(/[^a-z0-9._-]+/gi, '-');
      const target = path.join(modelsRoot(), name);
      if (path.resolve(payload.source) !== path.resolve(target)) copyTree(payload.source, target);
      return target;
    }
    if (action === 'versions') {
      const folder = path.join(payload.dir, 'checkpoints');
      if (!fs.existsSync(folder)) return [];
      return fs.readdirSync(folder).filter((name) => name.endsWith('.pt')).sort().reverse().map((name) => ({
        name,
        path: path.join(folder, name),
        bytes: fs.statSync(path.join(folder, name)).size,
        mtime: fs.statSync(path.join(folder, name)).mtimeMs,
      }));
    }
    if (action === 'restore') {
      unload();
      const target = path.join(payload.dir, fs.existsSync(path.join(payload.dir, 'detector.pt')) ? 'detector.pt' : (fs.existsSync(path.join(payload.dir, 'classifier.pt')) ? 'classifier.pt' : 'model.pt'));
      fs.copyFileSync(payload.file, target);
      return true;
    }
    if (action === 'share') {
      const target = path.join(app.getPath('downloads'), `${payload.name || 'model'}-share`);
      copyTree(payload.dir, target);
      return target;
    }
    throw new Error(`إجراء غير معروف: ${action}`);
  });
};
