import { beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeConfig, serializeConfig } from './config';
import { isLogoData, logoPng } from './logo';
import { modelIdError, suggestModelId } from './modelIds';
import { api } from './bridge';
import { effectiveModels, selectedModelsOf } from './providers';
import { flushConfig, useAppStore } from '../store/useAppStore';

vi.mock('./bridge', () => ({
  api: {
    saveConfig: vi.fn(async () => true),
    listProviderModels: vi.fn(async () => []),
    exportModel: vi.fn(async () => null),
  },
}));

const existing = [{ id: 'p1', modelId: 'Assistant-1' }];

describe('local model IDs', () => {
  it('suggests distinct IDs and checks duplicates independently of case', () => {
    expect(suggestModelId(' Assistant 1 ', existing)).toBe('assistant-1-2');
    expect(suggestModelId('مساعد عربي', [])).toBe('مساعد-عربي');
    expect(modelIdError('assistant-1', existing)).toBeTruthy();
    expect(modelIdError('Assistant-1', existing, 'p1')).toBe('');
    expect(modelIdError('team/model:7b', existing)).toBe('');
  });

  it.each(['../x', 'a b', 'a//b', 'a\\b', 'x'.repeat(101)])('rejects malformed ID %s', (value) => {
    expect(modelIdError(value, [])).toBeTruthy();
  });

  it('migrates old projects without changing storage paths or overriding user IDs', () => {
    const config = normalizeConfig({ PROJ: [
      { name: 'Demo', id: 'p1', out: 'original/model' },
      { name: 'Demo', id: 'p2', modelId: 'demo' },
      { name: 'Demo', id: 'p3' },
    ] }, []);
    expect(config.projects.map(p => p.modelId)).toEqual(['demo-2', 'demo', 'demo-3']);
    config.projects[0].modelId = 'demo/v4';
    const saved = normalizeConfig(JSON.parse(JSON.stringify(serializeConfig(config))), []);
    expect(saved.projects[0]).toMatchObject({ id: 'p1', modelId: 'demo/v4', out: 'original/model' });
  });

  it('passes the editable label to export separately from the trained directory', async () => {
    const config = normalizeConfig({ PROJ: [
      { id: 'p1', name: 'Model', status: 'ready', hasModel: true, modelId: 'team/v1', out: 'saved/model' },
    ] }, []);
    useAppStore.setState(config);
    await useAppStore.getState().exportProject('p1');
    expect(api.exportModel).toHaveBeenCalledWith('saved/model', 'team/v1');
  });
});

describe('provider IDs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState({ ...normalizeConfig({}, []), ready: true });
  });

  it('adds and selects once before connecting, persists and removes the ID', async () => {
    const { addManualModel, removeManualModel } = useAppStore.getState();
    expect(addManualModel('OpenAI', ' bad id ')).toBe(false);
    expect(addManualModel('OpenAI', ' team/Model:v1 ')).toBe(true);
    expect(addManualModel('OpenAI', 'team/Model:v1')).toBe(false);
    expect(await flushConfig()).toBe(true);
    const config = normalizeConfig(vi.mocked(api.saveConfig).mock.calls[0][0], []);
    const provider = config.providers.OpenAI;
    expect(provider.connected).toBe(false);
    expect(selectedModelsOf(provider)).toEqual(['team/Model:v1']);
    expect(effectiveModels(provider)).toEqual([{ id: 'team/Model:v1' }]);
    removeManualModel('OpenAI', 'team/Model:v1');
    expect(effectiveModels(useAppStore.getState().providers.OpenAI)).toEqual([]);
  });

  it('saves a custom provider before discovery and keeps IDs when discovery fails', async () => {
    vi.mocked(api.listProviderModels).mockRejectedValueOnce(new Error('offline'));
    const result = await useAppStore.getState().addCustomProvider({
      name: 'Test', baseUrl: 'http://localhost:1234/v1', models: ['a', 'b', 'a'],
    });
    expect(result.ok).toBe(false);
    expect(vi.mocked(api.saveConfig).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(api.listProviderModels).mock.invocationCallOrder[0]);
    const p = useAppStore.getState().providers[result.id!];
    expect(p.selectedModels).toEqual(['a', 'b']);
    expect(p.selectedModel).toBe('a');
    expect(p.connected).toBe(true);
    expect(p.verified).toBe(false);
  });
});

describe('app logo', () => {
  it('preserves a data URL across restarts and clears both fields on reset', () => {
    const logo = 'data:image/png;base64,iVBORw0KGgo=';
    const settings = { logo, logoName: 'mark.png' };
    const config = normalizeConfig({ version: 2, settings }, []);
    expect(normalizeConfig(serializeConfig(config), []).settings).toEqual(settings);
    config.settings.logo = '';
    expect(normalizeConfig(serializeConfig(config), []).settings).toEqual({});
    expect(isLogoData('https://example.org/logo.png')).toBe(false);
    expect(isLogoData('data:image/png-foo;base64,AA==')).toBe(false);
  });

  it('fits a wide logo into a square PNG and rejects corrupt images', async () => {
    const drawImage = vi.fn();
    const decode = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('broken'));
    vi.stubGlobal('Image', class { naturalWidth = 100; naturalHeight = 50; decode = decode; });
    vi.stubGlobal('document', { createElement: () => ({
      getContext: () => ({ drawImage }), toDataURL: (type: string) => type,
    }) });
    try {
      expect(await logoPng('example')).toBe('image/png');
      expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 64, 256, 128);
      await expect(logoPng('broken')).rejects.toThrow();
    } finally { vi.unstubAllGlobals(); }
  });
});
