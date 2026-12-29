const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const run = require('util').promisify(execFile);
const local = 'http://127.0.0.1:11434/api/';

async function ollamaRequest(endpoint, body) {
  let response;
  try {
    response = await fetch(local + endpoint, {
      ...(body ? { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}),
      signal: AbortSignal.timeout(180000), redirect: 'error',
    });
  } catch (error) {
    const code = error?.cause?.code || error?.code || '';
    if (code === 'ECONNREFUSED' || /ECONNREFUSED|fetch failed/i.test(String(error))) {
      throw Error('Ollama غير متصل. شغّله ثم أعد المحاولة.');
    }
    throw Error('تعذّر الاتصال بـ Ollama.');
  }
  const data = await response.json();
  if (!response.ok || data.error) throw Error(data.error || 'Ollama unavailable');
  return data;
}

function pythonFailure(error, stderr) {
  const text = String(error || '').trim();
  if (text) return text;
  const raw = String(stderr || '').trim();
  if (!raw) return 'انتهى السكربت بخطأ';
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (/^(?:File "|~|\^+)|Traceback \(most recent call last\):/.test(line)) continue;
    return line.replace(/^[A-Za-z_][\w.]*(?:Error|Exception):\s*/, '') || line;
  }
  return 'تعذّر إكمال العملية.';
}

async function hardware() {
  const ram = os.totalmem(), used = ram - os.freemem();
  const gpus = [];
  try {
    const result = await run('nvidia-smi.exe', ['--query-gpu=index,name,utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 4500 });
    for (const line of result.stdout.trim().split(/\r?\n/)) {
      const [index, name, load, taken, total] = line.split(/,\s*/);
      if (name) gpus.push({ index, name, load: Number(load) || 0, used: Number(taken), total: Number(total) });
    }
  } catch {}
  return { ram, used, gpus };
}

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
    child.on('close', (code) => code === 0 ? resolve(result) : reject(new Error(pythonFailure(error && !/Traceback \(most recent call last\):/.test(error) ? error : '', error))));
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

module.exports = function registerStudio({ ipcMain, runs, measuringSpeed = {active:false}, spawnPython, TRAINER, workspace, settingsOf, hfToken, app, unload, finishRun }) {
  const noteFile = (dir) => path.join(dir, 'project.json');
  const loadedOllama = new Set();
  const tasks = new Set();

  const runMedia = (args) => runTrainer(spawnPython, TRAINER, args, settingsOf(), hfToken());

  ipcMain.handle('studio:run', async (event, action, payload = {}) => {
    if (action === 'importTrainingProject') {
      const {id,name,source}=payload;
      if(!/^p[a-z0-9]{5,40}$/.test(id)||!name||!path.isAbsolute(source))throw Error('Invalid project');
      const folder=fs.existsSync(path.join(source,'model','model.pt'))?path.join(source,'model'):source;
      const file=path.join(folder,'model.pt');
      const bundle=!fs.existsSync(file)&&fs.existsSync(path.join(folder,'config.json'))&&
        JSON.parse(await fs.promises.readFile(path.join(folder,'config.json'),'utf8')).model_type==='made_in_ai';
      if(!bundle&&!fs.existsSync(file)){
        const files=await fs.promises.readdir(folder);
        if(!files.includes('config.json')||!files.some(x=>x.endsWith('.safetensors')&&!x.startsWith('adapter_model')))throw Error('اختر مجلد نموذج MADE IN AI أو نموذج Hugging Face كامل بصيغة Safetensors');
        return {cfg:{method:'lora',base:folder,rank:16,alpha:32,lr:0.0002,ctx:512}};
      }
      let shape=bundle?{layers:1}:await runMedia(['inspect-scratch',file]);
      if(!shape?.layers) throw Error('Invalid checkpoint');
      const slug=String(name).replace(/[^\w\u0600-\u06FF-]+/g,'_').slice(0,40)||'project';
      const dir=path.join(workspace(),'Projects',slug+'-'+id);
      const out=path.join(dir,'model');
      await fs.promises.mkdir(dir);
      await fs.promises.mkdir(out);
      if(bundle)shape=await runMedia(['import-scratch',folder,path.join(out,'model.pt')]);
      else await fs.promises.copyFile(file,path.join(out,'model.pt'),fs.constants.COPYFILE_EXCL);
      await fs.promises.writeFile(path.join(out,'meta.json'),JSON.stringify({method:'scratch',kind:'scratch'}));
      return {dir,out,cfg:{method:'scratch',lr:0.0003,...shape,resume:true}};
    }
    if (action === 'scratchSpeed') {
      if (measuringSpeed.active || runs.size) throw Error('Wait for the active training or benchmark to finish.');
      measuringSpeed.active = true;
      try {
        const keys=Object.keys(require('../backend/architecture.json').fields);
        const config=Object.fromEntries([...keys,'engine'].map(k=>[k,payload[k]]));
        return await runTrainer((args)=>{
          const child=spawnPython(args);
          tasks.add(child);
          child.once('close',()=>tasks.delete(child));
          return child;
        }, TRAINER, ['scratch-speed', JSON.stringify(config)], {}, '');
      } finally { measuringSpeed.active = false; }
    }
    if (action === 'hardware') return hardware();
    if (action === 'release') {
      const jobs = [...runs.values()].map((child) => finishRun(child));
      for (const child of tasks) jobs.push(new Promise((resolve) => { child.once('close', resolve); child.kill(); }));
      await Promise.all([unload(), ...jobs]);
      for (const model of loadedOllama) {
        try { await ollamaRequest('generate', { model, keep_alive: 0 }); } catch {}
      }
      loadedOllama.clear();
      return true;
    }
    if (action === 'models') {
      try { return ((await ollamaRequest('tags')).models || []).map((item) => item.name); }
      catch { return []; }
    }
    if (action === 'optionalDeps') {
      try {
        const result = await runMedia(['optional-deps']);
        return result || { onnx: false };
      } catch {
        return { onnx: false };
      }
    }
    if (action === 'ollama') {
      const model = payload.model;
      if (payload.unload) {
        await ollamaRequest('generate', { model, keep_alive: 0 });
        loadedOllama.delete(model);
        return true;
      }
      loadedOllama.add(model);
      const message = { role: 'user', content: payload.text };
      if (payload.image) {
        if (!/\.(png|jpe?g|webp)$/i.test(payload.image) || fs.statSync(payload.image).size > 15000000) throw Error('Image must be under 15 MB');
        message.images = [(await fs.promises.readFile(payload.image)).toString('base64')];
      }
      const device = settingsOf().device || 'auto';
      const options = { num_ctx: payload.ctx, num_predict: payload.max, temperature: payload.temperature };
      if (device === 'cpu') options.num_gpu = 0;
      if (String(device).includes(':')) options.main_gpu = Number(String(device).split(':')[1]);
      return (await ollamaRequest('chat', { model, stream: false, options, messages: [...(payload.history || []), message] })).message.content;
    }
    if (action === 'setLearningRate') {
      const child=runs.get(payload.id);
      const rate=payload.rate;
      if (!child?.ratePath || !Number.isFinite(rate) || rate<1e-7 || rate>0.01) throw Error('Invalid learning rate or inactive scratch project');
      const temp=child.ratePath+'.tmp';
      fs.writeFileSync(temp,String(rate));
      fs.renameSync(temp,child.ratePath);
      return true;
    }
    if (action === 'pause') {
      const child = runs.get(payload.id);
      if (!child?.pausePath) throw Error('Training is not running');
      if (payload.paused) fs.writeFileSync(child.pausePath, '1');
      else fs.rmSync(child.pausePath, { force: true });
      return !!payload.paused;
    }
    if (action === 'saveCheckpoint') {
      const child = runs.get(payload.id);
      if (!child?.savePath) throw Error('Training is not running');
      fs.writeFileSync(child.savePath, '1');
      return true;
    }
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
      const child = runs.get(payload.id);
      if (!child) return false;
      if (child.stopPath) fs.writeFileSync(child.stopPath, '1');
      setTimeout(() => { if (runs.get(payload.id) === child) { child.kill(); finishRun(child); } }, 8000);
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
      const target = path.resolve(payload.source);
      if (/[\r\n"]/.test(target) || (!target.toLowerCase().endsWith('.gguf') && !fs.existsSync(path.join(target, 'config.json')))) {
        throw Error('اختر ملف GGUF أو نموذج Safetensors كاملاً ومتوافقاً مع Ollama.');
      }
      const folder = fs.mkdtempSync(path.join(app.getPath('temp'), 'mia-ollama-'));
      const spec = path.join(folder, 'Modelfile');
      const id = 'mia-' + path.basename(target, path.extname(target)).toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 36) + '-' + Date.now();
      fs.writeFileSync(spec, 'FROM "' + target.replaceAll('\\', '/') + '"\n');
      const exe = path.join(app.getPath('home'), 'AppData/Local/Programs/Ollama/ollama.exe');
      try {
        await run(fs.existsSync(exe) ? exe : 'ollama.exe', ['create', id, '-f', spec], { windowsHide: true, timeout: 900000, maxBuffer: 16 * 1024 * 1024 });
        return id;
      } catch {
        throw Error('تأكد من تشغيل Ollama وتوافق النموذج وتوفر مساحة كافية.');
      } finally {
        fs.rmSync(folder, { recursive: true, force: true });
      }
    }
    if (action === 'versions') {
      const folder = path.join(payload.dir, 'checkpoints');
      const undo=path.join(payload.dir,'.undo.pt');
      const items=(fs.existsSync(folder)?fs.readdirSync(folder):[]).filter((name) => name.endsWith('.pt')).sort().reverse().map((name) => ({
        name,
        path: path.join(folder, name),
        bytes: fs.statSync(path.join(folder, name)).size,
        mtime: fs.statSync(path.join(folder, name)).mtimeMs,
      }));
      if(fs.existsSync(undo)) items.unshift({name:'undo',path:undo,bytes:fs.statSync(undo).size,mtime:fs.statSync(undo).mtimeMs});
      return items;
    }
    if (action === 'restore') {
      if (runs.size || measuringSpeed.active) throw Error('Wait until training has stopped.');
      measuringSpeed.active = true;
      try {
        unload();
        return await runMedia(['restore-checkpoint', payload.dir, payload.undo ? 'undo' : payload.file]);
      } finally { measuringSpeed.active = false; }
    }
    if (action === 'share') {
      const target = path.join(app.getPath('downloads'), `${payload.name || 'model'}-share`);
      copyTree(payload.dir, target);
      return target;
    }
    throw new Error(`إجراء غير معروف: ${action}`);
  });
};
