import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './bridge';
import { normalizeConfig, serializeConfig } from './config';
import { useAppStore } from '../store/useAppStore';

vi.mock('./bridge', () => ({
  api: {
    stopTrain: vi.fn(async () => true),
    removeDir: vi.fn(async () => true),
    startTrain: vi.fn(async () => ({ dir: 'project', out: 'project/model' })),
  },
}));
vi.mock('./sounds', () => ({ playCue: vi.fn() }));
vi.mock('../store/useUiStore', () => ({ toast: vi.fn() }));
vi.mock('../store/useNotifyStore', () => ({ notifyTrainDone: vi.fn(), notifyTrainFailed: vi.fn() }));

const store = useAppStore.getState;
const project = () => store().projects[0];
const id = 'p123456';

describe('project lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState(normalizeConfig({version:2, projects:[
      { id, name:'Demo', status:'ready', method:'scratch', testedAt:123, hasModel:true,
        out:'project/model', dir:'project', cfg:{method:'scratch', continuous:true}, loss:[1.5] },
    ]}, []));
  });

  it('does not copy legacy API credentials into the normal config', () => {
    const secret = 'not-a-real-credential';
    const config = normalizeConfig({version:2, settings:{hfToken:secret},
      providers:{test:{apiKey:secret,keyHint:secret,description:'local'}}}, []);
    expect(JSON.stringify(serializeConfig(config))).not.toContain(secret);
    expect(config.providers.test.description).toBe('local');
  });

  it('keeps a working revision after a rejected launch', async () => {
    vi.mocked(api.startTrain).mockRejectedValueOnce(Error('busy'));
    expect(await store().startProject(id)).toBe(false);
    expect(project()).toMatchObject({status:'ready',testedAt:123,hasModel:true});
  });

  it('invalidates prior tests and ignores a second launch', async () => {
    const started = store().startProject(id);
    expect(await store().startProject(id)).toBe(false);
    expect(await started).toBe(true);
    expect(api.startTrain).toHaveBeenCalledTimes(1);
    expect(project().testedAt).toBeUndefined();
    store()._handleTrainEvent({id,type:'progress',loss:1.1,step:1,sample:'private sample'});
    expect(JSON.stringify(serializeConfig(store()))).not.toContain('private sample');
    store()._handleTrainEvent({id,type:'done',saved:true});
    expect(project()).toMatchObject({status:'ready',ev:null,hasModel:true});
  });

  it('never marks stopped continuous jobs or missing outputs ready', () => {
    store().patchProject(id,{status:'training',stop:true});
    store()._handleTrainEvent({id,type:'done',saved:true});
    expect(project()).toMatchObject({status:'stopped',hasModel:true});
    store().patchProject(id,{status:'training'});
    store()._handleTrainEvent({id,type:'done',saved:false});
    expect(project()).toMatchObject({status:'stopped',hasModel:false});
  });

  it('keeps the project if the training process refuses to stop', async () => {
    store().patchProject(id,{status:'training'});
    vi.mocked(api.stopTrain).mockRejectedValueOnce(Error('saving'));
    await store().deleteProject(id);
    expect(api.removeDir).not.toHaveBeenCalled();
    expect(project().id).toBe(id);
  });

  it('keeps the project when file removal fails', async () => {
    vi.mocked(api.removeDir).mockRejectedValueOnce(Error('busy'));
    await store().deleteProject(id);
    expect(project().id).toBe(id);
  });
});
