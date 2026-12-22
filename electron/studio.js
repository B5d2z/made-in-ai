'use strict';
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { execFile } = require('node:child_process');
const run = require('node:util').promisify(execFile);
const local = 'http://127.0.0.1:11434/api/';
async function ollama(endpoint, body) {
  const r = await fetch(local + endpoint, {
    ...(body ? { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}),
    signal: AbortSignal.timeout(180000), redirect: 'error',
  });
  const data = await r.json();
  if (!r.ok || data.error) throw Error(data.error || 'Ollama unavailable');
  return data;
}
async function hardware() {
  const ram = os.totalmem(), used = ram - os.freemem();
  const gpus = [];
  try {
    const result = await run('nvidia-smi.exe', ['--query-gpu=index,name,utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 4500 });
    for (const line of result.stdout.trim().split(/\r?\n/)) {
      const [index,name,load,taken,total] = line.split(/,\s*/);
      if (name) gpus.push({ index, name, load: Number(load) || 0, used: Number(taken), total: Number(total) });
    }
  } catch {}
  return { ram, used, gpus };
}
module.exports = ({ ipcMain, runs, spawnPython, TRAINER, workspace, settingsOf, app, unload, finishRun, libraryJobs, libraryTask, stage }) => {
  const models = new Set();
  const tasks = new Set();
  const python = args => new Promise((resolve, reject) => {
    const child = spawnPython([TRAINER, ...args]);
    tasks.add(child);
    child.once('close', () => tasks.delete(child));
    let result = '', err = '';
    child.stdout.setEncoding('utf8').on('data', v => { result += v; });
    child.stderr.setEncoding('utf8').on('data', v => { err = (err + v).slice(-500); });
    child.on('error', reject);
    child.on('close', () => {
      try { resolve(JSON.parse(result.trim().split('\n').pop()).result); }
      catch { reject(Error(err.trim().split('\n').pop() || 'Operation failed')); }
    });
  });
  const handlers = {
    hardware, stage,
    library: libraryTask,
    async exportData({bank,dest}) {
      if(path.dirname(bank)!==path.join(workspace(),'Datasets') || !bank.endsWith('.jsonl')) throw Error('Invalid dataset');
      await fs.promises.copyFile(bank,path.join(dest,'questions-'+Date.now()+'.jsonl'),fs.constants.COPYFILE_EXCL);
      return true;
    },
    job({job,cancel}) {
      const item=libraryJobs.get(job);
      if(cancel && item)item.child.kill();
      return item?.progress || '';
    },
    benchmark({dir,text}) {
      if (typeof text !== 'string' || text.length < 2 || text.length > 2000) throw Error('Invalid sample');
      return python(['benchmark',dir,text]);
    },
    async release() {
      const jobs = [...runs.values()].map(finishRun);
      for (const child of tasks) jobs.push(new Promise(resolve => {child.once('close',resolve);child.kill();}));
      await Promise.all([unload(), ...jobs]);
      for (const model of models) await handlers.ollama({model,unload:true});
      return true;
    },
    cancelTraining({id}) {
      const child=runs.get(id);
      if(!child || !child.cancelPath) throw Error('Training is not running');
      fs.writeFileSync(child.cancelPath,'1');
      fs.rmSync(child.pausePath,{force:true});
      return true;
    },
    pause({ id, paused }) {
      const child = runs.get(id);
      if (!child) throw Error('Training is not running');
      if (paused) fs.writeFileSync(child.pausePath, '1');
      else fs.rmSync(child.pausePath, { force: true });
      return !!paused;
    },
    async clean({ source }) {
      if (!/\.jsonl$/i.test(source)) throw Error('Select a JSONL dataset');
      const dest = path.join(workspace(), 'Datasets', 'clean-' + Date.now() + '.jsonl');
      const count = await python(['clean', source, dest]);
      if (!count) throw Error('No usable examples');
      return dest;
    },
    predict({ dir, input }) { return python(['classify', dir, input]); },
    async models() { return (await ollama('tags')).models.map(m => m.name); },
    async importModel({ source }) {
      const target = path.resolve(source);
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
      } finally { fs.unlinkSync(spec); fs.rmdirSync(folder); }
    },
    async ollama({ model, text, history, image, ctx, max, temperature, unload }) {
      if (unload) {
        await ollama('generate', {model, keep_alive:0});
        models.delete(model);
        return true;
      }
      models.add(model);
      const message = { role: 'user', content: text };
      if (image) {
        if (!/\.(png|jpe?g|webp)$/i.test(image) || fs.statSync(image).size > 15000000) throw Error('Image must be under 15 MB');
        message.images = [(await fs.promises.readFile(image)).toString('base64')];
      }
      const device = settingsOf().device || 'auto';
      const options = { num_ctx: ctx, num_predict: max, temperature };
      if (device === 'cpu') options.num_gpu = 0;
      if (device.includes(':')) options.main_gpu = Number(device.split(':')[1]);
      return (await ollama('chat', { model, stream: false, options, messages: [...history, message] })).message.content;
    },
  };
  ipcMain.handle('studio:run', (_event, action, arg) => {
    if (!Object.hasOwn(handlers, action)) throw Error('Unknown action');
    return handlers[action](arg);
  });
};
