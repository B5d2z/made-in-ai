'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { setTimeout: wait } = require('node:timers/promises');
const execute = promisify(execFile);
const repo = 'B5d2z/made-in-ai';
const github = 'https://api.github.com/repos/' + repo;
const origin = 'https://github.com/' + repo + '.git';
const shaPattern = /^[a-f0-9]{40}$/;
const versionPattern = /^\d+\.\d+\.\d+$/;
const file = (root, name) => path.join(root, name);
const stateFile = root => file(root, '.backup/update-state.json');
const read = name => JSON.parse(fs.readFileSync(name, 'utf8'));
const pkg = root => read(file(root, 'package.json'));
function state(root) {
  try { return read(stateFile(root)); } catch { return {}; }
}
function save(root, data) {
  const target = stateFile(root);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target + '.tmp', JSON.stringify(data));
  fs.renameSync(target + '.tmp', target);
}
function compare(a, b) {
  if (!versionPattern.test(a) || !versionPattern.test(b)) throw Error('version');
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}
async function request(url, accept = 'application/vnd.github+json', timeout = 25000) {
  const res = await fetch(url, {
    headers: { Accept: accept, 'User-Agent': 'Made-In-AI-Updater' },
    signal: AbortSignal.timeout(timeout), redirect: 'error',
  });
  if (!res.ok) throw Error('network');
  return res;
}
const git = async (cwd, ...args) => (await execute('git', args, {
  cwd, windowsHide: true, timeout: 120000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
})).stdout.trim();
const clone = root => fs.existsSync(file(root, '.git'));
async function cleanMain(root) {
  if (await git(root, 'branch', '--show-current') !== 'main' || await git(root, 'status', '--porcelain')) throw Error('modified');
  return git(root, 'rev-parse', 'HEAD');
}
function managed(name) {
  return /^(?:(?:src|electron|backend|build|public|tools|docs|native)\/|(?:analyze\.js|main\.js|preload\.js|vite\.config\.ts|vite\.config\.mts|vitest\.config\.ts|vitest\.config\.mts|tsconfig\.json|package(?:-lock)?\.json|README\.md|README\.ar\.md|CHANGELOG\.md|LICENSE|EULA\.md|START\.bat|UPDATE\.bat|index\.html)$|\.gitignore$|\.gitattributes$)/.test(name)
    && !name.includes('\\') && !name.includes(':') && !name.split('/').some(part => !part || part === '..' || part === '.' || part === '.git');
}
async function tree(sha) {
  const data = await (await request(github + '/git/trees/' + sha + '?recursive=1')).json();
  if (data.truncated) throw Error('incomplete');
  const files = data.tree.filter(item => item.type === 'blob' && managed(item.path));
  if (files.some(item => !['100644', '100755'].includes(item.mode))) throw Error('incomplete');
  return files;
}
function matches(root, entry) {
  try {
    const buf = fs.readFileSync(file(root, entry.path));
    const hash = data => createHash('sha1').update('blob ' + data.length + '\0').update(data).digest('hex');
    return hash(buf) === entry.sha || (!buf.includes(0) && hash(Buffer.from(buf.toString().replace(/\r\n/g, '\n'))) === entry.sha);
  } catch { return false; }
}
async function check(root) {
  const current = pkg(root).version;
  const sha = (await (await request(github + '/commits/main', 'application/vnd.github.sha')).text()).trim();
  if (!shaPattern.test(sha)) throw Error('invalid');
  const local = clone(root) ? await git(root, 'rev-parse', 'HEAD') : state(root).sha;
  const latest = { available: false, version: current, sha };
  if (sha === local) return latest;
  const info = await (await request('https://raw.githubusercontent.com/' + repo + '/' + sha + '/package.json', 'application/json')).json();
  if (info.name !== 'made-in-ai' || compare(info.version, current) < 0) return latest;
  if (info.version === current && !clone(root) && !local) {
    const files = await tree(sha);
    if (files.length && files.every(item => matches(root, item))) {
      save(root, { ...state(root), sha, files: files.map(item => item.path) });
      return latest;
    }
  }
  return { available: true, version: info.version, sha };
}
function notes(previous, current, releases) {
  if (!previous || !versionPattern.test(previous) || compare(current, previous) <= 0) return [];
  return releases.filter(r => compare(r.version, previous) > 0 && compare(r.version, current) <= 0)
    .sort((a, b) => compare(b.version, a.version))
    .flatMap(r => r.features || []).filter(f => f.ar && f.en).slice(0, 8);
}
function startup(root) {
  const before = state(root);
  const current = pkg(root).version;
  const upgraded = !!before.version && compare(current, before.version) > 0;
  const show = !before.failed && (before.pending || upgraded);
  const features = show ? notes(before.version, current, read(file(root, 'electron/releases.json'))) : [];
  if (upgraded && !before.pending) delete before.sha;
  if (before.version !== current || before.pending || before.failed) {
    save(root, { ...before, version: current, pending: false, failed: false });
  }
  return { show: !!show, failed: !!before.failed, features };
}
const run = (cwd, program, args) => execute(program, args, {
  cwd, windowsHide: true, timeout: 600000, maxBuffer: 8 * 1024 * 1024,
});
async function prepare(root, target, progress = () => {}) {
  if (!target?.available || !shaPattern.test(target.sha) || compare(target.version, pkg(root).version) < 0) throw Error('invalid');
  const sha = target.sha;
  const head = clone(root) ? await cleanMain(root) : null;
  const backup = file(root, '.backup');
  fs.mkdirSync(backup, { recursive: true });
  const job = fs.mkdtempSync(file(backup, 'github-'));
  const stage = file(job, 'source');
  fs.mkdirSync(stage);
  const archive = file(job, 'source.zip');
  let files = [];
  progress('download', 5);
  if (head) {
    await git(root, 'fetch', '--no-tags', origin, 'refs/heads/main');
    if (await git(root, 'rev-parse', 'FETCH_HEAD') !== sha) throw Error('changed');
    try { await git(root, 'merge-base', '--is-ancestor', head, sha); } catch { throw Error('modified'); }
    await git(root, 'archive', '--format=zip', '--output=' + archive, sha);
  } else {
    const response = await request('https://codeload.github.com/' + repo + '/zip/' + sha, 'application/zip', 150000);
    const total = Number(response.headers.get('content-length')) || 0;
    const output = fs.openSync(archive, 'w');
    try {
      let received = 0;
      for await (const chunk of response.body) {
        fs.writeSync(output, chunk);
        received += chunk.length;
        progress('download', total ? 5 + Math.round(30 * received / total) : 15);
      }
    } finally { fs.closeSync(output); }
    files = await tree(sha);
  }
  progress('verify', 40);
  await run(stage, 'tar.exe', ['-xf', archive, ...(head ? [] : ['--strip-components=1'])]);
  if (!head && (!files.length || !files.every(entry => matches(stage, entry)))) throw Error('incomplete');
  if (pkg(stage).name !== 'made-in-ai' || pkg(stage).version !== target.version) throw Error('incomplete');
  for (const name of ['main.js', 'preload.js', 'backend/trainer.py', 'electron/updates.js', 'src/App.tsx', 'START.bat']) {
    if (!fs.statSync(file(stage, name)).isFile()) throw Error('incomplete');
  }
  const deps = dir => {
    const lock = read(file(dir, 'package-lock.json'));
    delete lock.packages[''].version;
    return JSON.stringify(lock.packages);
  };
  const install = deps(root) !== deps(stage);
  const npm = (...args) => run(stage, 'cmd.exe', ['/d', '/c', 'npm', ...args]);
  if (install) {
    progress('packages', 50);
    await npm('ci', '--include=dev', '--no-fund');
    await npm('run', 'setup');
    if (!fs.existsSync(file(stage, 'node_modules/electron/dist/electron.exe'))) throw Error('dependencies');
  }
  progress('build', 70);
  await npm('run', 'build');
  if (!fs.existsSync(file(stage, 'dist/renderer/index.html'))) throw Error('build');
  const requirements = 'backend/requirements.txt';
  if (fs.readFileSync(file(root, requirements), 'utf8').trim() !== fs.readFileSync(file(stage, requirements), 'utf8').trim()) {
    progress('python', 85);
    await run(stage, file(root, '.venv/Scripts/python.exe'), ['-m', 'pip', 'install', '-r', requirements]);
  }
  if (head && await cleanMain(root) !== head) throw Error('modified');
  const plan = { head, sha, install, files: files.map(entry => entry.path), version: pkg(root).version };
  fs.writeFileSync(file(job, 'plan.json'), JSON.stringify(plan));
  fs.copyFileSync(__filename, file(job, 'apply.cjs'));
  return job;
}

