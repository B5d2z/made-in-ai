'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);
const subscribe = (channel, callback) => {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('madeinai', {
  mcp: (action, control) => invoke('mcp:manage', action, control),
  onMcpPrompt: callback => subscribe('mcp:prompt',callback),
  decideMcp: (key,allowed) => ipcRenderer.send('mcp:decision',key,allowed),
  approveMcp: (key, message, accept, cancel) => invoke('mcp:approve', key, message, accept, cancel),
  onMcp: callback => subscribe('mcp:call', async request => {
    let result;
    try { result = await callback(request); }
    catch { result = { error: 'Action failed. Check MADE IN AI.' }; }
    ipcRenderer.send('mcp:result', { key: request.key, result });
  }),
  studio: (action, payload) => invoke('studio:run', action, payload),
  localApi: (action, payload) => invoke('localApi', action, payload),
  updateStartup: () => invoke('updates:startup'),
  checkUpdate: () => invoke('updates:check'),
  installUpdate: (sha) => invoke('updates:install', sha),
  saveSecret: (name, value) => invoke('secret:save', name, value),
  deleteSecret: (name) => invoke('secret:delete', name),
  listSecrets: () => invoke('secret:list'),
  secretStatus: () => invoke('secret:status'),
  loadConfig: () => invoke('config:load'),
  onSaveBeforeClose: (save) => {
    subscribe('config:flush', async key => {
      let ok = false;
      try { ok = await save(); }
      finally { ipcRenderer.send('config:flushed',key,ok); }
    });
    ipcRenderer.send('config:ready');
  },
  saveConfig: (config) => invoke('config:save', config),

  datasets: (action, payload) => invoke('datasets', action, payload),
  onDatasets: (callback) => subscribe('datasets:event', callback),
  onUpdateProgress: (callback) => subscribe('updates:progress', callback),
  pickFiles: (extensions) => invoke('file:pick', extensions),
  pathFor: (file) => webUtils.getPathForFile(file),

  startTrain: (payload) => invoke('train:start', payload),
  stopTrain: (id) => invoke('train:stop', id),
  onTrain: (callback) => subscribe('train:event', callback),

  chatLoad: (dir, raw) => invoke('chat:load', dir, raw),
  chatUnload: () => invoke('chat:unload'),
  chatGen: (query) => invoke('chat:gen', query),

  envCheck: () => invoke('env:check'),
  envInstall: () => invoke('env:install'),
  envInstallOptional: (packages) => invoke('env:installOptional', packages),
  onEnvLog: (callback) => subscribe('env:log', callback),

  hfSearch: (query, mode) => invoke('hf:search', query, mode),
  hfDownload: (payload) => invoke('hf:download', payload),
  hfCancel: () => invoke('hf:cancel'),
  onHf: (callback) => subscribe('hf:progress', callback),
  hwInfo: () => invoke('hw:info'),

  llmChat: (payload) => invoke('llm:chat', payload),
  listProviderModels: (provider, baseUrl) => invoke('llm:list-models', { provider, baseUrl }),
  setAppIcon: (dataUrl) => invoke('app:set-icon', dataUrl),

  importFiles: (paths) => invoke('file:import', paths),
  libList: () => invoke('lib:list'),
  libOpen: (target) => invoke('lib:open', target),
  libRemove: (target) => invoke('lib:remove', target),
  pickDir: () => invoke('dir:pick'),

  exportModel: (dir, modelId) => invoke('model:export', dir, modelId),
  removeDir: (dir) => invoke('dir:remove', dir),
});
