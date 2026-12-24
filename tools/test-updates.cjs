const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const updates = require('../electron/updates');

function fixture(t) {
  const temp = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(temp, 'mia-update-test-'));
  t.after(() => {
    if (path.dirname(fs.realpathSync(root)) === temp && path.basename(root).startsWith('mia-update-test-')) {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  const put = (name, value) => {
    const dest = path.join(root, name);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, typeof value === 'string' ? value : JSON.stringify(value));
  };
  put('package.json', { version: '1.0.0' });
  put('electron/releases.json', [{ version: '1.0.1', features: [{ ar: 'ميزة', en: 'Feature' }] }]);
  put('dist/renderer/index.html', 'old');
  put('Projects/example.txt', 'keep');
  put('.backup/job/source/dist/renderer/index.html', 'new');
  put('.backup/job/source/main.js', 'next');
  put('main.js', 'previous');
  const plan = { sha: 'a'.repeat(40), files: ['main.js'], version: '1.0.0' };
  const apply = () => updates.apply(root, path.join(root, '.backup/job'), plan);
  const start = () => updates.startup(root);
  return { root, put, start, apply, plan };
}

test('new installation stays quiet and a feature update is announced once', t => {
  const { put, start } = fixture(t);
  assert.equal(start().show, false);
  put('package.json', { version: '1.0.1' });
  assert.equal(start().features[0].en, 'Feature');
  assert.equal(start().show, false);
});

test('maintenance update uses generic news without exposing commit details', async t => {
  const { root, start, apply } = fixture(t);
  start();
  await apply();
  assert.deepEqual(start(), { show: true, failed: false, features: [] });
  assert.equal(start().show, false);
  assert.equal(fs.readFileSync(path.join(root, 'Projects/example.txt'), 'utf8'), 'keep');
});

test('partial update rolls back code and renderer without showing success', async t => {
  const { root, start, apply, plan } = fixture(t);
  start();
  plan.files.push('missing.js');
  await assert.rejects(apply);
  assert.equal(fs.readFileSync(path.join(root, 'main.js'), 'utf8'), 'previous');
  assert.equal(fs.readFileSync(path.join(root, 'dist/renderer/index.html'), 'utf8'), 'old');
  assert.deepEqual(start(), { show: false, failed: true, features: [] });
  assert.equal(start().failed, false);
});

test('version comparison is numeric and application updates exclude user files', () => {
  assert.ok(updates.compare('1.10.0', '1.9.9') > 0);
  assert.throws(() => updates.compare('invalid', '1.0.0'));
  for (const name of ['Projects/p', 'config.json', 'secrets.json', 'Downloads/model', '.venv/python.exe', 'src/../secrets.json', '.git/config']) {
    assert.equal(updates.managed(name), false);
  }
  for (const name of ['LICENSE', 'EULA.md', 'CHANGELOG.md', 'README.ar.md', 'README.md', 'package.json', 'electron/releases.json', 'tools/Setup.cs', 'vite.config.mts', 'vitest.config.mts']) {
    assert.equal(updates.managed(name), true);
  }
});

test('the published app version is announced to existing installs', () => {
  const root = path.join(__dirname, '..');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  const catalog = fs.readFileSync(path.join(root, 'src/shared/catalog.ts'), 'utf8');
  const setup = fs.readFileSync(path.join(root, 'tools/Setup.cs'), 'utf8');
  const launcher = fs.readFileSync(path.join(root, 'tools/Launcher.cs'), 'utf8');
  const releases = JSON.parse(fs.readFileSync(path.join(root, 'electron/releases.json'), 'utf8'));
  const current = releases.find(entry => entry.version === pkg.version);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.match(catalog, new RegExp("version: '" + pkg.version.replace(/\./g, '\\.') + "'"));
  assert.match(setup, new RegExp('AssemblyVersion\\("' + pkg.version.replace(/\./g, '\\.') + '\\.0"\\)'));
  assert.match(setup, new RegExp('WINDOWS    /    ' + pkg.version.replace(/\./g, '\\.')));
  assert.match(launcher, new RegExp('AssemblyVersion\\("' + pkg.version.replace(/\./g, '\\.') + '\\.0"\\)'));
  assert.ok(updates.compare(pkg.version, '0.7.0') > 0);
  assert.ok(updates.compare(pkg.version, '0.5.1') > 0);
  assert.ok(current);
  assert.ok(current.features.length > 0);
  for (const feature of current.features) {
    assert.ok(feature.ar && feature.en);
  }
  const fromPublished = updates.notes('0.5.1', pkg.version, releases);
  const fromMain = updates.notes('0.7.0', pkg.version, releases);
  const announced = releases
    .filter(entry => updates.compare(entry.version, '0.7.0') > 0 && updates.compare(entry.version, pkg.version) <= 0)
    .sort((a, b) => updates.compare(b.version, a.version))
    .flatMap(entry => entry.features || [])
    .filter(feature => feature.ar && feature.en)
    .slice(0, 8);
  assert.ok(fromPublished.length > 0 && fromPublished.length <= 8);
  assert.deepEqual(fromMain, announced);
  assert.equal(fromPublished[0].en, current.features[0].en);
  const body = require('./release-notes.cjs')();
  assert.match(body, new RegExp('MADE-IN-AI-Setup-' + pkg.version.replace(/\./g, '\\.') + '\\.exe'));
  assert.match(body, /### English/);
  assert.match(body, /### العربية/);
});

test('the updated app is relaunched with a visible window and a clean environment', () => {
  let call;
  process.env.ELECTRON_RUN_AS_NODE = '1';
  updates.relaunch('/app', '/app/.backup/job', (exe, args, options) => {
    call = { exe, args, options };
    return { on() {}, unref() {} };
  });
  delete process.env.ELECTRON_RUN_AS_NODE;
  assert.equal(call.options.windowsHide, false);
  assert.equal(call.options.detached, true);
  assert.equal(call.options.env.ELECTRON_RUN_AS_NODE, undefined);
  assert.deepEqual(call.args, ['/app']);
});