async function apply(root, job, plan) {
  const source = file(job, 'source');
  const undo = [];
  const prior = state(root);
  const swap = async (name, remove = false) => {
    const target = file(root, name), old = file(job, 'previous/' + name);
    fs.mkdirSync(path.dirname(old), { recursive: true });
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (fs.existsSync(target)) {
      for (let n = 0; ; n++) {
        try { fs.renameSync(target, old); break; }
        catch (e) { if (n === 15) throw e; await wait(300); }
      }
      undo.push(() => fs.renameSync(old, target));
    }
    if (!remove) {
      fs.renameSync(file(source, name), target);
      undo.push(() => fs.renameSync(target, file(source, name)));
    }
  };
  try {
    if (plan.head && await cleanMain(root) !== plan.head) throw Error('modified');
    if (plan.install) await swap('node_modules');
    await swap('dist/renderer');
    if (!plan.head) {
      for (const name of plan.files) {
        if (!managed(name)) throw Error('invalid');
        await swap(name);
      }
      for (const name of prior.files || []) {
        if (managed(name) && !plan.files.includes(name) && fs.statSync(file(root, name), { throwIfNoEntry: false })?.isFile()) await swap(name, true);
      }
    }
    save(root, { ...plan, pending: true });
    if (plan.head) await git(root, 'merge', '--ff-only', plan.sha);
  } catch (error) {
    for (const rollback of undo.reverse()) rollback();
    save(root, { ...prior, failed: true });
    throw error;
  }
}
function relaunch(root, job, start = spawn) {
  const env = { ...process.env };
  for (const key of ['ELECTRON_RUN_AS_NODE', 'ELECTRON_NO_ASAR', 'VITE_DEV_SERVER_URL', 'NODE_OPTIONS']) delete env[key];
  const app = start(file(root, 'node_modules/electron/dist/electron.exe'), [root], {
    cwd: root, env, detached: true, stdio: 'ignore', windowsHide: false,
  });
  app.on?.('error', error => fs.appendFileSync(file(job, 'failure.log'), '\nrelaunch: ' + error.message));
  app.unref();
}
async function restart() {
  const job = __dirname, root = path.resolve(job, '../..');
  const parent = Number(process.argv[2]);
  if (!Number.isInteger(parent) || parent <= 0 || path.basename(path.dirname(job)) !== '.backup') throw Error('invalid');
  const plan = read(file(job, 'plan.json'));
  if (process.send) {
    process.send('ready');
    process.disconnect();
  }
  for (let i = 0; ; i++) {
    try { process.kill(parent, 0); } catch (e) { if (e.code === 'ESRCH') break; throw e; }
    if (i === 240) throw Error('timeout');
    await wait(250);
  }
  try { await apply(root, job, plan); }
  catch (error) { fs.writeFileSync(file(job, 'failure.log'), error.message); }
  relaunch(root, job);
}
if (require.main === module) restart().catch(() => { process.exitCode = 1; });
module.exports = { check, startup, prepare, apply, relaunch, compare, notes, matches, managed };
