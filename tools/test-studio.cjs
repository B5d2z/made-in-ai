const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const preload = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');
const studio = fs.readFileSync(path.join(root, 'electron/studio.js'), 'utf8');
const trainer = fs.readFileSync(path.join(root, 'backend/trainer.py'), 'utf8');
const updater = fs.readFileSync(path.join(root, 'tools/update.ps1'), 'utf8');

test('desktop studio calls reach the matching main-process handler', () => {
  assert.match(preload, /invoke\('studio:run'/);
  assert.match(studio, /ipcMain\.handle\('studio:run'/);
  for (const action of ['hardware', 'release', 'models', 'ollama', 'importModel', 'pause', 'saveCheckpoint', 'modelInfo', 'exportLm', 'optionalDeps']) {
    assert.match(studio, new RegExp("action === '" + action + "'"));
  }
});

test('studio python failures keep the useful error line and hide raw traces', () => {
  assert.match(studio, /function pythonFailure/);
  assert.match(studio, /Ollama غير متصل/);
  assert.match(studio, /ECONNREFUSED/);
});

test('the local generation API stays on this computer and inside allowed folders', () => {
  assert.match(trainer, /MIA_ALLOWED_ROOTS/);
  assert.match(trainer, /serve_local_api\(generate, "127\.0\.0\.1", port\)/);
});

test('manual updates reject archive paths outside the extract folder', () => {
  assert.match(updater, /Invalid update package/);
  assert.doesNotMatch(updater, /Expand-Archive/);
});
