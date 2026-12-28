'use strict';

require('node:tls').setDefaultCACertificates?.(require('node:tls').getCACertificates('system').concat(require('node:tls').getCACertificates('default')));
const { app, BrowserWindow, ipcMain, dialog, safeStorage, shell, nativeImage } = require('electron');
const { spawn } = require('child_process');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { CATALOG: PROVIDER_CATALOG, listModels: providerListModels, chat: providerChat } = require('./electron/providers');

const BK = path.join(__dirname, 'backend').replace('app.asar', 'app.asar.unpacked');
const TRAINER = path.join(BK, 'trainer.py');
const WORKSPACE_DIRS = ['Projects', 'Downloads', 'Datasets', 'Exports'];

const dirSize = (dir) => {
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const target = path.join(dir, entry.name);
      total += entry.isDirectory() ? dirSize(target) : fs.statSync(target).size;
    }
  } catch {}
  return total;
};

const dataDirectory = app.getPath('userData');
const userFile = (name) => path.join(dataDirectory, name);
if (process.platform === 'win32') {
  const profile = userFile('DesktopSession');
  fs.mkdirSync(profile, { recursive: true });
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
}

function readJson(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(userFile(name), 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(name, value) {
  const target = userFile(name);
  const temp = `${target}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(value));
    fs.renameSync(temp, target);
  } catch {
    try { fs.unlinkSync(temp); } catch {}
    fs.writeFileSync(target, JSON.stringify(value));
  }
}

const readConfig = () => readJson('config.json', {});
const settingsOf = () => {
  const config = readConfig();
  return { ...(config.SV || {}), ...(config.settings || {}) };
};

const DEFAULT_ICON_PATHS = [
  path.join(__dirname, 'build', 'icon.png'),
  path.join(__dirname, 'build', 'icon.ico'),
  path.join(__dirname, 'dist', 'renderer', 'icon.png'),
  path.join(__dirname, 'public', 'icon.png'),
];
let cachedDefaultIcon = null;
function defaultAppIcon() {
  if (cachedDefaultIcon) return cachedDefaultIcon;
  for (const candidate of DEFAULT_ICON_PATHS) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const image = nativeImage.createFromPath(candidate);
      if (image && !image.isEmpty()) { cachedDefaultIcon = image; return image; }
    } catch {}
  }
  return null;
}
function iconFromDataUrl(value) {
  try {
    if (typeof value !== 'string' || !/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(value) || value.length > 8_000_000) return null;
    const image = nativeImage.createFromDataURL(value);
    return image && !image.isEmpty() ? image : null;
  } catch { return null; }
}
function currentAppIcon() {
  return iconFromDataUrl(settingsOf().logo) || defaultAppIcon() || undefined;
}
ipcMain.handle('app:set-icon', (_event, dataUrl) => {
  const image = dataUrl ? iconFromDataUrl(dataUrl) : defaultAppIcon();
  if (!mainWindow || mainWindow.isDestroyed() || !image) return false;
  if (process.platform === 'darwin') app.dock.setIcon(image);
  else mainWindow.setIcon(image);
  return true;
});

function workspace() {
  const configured = settingsOf().ws;
  const dir = configured || path.join(app.getPath('documents'), 'MADE IN AI');
  for (const name of WORKSPACE_DIRS) fs.mkdirSync(path.join(dir, name), { recursive: true });
  return dir;
}

const venvPython = path.join(__dirname, '.venv', process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'python.exe' : 'python');
const pythonCommand = () => settingsOf().py || (fs.existsSync(venvPython) ? venvPython : (process.platform === 'win32' ? 'python' : 'python3'));
const computeEnv = () => {
  const device = settingsOf().device || 'auto';
  const cuda = path.join(__dirname, '.venv', 'cuda');
  return { MIA_DEVICE: device, ...(device === 'cpu' ? { CUDA_VISIBLE_DEVICES: '' } : {}), ...(!settingsOf().py && fs.existsSync(path.join(cuda, 'torch', '__init__.py')) ? { PYTHONPATH: cuda } : {}) };
};
const spawnPython = (args, env = {}) => spawn(pythonCommand(), args, {
  cwd: BK,
  windowsHide: true,
  env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1', ...computeEnv(), ...env },
});
const readLines = (stream, cb) => {
  stream.setEncoding('utf8');
  let buffer = '';
  stream.on('data', (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      cb(buffer.slice(0, index).replace(/\r$/, ''));
      buffer = buffer.slice(index + 1);
    }
  });
};

const encryptionAvailable = async () => {
  if (typeof safeStorage.isAsyncEncryptionAvailable === 'function') return safeStorage.isAsyncEncryptionAvailable();
  return safeStorage.isEncryptionAvailable();
};
ipcMain.handle('secret:save', async (_event, name, value) => {
  if (!await encryptionAvailable()) throw new Error('encryption-unavailable');
  const key = String(name || '').trim();
  if (!key) throw new Error('اسم المزود مطلوب');
  const secrets = readJson('secrets.json', {});
  secrets[key] = safeStorage.encryptString(String(value)).toString('base64');
  writeJson('secrets.json', secrets);
  if (name === 'Hugging Face') resetInference();
  return true;
});
ipcMain.handle('secret:delete', (_event, name) => {
  const secrets = readJson('secrets.json', {});
  delete secrets[name];
  writeJson('secrets.json', secrets);
  if (name === 'Hugging Face') resetInference();
  return true;
});
ipcMain.handle('secret:list', () => Object.keys(readJson('secrets.json', {})));
ipcMain.handle('secret:status', async () => ({ encryption: await encryptionAvailable() }));
ipcMain.handle('config:load', () => readConfig());
ipcMain.handle('config:save', (_event, config) => {
  const previous = settingsOf();
  writeJson('config.json', config);
  const next = settingsOf();
  if (previous.device !== next.device || previous.py !== next.py) resetInference();
  return true;
});

const decryptSecret = (name) => {
  try {
    const value = readJson('secrets.json', {})[name];
    return value ? safeStorage.decryptString(Buffer.from(value, 'base64')) : null;
  } catch {
    return null;
  }
};

const pickFiles = async (event, extensions) => {
  const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Files', extensions }],
  });
  return result.canceled ? [] : result.filePaths;
};
ipcMain.handle('file:pick', (event, extensions) => pickFiles(event, extensions));

const runs = new Map();
const measuringSpeed = {active:false};
ipcMain.handle('train:start', async (event, { id, modelId, name, cfg, protectModel }) => {
  if (installing) throw Error('Update in progress');
  if (runs.size || measuringSpeed.active) throw Error('انتظر انتهاء التدريب الحالي قبل بدء جولة أخرى.');
  if (os.freemem()<Math.max(1.5*1024**3,os.totalmem()*.1)) throw Error('الذاكرة المتاحة قليلة. حرّر الذاكرة قبل التدريب.');
  const slug = String(name || 'project').replace(/[^\w\u0600-\u06FF-]+/g, '_').slice(0, 40) || 'project';
  const dir = path.join(workspace(), 'Projects', `${slug}-${id}`);
  const out = path.join(dir, 'model');
  if (runs.has(id)) throw Error('التدريب يعمل بالفعل');
  const linked = await library.resolveTraining(cfg.datasetIds || [], cfg.method, cfg.dpoEnabled);
  if (runs.has(id)) throw Error('التدريب يعمل بالفعل');
  if (runs.size || measuringSpeed.active) throw Error('Another training job is active');
  const data = [...(cfg.skipPrevious ? [] : cfg.data || []), ...linked.paths];
  const pairs = cfg.skipPrevious ? [] : cfg.pairs || [];
  for (const file of data) {
    if (!fs.existsSync(file)) throw Error('ملف التدريب محذوف أو تغيّر مساره: ' + file);
  }
  if (cfg.resume && !fs.existsSync(path.join(out, 'meta.json'))) {
    if (protectModel) throw Error('MCP: Saved model metadata missing. Resume cancelled.');
    cfg.resume = false;
  }
  if (cfg.growFrom && !cfg.resume && !fs.existsSync(path.join(cfg.growFrom,'model.pt'))) throw Error('ملف النموذج الأصلي غير موجود');
  if (protectModel && !cfg.resume && fs.existsSync(out) && fs.readdirSync(out).length) {
    throw Error('MCP: Cannot overwrite existing model files. Review checkpoints in MADE IN AI.');
  }
  if (!cfg.resume && !protectModel) fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(dir, 'data', `pairs-${Date.now()}.jsonl`), pairs.map((item) => JSON.stringify(item)).join('\n'));
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ name, id, modelId, created: Date.now(), cfg }, null, 2));
  const configFile = path.join(dir, 'train.json');
  fs.writeFileSync(configFile, JSON.stringify({ ...cfg, data, pairs, exclude: linked.exclude, out }));
  const stopPath = path.join(out,'.stop');
  fs.rmSync(stopPath,{force:true});
  const child = spawnPython([TRAINER, 'train', configFile], hfToken() ? { HF_TOKEN: hfToken() } : {});
  if(child.pid)try{os.setPriority(child.pid,os.constants.priority.PRIORITY_BELOW_NORMAL)}catch{}
  child.out = out;
  child.stopPath = stopPath;
  child.pausePath = path.join(out, '.paused');
  if (cfg.method === 'scratch') {
    child.ratePath = path.join(out, '.lr-request');
    fs.rmSync(child.ratePath, {force:true});
  }
  child.savePath = path.join(out, '.save');
  fs.rmSync(child.pausePath, { force: true });
  fs.rmSync(child.savePath, { force: true });
  runs.set(id, child);
  const send = (payload) => { if (!event.sender.isDestroyed()) event.sender.send('train:event', { id, ...payload }); };
  readLines(child.stdout, (line) => {
    try { send(JSON.parse(line)); } catch { send({ type: 'log', msg: line }); }
  });
  readLines(child.stderr, (line) => send({ type: 'log', msg: line }));
  child.on('error', (error) => send({ type: 'error', msg: 'تعذّر تشغيل Python: ' + error.message }));
  child.on('close', (code) => { runs.delete(id); send({ type: 'exit', code }); });
  return { out, dir };
});
function finishRun(child) {
  if (child.exitCode !== null || child.signalCode) return Promise.resolve();
  return new Promise(resolve => {
    child.once('close',resolve);
    fs.writeFileSync(child.stopPath,'1');
    fs.rmSync(child.pausePath,{force:true});
  });
}
ipcMain.handle('train:stop', async (_event, id) => {
  const child = runs.get(id);
  if (child) await finishRun(child);
  return true;
});

let inferenceServer = null;
let requestSeq = 0;
const pending = new Map();
const failPending = (error) => {
  pending.forEach((item) => item.reject(error));
  pending.clear();
  inferenceServer = null;
};
function resetInference() {
  if (inferenceServer && !pending.size) {
    const old = inferenceServer;
    inferenceServer = null;
    old.kill();
  }
}
function ensureInferenceServer() {
  if (inferenceServer) return inferenceServer;
  inferenceServer = spawnPython([TRAINER, 'serve'], hfToken() ? { HF_TOKEN: hfToken() } : {});
  readLines(inferenceServer.stdout, (line) => {
    try {
      const payload = JSON.parse(line);
      const item = pending.get(payload.id);
      if (item) {
        pending.delete(payload.id);
        if (payload.type === 'error') item.reject(new Error(payload.msg));
        else item.resolve(payload);
      }
    } catch {}
  });
  inferenceServer.stderr.on('data', () => {});
  const running = inferenceServer;
  const failed = error => { if (inferenceServer === running) failPending(error); };
  running.on('error', failed);
  running.stdin.on('error', failed);
  running.on('close', () => failed(new Error('انتهت عملية النموذج المحلي')));
  return inferenceServer;
}
const inferenceCall = (payload) => new Promise((resolve, reject) => {
  const id = ++requestSeq;
  pending.set(id, { resolve, reject });
  try {
    ensureInferenceServer().stdin.write(JSON.stringify({ ...payload, id }) + '\n');
  } catch (error) {
    pending.delete(id);
    reject(error);
  }
});
ipcMain.handle('chat:load', (_event, dir, raw = false) => inferenceCall({ cmd: 'load', dir, raw }).then(() => true));
async function unload() {
  const child = inferenceServer;
  if (!child) return true;
  failPending(Error('تم فك تحميل النموذج'));
  await new Promise(resolve => { child.once('close',resolve); child.kill(); });
  return true;
}
ipcMain.handle('chat:unload', unload);
ipcMain.handle('chat:gen', (_event, query) => inferenceCall({ ...query, cmd: 'gen' }).then((payload) => payload.text));

ipcMain.handle('env:check', () => new Promise((resolve) => {
  const child = spawnPython([TRAINER, 'check']);
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.on('error', (error) => resolve({ ok: false, msg: 'Python غير موجود: ' + error.message }));
  child.on('close', () => {
    try { resolve(JSON.parse(output.trim().split('\n').pop())); }
    catch { resolve({ ok: false, msg: 'تعذّر فحص بيئة التدريب' }); }
  });
}));
let envBusy = false;
ipcMain.handle('env:installOptional', (_event, names) => new Promise((resolve) => {
  if (envBusy || installing) return resolve(false);
  const allowed = new Set(['onnx', 'onnxscript']);
  const packages = (Array.isArray(names) ? names : []).map((name) => String(name)).filter((name) => allowed.has(name));
  if (!packages.length) return resolve(false);
  envBusy = true;
  const child = spawnPython(['-m', 'pip', 'install', ...packages]);
  child.on('error', () => { envBusy = false; resolve(false); });
  child.on('close', (code) => { envBusy = false; resolve(code === 0); });
}));
ipcMain.handle('env:install', (event) => new Promise((resolve) => {
  if (envBusy || installing) return resolve(false);
  envBusy = true;
  const child = spawnPython(['-m', 'pip', 'install', '-r', path.join(BK, 'requirements.txt')]);
  const send = (message) => { if (!event.sender.isDestroyed()) event.sender.send('env:log', message); };
  readLines(child.stdout, send);
  readLines(child.stderr, send);
  child.on('error', (error) => { send(error.message); resolve(false); });
  child.on('close', (code) => { envBusy = false; resolve(code === 0); });
}));
const isAllowedModelDir = (dir) => {
  if (!dir || typeof dir !== 'string') return false;
  const resolved = path.resolve(dir);
  return [userFile('models'), workspace()].some((base) => resolved.startsWith(path.resolve(base) + path.sep));
};
ipcMain.handle('model:export', async (event, dir, modelId) => {
  if (!isAllowedModelDir(dir)) throw new Error('مسار النموذج خارج مساحة العمل');
  const resolvedDir = path.resolve(dir);
  const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
    defaultPath: path.join(workspace(), 'Exports'),
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled) return null;
  const base = path.join(result.filePaths[0], path.basename(resolvedDir));
  let destination = base;
  for (let n = 2; fs.existsSync(destination); n++) destination = base + '-' + n;
  fs.cpSync(resolvedDir, destination, { recursive: true, force: false, errorOnExist: true });
  fs.writeFileSync(path.join(destination, 'made-in-ai.json'), JSON.stringify({ modelId }, null, 2));
  return destination;
});
ipcMain.handle('dir:remove', (_event, dir) => {
  if (isAllowedModelDir(dir)) {
    fs.rmSync(path.resolve(dir), { recursive: true, force: true });
  }
  return true;
});

const hfToken = () => {
  try {
    const value = readJson('secrets.json', {})['Hugging Face'];
    return value ? safeStorage.decryptString(Buffer.from(value, 'base64')) : null;
  } catch { return null; }
};
ipcMain.handle('hf:search', async (_event, query, mode) => {
  const url = new URL('https://huggingface.co/api/models');
  url.searchParams.set('filter', mode === 'vision' ? 'image-text-to-text' : mode === 'gguf' ? 'gguf' : 'text-generation');
  if (mode === 'gguf') url.searchParams.append('expand[]', 'siblings');
  url.searchParams.set('sort', 'downloads');
  url.searchParams.set('direction', '-1');
  url.searchParams.set('limit', mode === 'gguf' ? '40' : '100');
  if (query) url.searchParams.set('search', query);
  ['safetensors', 'downloads', 'likes', 'gated'].forEach((name) => url.searchParams.append('expand[]', name));
  const token = hfToken();
  let response = await fetch(url, { headers: token ? { Authorization: 'Bearer ' + token } : {}, signal: AbortSignal.timeout(25000) });
  if (response.status === 401 && token) response = await fetch(url, { signal: AbortSignal.timeout(25000) });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const data = await response.json();
  return data.map((model) => ({
    id: model.id,
    downloads: model.downloads || 0,
    likes: model.likes || 0,
    gated: !!model.gated,
    files: (model.siblings || []).map(item => item.rfilename).filter(name => /^[\w.-]+\.gguf$/i.test(name) && !/mmproj|-\d{5}-of-/i.test(name)),
    bytes: Number(model.safetensors?.totalFileSize) || 0,
    params: (model.safetensors && model.safetensors.total) || 0,
  }));
});
let downloadProcess = null;
ipcMain.handle('hf:download', (event, { repo, expected, filename }) => new Promise((resolve) => {
  if (installing) return resolve({ error: 'Update in progress' });
  if (downloadProcess) return resolve({ error: 'يوجد تنزيل آخر قيد التنفيذ' });
  if (!/^[\w-][\w.-]*(\/[\w-][\w.-]*)?$/.test(repo)) return resolve({ error: 'Invalid model ID' });
  if (filename && !/^[\w.-]+\.gguf$/i.test(filename)) return resolve({ error: 'Invalid GGUF file' });
  const destination = path.join(workspace(), 'Downloads', repo.replace('/', '--'));
  const selectedFile = filename ? path.join(destination, filename) : destination;
  fs.mkdirSync(destination, { recursive: true });
  const token = hfToken();
  let errorMessage = '';
  let finished = false;
  const send = (payload) => { if (!event.sender.isDestroyed()) event.sender.send('hf:progress', { repo, ...payload }); };
  const interval = setInterval(() => send({ bytes: dirSize(destination), expected }), 1000);
  const finish = (ok) => {
    if (finished) return;
    finished = true;
    clearInterval(interval);
    downloadProcess = null;
    const message = errorMessage || 'فشل التنزيل';
    send(ok ? { done: true, path: destination } : { error: message });
    resolve(ok ? { path: selectedFile } : { error: message });
  };
  downloadProcess = spawnPython([TRAINER, 'download', repo, destination, filename || ''], token ? { HF_TOKEN: token } : {});
  readLines(downloadProcess.stdout, (line) => {
    try {
      const payload = JSON.parse(line);
      if (payload.type === 'error') errorMessage = payload.msg;
    } catch {}
  });
  downloadProcess.stderr.on('data', () => {});
  downloadProcess.on('error', (error) => { errorMessage = 'Python غير موجود: ' + error.message; finish(false); });
  downloadProcess.on('close', (code) => finish(code === 0 && !errorMessage));
}));
ipcMain.handle('hf:cancel', () => { if (downloadProcess) downloadProcess.kill(); return true; });

function providerBase(id, fallback) {
  const meta = PROVIDER_CATALOG[id];
  const config = readConfig();
  const stored = config.providers && config.providers[id];
  if (meta) {
    const local = meta.kind === 'ollama' || /^http:\/\/localhost/i.test(meta.baseUrl || '');
    if (!local) return meta.baseUrl;
    return (stored && stored.baseUrl) || fallback || meta.baseUrl;
  }
  return (stored && stored.baseUrl) || fallback || '';
}

ipcMain.handle('llm:list-models', async (_event, { provider, baseUrl }) => {
  const id = String(provider || '').trim();
  if (!id) throw new Error('اختر المزود أولاً');
  const meta = PROVIDER_CATALOG[id];
  const config = readConfig();
  const custom = config.providers && config.providers[id];
  if (!meta && !custom) throw new Error('مزود غير معروف');
  const key = meta && meta.local ? null : decryptSecret(id);
  return providerListModels({ id, baseUrl: providerBase(id, baseUrl), key });
});

ipcMain.handle('llm:chat', async (_event, payload) => {
  const id = String((payload && payload.provider) || '').trim();
  if (!id) throw new Error('اختر المزود أولاً');
  const meta = PROVIDER_CATALOG[id];
  const config = readConfig();
  const custom = config.providers && config.providers[id];
  if (!meta && !custom) throw new Error('مزود غير معروف');
  const key = meta && meta.local ? null : decryptSecret(id);
  return providerChat({
    id,
    baseUrl: providerBase(id, payload && payload.url),
    key,
    model: payload && payload.model,
    system: payload && payload.system,
    messages: payload && payload.messages,
    max: payload && payload.max,
    temperature: payload && payload.temperature,
  });
});

const insideWorkspace = (candidate) => candidate && path.resolve(candidate).startsWith(workspace() + path.sep);
ipcMain.handle('file:import', (_event, paths) => Promise.all(paths.map(async (source) => {
  const directory = path.join(workspace(), 'Datasets');
  let target = path.join(directory, path.basename(source));
  if (path.resolve(source) === path.resolve(target)) return target;
  if (fs.existsSync(target)) target = path.join(directory, `${Date.now()}-${path.basename(source)}`);
  await fs.promises.copyFile(source, target);
  return target;
})));
ipcMain.handle('lib:list', () => {
  const root = workspace();
  const section = (name) => {
    const dir = path.join(root, name);
    return {
      name,
      path: dir,
      items: fs.readdirSync(dir, { withFileTypes: true }).map((entry) => {
        const target = path.join(dir, entry.name);
        try {
          const stat = fs.statSync(target);
          let label = entry.name;
          if (name === 'Datasets' && /^ds-[a-f0-9]{12}$/.test(entry.name)) {
            try { label = JSON.parse(fs.readFileSync(path.join(target, 'meta.json'), 'utf8')).name; } catch {}
          }
          return { name: label, path: target, size: entry.isDirectory() ? dirSize(target) : stat.size, mtime: stat.mtimeMs };
        } catch { return null; }
      }).filter(Boolean).sort((a, b) => b.mtime - a.mtime),
    };
  };
  return { root, sections: WORKSPACE_DIRS.map(section) };
});
ipcMain.handle('lib:open', (_event, target) => {
  if (target === workspace() || insideWorkspace(target)) shell.openPath(target);
  return true;
});
ipcMain.handle('lib:remove', (_event, target) => {
  if (insideWorkspace(target)) fs.rmSync(target, { recursive: true, force: true });
  return true;
});
ipcMain.handle('dir:pick', async (event) => {
  const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), { properties: ['openDirectory', 'createDirectory'] });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('hw:info', () => new Promise((resolve) => {
  let disk = null;
  try {
    const stat = fs.statfsSync(workspace());
    disk = { free: stat.bavail * stat.bsize, total: stat.blocks * stat.bsize };
  } catch {}
  const base = {
    ram: os.totalmem(), free: os.freemem(), cpu: (os.cpus()[0] || {}).model || '', cores: os.cpus().length,
    platform: process.platform, release: os.release(), ws: workspace(), disk, py: pythonCommand(),
    gpu: null, torch: null, torchv: '', device: 'cpu',
  };
  const child = spawnPython([TRAINER, 'check']);
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.on('error', () => resolve(base));
  child.on('close', () => {
    try {
      const report = JSON.parse(output.trim().split('\n').pop());
      resolve({
        ...base, torch: report.ok, torchv: report.torch || '', device: report.device || 'cpu',
        gpu: report.gpu ? { name: report.gpu, vram: report.vram } : null, hf: !!report.hf,
      });
    } catch { resolve(base); }
  });
}));

const library = require('./electron/datasets')({
  ipcMain, dialog, BrowserWindow, spawnPython, script: path.join(BK, 'datalib.py'), workspace, hfToken,
});
require('./electron/studio')({ ipcMain, runs, measuringSpeed, spawnPython, TRAINER, workspace, settingsOf, hfToken, app, unload, finishRun });
let localApiProcess = null;
function stopLocalApi() {
  const child = localApiProcess;
  localApiProcess = null;
  child?.kill();
}
app.on('before-quit', stopLocalApi);
ipcMain.handle('localApi', async (event, action, payload = {}) => {
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) throw Error('Invalid window');
  const status = () => ({running: !!localApiProcess?.ready, port: localApiProcess?.port || null});
  if (action === 'status') return status();
  if (action === 'stop') { stopLocalApi(); return status(); }
  if (action === 'copyToken') {
    if (!localApiProcess?.ready) throw Error('API offline');
    require('electron').clipboard.writeText(localApiProcess.secret);
    return status();
  }
  if (action !== 'start') throw Error('Unsupported action');
  if (localApiProcess) return localApiProcess.started;
  const port = Number(payload.port ?? 8765);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid port');
  const secret = require('node:crypto').randomBytes(32).toString('hex');
  const child = spawnPython([TRAINER, 'local-api', String(port)], {
    MIA_API_TOKEN: secret,
    MIA_ALLOWED_ROOTS: [workspace(), userFile('models')].join(path.delimiter),
  });
  localApiProcess = child;
  child.port = port;
  child.secret = secret;
  child.stderr.resume();
  child.started = new Promise((resolve, reject) => {
    const fail = () => {
      clearTimeout(timer);
      if (localApiProcess === child) localApiProcess = null;
      reject(Error('API unavailable. Check Python and the selected port.'));
    };
    const timer = setTimeout(() => { child.kill(); fail(); }, 60000);
    child.once('error', fail);
    child.once('close', fail);
    readLines(child.stdout, line => {
      if (line !== 'MIA_API_READY' || localApiProcess !== child) return;
      clearTimeout(timer);
      child.ready = true;
      resolve(status());
    });
  });
  return child.started;
});
const updates = require('./electron/updates');
const canUpdate = !app.isPackaged && process.platform === 'win32';
let offer = null;
let installing = false;
const busy = () => runs.size > 0 || library.busy() || !!downloadProcess || pending.size > 0 || envBusy;
ipcMain.handle('updates:startup', () => canUpdate ? updates.startup(__dirname) : null);
ipcMain.handle('updates:check', async () => {
  if (!canUpdate) return { status: 'unsupported' };
  if (installing) return { status: 'installing' };
  try {
    offer = await updates.check(__dirname);
    return { status: offer.available ? 'available' : 'current', version: offer.version, sha: offer.sha };
  } catch {
    offer = null;
    return { status: 'offline' };
  }
});
ipcMain.handle('updates:install', async (event, sha) => {
  if (!canUpdate || !offer?.available || sha !== offer.sha) return { status: 'changed' };
  if (installing || busy()) return { status: 'busy' };
  installing = true;
  const progress = (stage, percent) => { if (!event.sender.isDestroyed()) event.sender.send('updates:progress', { stage, percent }); };
  try {
    const job = await updates.prepare(__dirname, offer, progress);
    if (busy()) throw Error('busy');
    progress('restart', 95);
    await unload();
    const worker = spawn('node.exe', [path.join(job, 'apply.cjs'), String(process.pid)], {
      cwd: job, detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true,
    });
    await new Promise((resolve, reject) => {
      worker.once('error', reject);
      worker.once('exit', () => reject(Error('worker')));
      worker.once('message', message => {
        if (message === 'ready') resolve();
        else reject(Error('worker'));
      });
    });
    worker.unref();
    progress('restart', 100);
    setTimeout(() => {
      app.quit();
      setTimeout(() => app.exit(0), 5000).unref();
    }, 600);
    return { status: 'installing' };
  } catch (error) {
    installing = false;
    const known = ['modified', 'changed', 'busy'].includes(error.message);
    return { status: known ? error.message : 'failed', error: known ? undefined : String(error.stderr || error.message).slice(-600) };
  }
});

let mainWindow = null;
const stopMcp = require('./electron/mcp')({ ipcMain, windowOf: () => mainWindow });
app.on('before-quit', stopMcp);
function createWindow() {
  mainWindow = new BrowserWindow({
    show: false, width: 1400, height: 900, minWidth: 420, minHeight: 560,
    backgroundColor: '#06070a', autoHideMenuBar: true, title: 'MADE IN AI',
    icon: currentAppIcon(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  const win = mainWindow;
  win.once('closed', stopMcp);
  win.webContents.on('did-start-navigation', (_e, _url, sameDocument, mainFrame) => {
    if (mainFrame && !sameDocument) stopMcp();
  });
  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) win.show();
  });
  win.webContents.on('did-fail-load', (_, code, message, url, top) => {
    if (!top || code === -3 || win.isDestroyed()) return;
    dialog.showErrorBox('MADE IN AI', 'Could not load the interface (' + code + '). Please repair the installation.');
    win.destroy();
  });
  win.webContents.on('render-process-gone', (_, details) => {
    if (win.isDestroyed() || details.reason === 'clean-exit') return;
    dialog.showErrorBox('MADE IN AI', 'The interface stopped (' + details.reason + '). Reopen the application.');
    win.destroy();
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const current = mainWindow.webContents.getURL();
    if (url !== current && !url.startsWith(current.split('#')[0])) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });
  if (!app.isPackaged && process.env.VITE_DEV_SERVER_URL === 'http://127.0.0.1:5173') {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
    if (process.env.MIA_DEVTOOLS) mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    mainWindow.loadFile(path.join(__dirname, 'dist', 'renderer', 'index.html'));
  }
  mainWindow.on('closed', () => { mainWindow = null; });
}

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!app.isReady()) return;
    if (!mainWindow || mainWindow.isDestroyed()) return createWindow();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
  app.whenReady().then(() => {
    if (process.platform === 'win32') app.setAppUserModelId('ai.madein.app');
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
}

app.on('window-all-closed', () => {
  runs.forEach((child) => child.kill());
  if (downloadProcess) downloadProcess.kill();
  if (inferenceServer) inferenceServer.kill();
  library.killAll();
  if (process.platform !== 'darwin') app.quit();
});
