'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

module.exports = ({ ipcMain, dialog, BrowserWindow, spawnPython, script, workspace, hfToken, training = () => false }) => {
  const jobs = new Map();
  const root = () => path.join(workspace(), 'Datasets');
  const cache = () => path.join(workspace(), 'Downloads', 'hf-datasets');
  const checkId = id => { if (!/^ds-[a-f0-9]{12}$/.test(id || '')) throw Error('معرّف مجموعة البيانات غير صالح'); return id; };
  const dataPath = id => path.join(root(), checkId(id), 'data.jsonl');
  const readMeta = async id => {
    const meta = JSON.parse(await fs.promises.readFile(path.join(root(), id, 'meta.json'), 'utf8'));
    return { ...meta, id, path: dataPath(id) };
  };
  async function list() {
    const names = await fs.promises.readdir(root()).catch(() => []);
    const items = await Promise.all(names.filter(n => /^ds-[a-f0-9]{12}$/.test(n)).map(n => readMeta(n).catch(() => null)));
    return items.filter(Boolean).sort((a, b) => b.created - a.created);
  }
  const clean = job => fs.promises.rm(path.join(root(), '.tmp-' + job), { recursive: true, force: true, maxRetries: 5 }).catch(() => {});

  const commands = new Set(['inspect', 'preview', 'import', 'page', 'sample', 'edit', 'dedupe', 'merge', 'create', 'export', 'classify', 'category', 'hf-info', 'hf-preview', 'hf-import', 'leakage', 'versions', 'snapshot', 'restore-version']);
  const mutating = new Set(['edit', 'dedupe', 'classify', 'category', 'snapshot', 'restore-version']);
  function run(sender, { command, args = {}, job }) {
    if (!commands.has(command)) throw Error('Unknown action');
    if (!/^[\w-]{6,60}$/.test(job || '') || jobs.has(job)) throw Error('Invalid job');
    if (mutating.has(command) && training()) throw Error('لا يمكن تعديل البيانات أثناء التدريب');
    if (mutating.has(command) && [...jobs.values()].some(j => j.id === args.id)) throw Error('توجد عملية أخرى على هذه المجموعة');
    fs.mkdirSync(root(), { recursive: true });
    fs.mkdirSync(cache(), { recursive: true });
    const argsFile = path.join(os.tmpdir(), `mia-job-${crypto.randomUUID()}.json`);
    if(/[?؟]{3,}|\uFFFD/.test(args.name||'')) throw Error('اسم البيانات غير مقروء. أعد إرساله بترميز UTF-8');
    fs.writeFileSync(argsFile, JSON.stringify({ ...args, root: root(), cache: cache(), job }), {mode:0o600,flag:'wx'});
    const token = command.startsWith('hf-') ? hfToken() : null;
    const child = spawnPython([script, command, argsFile], token ? { HF_TOKEN: token } : {});
    const entry = { child, id: args.id, cancelled: false, editing:mutating.has(command) };
    jobs.set(job, entry);
    return new Promise((resolve, reject) => {
      let buffer = '', stderr = '', result, failure;
      child.stdout.setEncoding('utf8').on('data', chunk => {
        buffer += chunk;
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) {
          let message;
          try { message = JSON.parse(line); } catch { continue; }
          if (message.type === 'result') result = message.result;
          else if (message.type === 'error') failure = message.msg;
          else if (!sender.isDestroyed()) sender.send('datasets:event', { job, ...message });
        }
      });
      child.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-800); });
      child.on('error', error => { failure = 'تعذّر تشغيل Python: ' + error.message; });
      child.on('close', async () => {
        jobs.delete(job);
        await fs.promises.rm(argsFile, { force: true }).catch(() => {});
        if (result === undefined) await clean(job);
        if (entry.cancelled) resolve({ cancelled: true });
        else if (result !== undefined) resolve(result);
        else reject(Error(failure || stderr.trim().split('\n').pop() || 'Operation failed'));
      });
    });
  }
  const handlers = {
    list,
    async cancel(_event, { job, discard, repo }) {
      const entry = jobs.get(job);
      if (entry) {
        entry.cancelled = true;
        await new Promise(resolve => { entry.child.once('close', resolve); entry.child.kill(); });
      }
      if (discard && repo && /^[\w.-]+(\/[\w.-]+)?$/.test(repo) && !repo.includes('..')) {
        const folder = path.join(cache(), repo.replace('/', '--'));
        const names = await fs.promises.readdir(folder, { recursive: true }).catch(() => []);
        await Promise.all(names.filter(n => n.endsWith('.part')).map(n => fs.promises.rm(path.join(folder, n), { force: true })));
      }
      return true;
    },
    run: (event, payload) => run(event.sender, payload),
    async remove(_event, { id }) {
      if (training()) throw Error('لا يمكن حذف البيانات أثناء التدريب');
      if ([...jobs.values()].some(j => j.id === id)) throw Error('توجد عملية أخرى على هذه المجموعة');
      await fs.promises.rm(path.join(root(), checkId(id)), { recursive: true, force: true });
      return true;
    },
    async rename(_event, { id, name }) {
      const file = path.join(root(), checkId(id), 'meta.json');
      const meta = JSON.parse(await fs.promises.readFile(file, 'utf8'));
      meta.name = String(name).trim().slice(0, 120) || meta.name;
      await fs.promises.writeFile(file + '.tmp', JSON.stringify(meta));
      await fs.promises.rename(file + '.tmp', file);
      return true;
    },
    async templates(_event, { save } = {}) {
      const file = path.join(root(), 'templates.json');
      if (save) {
        fs.mkdirSync(root(), { recursive: true });
        await fs.promises.writeFile(file, JSON.stringify(save));
        return save;
      }
      try { return JSON.parse(await fs.promises.readFile(file, 'utf8')); } catch { return []; }
    },
    async saveAs(event, { name, content }) {
      const result = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), { defaultPath: name });
      if (result.canceled) return null;
      if (content !== undefined) await fs.promises.writeFile(result.filePath, content, 'utf8');
      return result.filePath;
    },
  };
  ipcMain.handle('datasets', (event, action, payload) => {
    if (!Object.hasOwn(handlers, action)) throw Error('Unknown action');
    return handlers[action](event, payload || {});
  });
  try {
    for (const name of fs.readdirSync(root())) if (name.startsWith('.tmp-')) void clean(name.slice(5));
  } catch {}
  return {
    busy: () => jobs.size > 0,
    editing: () => [...jobs.values()].some(j=>j.editing),
    killAll: () => jobs.forEach(j => j.child.kill()),
    newJob: () => crypto.randomUUID(),
    async resolveTraining(ids, method, dpoEnabled) {
      const chosen = [];
      for (const id of new Set(ids.map(checkId))) {
        const meta = await readMeta(id).catch(() => { throw Error('مجموعة بيانات مرتبطة بالمشروع غير موجودة في المكتبة: ' + id); });
        if (meta.kind !== 'train') throw Error('لا يمكن التدريب على بنوك الأسئلة مباشرة: ' + meta.name);
        const category = meta.category || 'unknown';
        const allowed = category === 'preference'
          ? method === 'dpo' || method === 'rl' || (dpoEnabled && ['lora', 'qlora', 'full'].includes(method))
          : category !== 'unknown' && ['scratch', 'lora', 'qlora', 'full', 'distill', 'rl'].includes(method);
        if (!allowed) throw Error(`تصنيف البيانات لا يتوافق مع طريقة التدريب: ${meta.name} (${category} / ${method})`);
        chosen.push(meta.path);
      }
      const exclude = (await list()).filter(m => m.kind === 'test').map(m => m.path);
      return { paths: chosen, exclude };
    },
  };
};
