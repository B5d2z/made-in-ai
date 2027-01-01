import { nextRevision } from '../services/modelTesting';
import { playCue } from '../services/sounds';
import { create } from 'zustand';
import { PROVIDER_BY_ID } from '../shared/catalog';
import type {
  AppConfig, DatasetReport, HwInfo, Project, ProviderState, Settings, TeachConfig, TrainEvent,
} from '../shared/types';
import { errorMessage, maskKey } from '../shared/utils';
import { api } from '../services/bridge';
import {
  baseProviderState, freshProviders, makeCustomId, normalizeConfig, serializeConfig,
} from '../services/config';
import { effectiveModels, selectedModelsOf } from '../services/providers';
import { validProviderModelId } from '../services/modelIds';
import { ensureTeach, selectionForTraining, buildTeachTrainingConfig } from '../services/training';
import { toast } from './useUiStore';
import { notifyTrainDone, notifyTrainFailed } from './useNotifyStore';

type ConnectInput = { apiKey?: string; baseUrl?: string };
type ConnectResult = { ok: boolean; error?: string; models?: number };

type AppState = {
  ready: boolean;
  bootError: string | null;
  settings: Settings;
  providers: Record<string, ProviderState>;
  projects: Project[];
  datasets: DatasetReport[];
  chatTrainingProjectId: string;
  hwInfo: HwInfo | null;
  hwLoading: boolean;
  encryptionAvailable: boolean | null;

  bootstrap: () => Promise<void>;
  loadHwInfo: (force?: boolean) => Promise<HwInfo | null>;
  updateSettings: (patch: Partial<Settings>) => void;

  addDataset: (report: DatasetReport) => void;
  removeDataset: (index: number) => void;

  addProject: (project: Project) => void;
  patchProject: (id: string, patch: Partial<Project>) => void;
  setTeach: (id: string, updater: (teach: TeachConfig) => TeachConfig) => void;
  startProject: (id: string, protectModel?:boolean) => Promise<boolean>;
  startTeachTraining: (id: string) => Promise<boolean>;
  stopProject: (id: string) => Promise<void>;
  deleteProject: (id: string) => Promise<void>;
  exportProject: (id: string) => Promise<void>;
  setChatTrainingProject: (id: string) => void;
  pruneProjectsUnder: (path: string) => Promise<number>;

  connectProvider: (id: string, input: ConnectInput) => Promise<ConnectResult>;
  refreshProviderModels: (id: string) => Promise<ConnectResult>;
  selectProviderModel: (id: string, modelId: string) => void;
  toggleProviderModel: (id: string, modelId: string) => void;
  addManualModel: (id: string, modelId: string) => boolean;
  removeManualModel: (id: string, modelId: string) => void;
  disconnectProvider: (id: string) => Promise<void>;
  deleteCustomProvider: (id: string) => Promise<void>;
  disconnectAllProviders: () => Promise<void>;
  addCustomProvider: (input: { name: string; baseUrl: string; apiKey?: string; models?: string[] }) => Promise<{ id?: string; ok: boolean; error?: string; models?: number }>;

  _handleTrainEvent: (event: TrainEvent) => void;
};

const emptyState = () => ({
  settings: {} as Settings,
  providers: freshProviders(),
  projects: [] as Project[],
  datasets: [] as DatasetReport[],
  chatTrainingProjectId: '',
});

let persistenceStarted = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let trainListenerAttached = false;

function currentConfig(): AppConfig {
  const state = useAppStore.getState();
  return serializeConfig(state);
}

export async function flushConfig(): Promise<boolean> {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  const state = useAppStore.getState();
  if (!state.ready || state.bootError) return false;
  const config = currentConfig();
  try {
    if (!await api.saveConfig(config)) throw new Error('saveConfig');
    return true;
  } catch (error) {
    console.warn('config save failed', error);
    toast('تعذّر حفظ التغييرات على الجهاز. تحقق من مساحة القرص وصلاحية الكتابة.', 'error');
    return false;
  }
}

export function startPersistence(): void {
  if (persistenceStarted) return;
  persistenceStarted = true;
  api.onSaveBeforeClose?.(flushConfig);
  useAppStore.subscribe((state, previous) => {
    if (!state.ready) return;
    const changed = state.settings !== previous.settings
      || state.providers !== previous.providers
      || state.projects !== previous.projects
      || state.datasets !== previous.datasets
      || state.chatTrainingProjectId !== previous.chatTrainingProjectId;
    if (!changed) return;
    const progressOnly = state.settings === previous.settings && state.providers === previous.providers
      && state.datasets === previous.datasets && state.chatTrainingProjectId === previous.chatTrainingProjectId
      && state.projects.length === previous.projects.length
      && state.projects.every((p, i) => p === previous.projects[i] ||
        (p.status === 'training' && previous.projects[i].status === 'training' && p.id === previous.projects[i].id && p.cfg === previous.projects[i].cfg));
    if (progressOnly && saveTimer) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { void flushConfig(); }, progressOnly ? 5000 : 450);
  });
  if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', () => {
      if (!saveTimer) return;
      clearTimeout(saveTimer);
      saveTimer = null;
      api.saveConfig(currentConfig()).catch(() => {});
    });
  }
}

export const useAppStore = create<AppState>()((set, get) => ({
  ready: false,
  bootError: null,
  ...emptyState(),
  hwInfo: null,
  hwLoading: false,
  encryptionAvailable: null,

  bootstrap: async () => {
    try {
      const [rawConfig, secretNames, secretStatus] = await Promise.all([
        api.loadConfig(),
        api.listSecrets(),
        api.secretStatus().catch(() => ({ encryption: true })),
      ]);
      const config = normalizeConfig(rawConfig, Array.isArray(secretNames) ? secretNames : []);
      set({
        ready: true,
        bootError: null,
        settings: config.settings,
        providers: config.providers,
        projects: config.projects,
        datasets: config.datasets,
        chatTrainingProjectId: config.chatTrainingProjectId || '',
        encryptionAvailable: !!secretStatus.encryption,
      });
      if (!trainListenerAttached) {
        trainListenerAttached = true;
        try {
          const off = api.onTrain((event) => get()._handleTrainEvent(event));
          if (typeof off !== 'function') trainListenerAttached = true;
        } catch { trainListenerAttached = true; }
      }
      startPersistence();
      flushConfig();
    } catch (error) {
      console.error(error);
      set({ ready: true, bootError: errorMessage(error), ...emptyState() });
    }
  },

  loadHwInfo: async (force = false) => {
    const state = get();
    if (state.hwInfo && !force) return state.hwInfo;
    if (state.hwLoading) return state.hwInfo;
    set({ hwLoading: true });
    try {
      const info = await api.hwInfo();
      set({ hwInfo: info, hwLoading: false });
      return info;
    } catch (error) {
      set({ hwLoading: false });
      toast('تعذّر قراءة معلومات الجهاز: ' + errorMessage(error), 'error');
      return null;
    }
  },

  updateSettings: (patch) => set((state) => ({ settings: { ...state.settings, ...patch } })),

  addDataset: (report) => set((state) => ({ datasets: [report, ...state.datasets.filter((item) => item.path !== report.path)] })),
  removeDataset: (index) => set((state) => ({ datasets: state.datasets.filter((_, i) => i !== index) })),

  addProject: (project) => set((state) => ({ projects: [project, ...state.projects] })),
  patchProject: (id, patch) => set((state) => ({
    projects: state.projects.map((project) => project.id === id ? { ...project, ...patch, updated: Date.now() } : project),
  })),
  setTeach: (id, updater) => set((state) => ({
    projects: state.projects.map((project) => project.id === id
      ? { ...project, teach: updater(ensureTeach(project)), updated: Date.now() }
      : project),
  })),

  startProject: async (id, protectModel=false) => {
    const original = get().projects.find((item) => item.id === id);
    if (!original || original.status === 'training') return false;
    const project = original.cfg.resume && !original.hasModel
      ? { ...original, cfg: { ...original.cfg, resume: false } } : original;
    const resuming = !!project.cfg.resume;
    const reset = resuming
      ? {
          status: 'training' as const, paused: false, stop: false, ev: null, updated: Date.now(),
          metrics: project.metrics ? { ...project.metrics, early_stopped: false } : undefined,
        }
      : {
          status: 'training' as const, paused: false, hasModel: false, step: 0, total: 0, phase: '', loss: [], log: [], ev: null, metrics: undefined, stop: false, updated: Date.now(),
        };
    set((state) => ({ projects: state.projects.map((item) => item.id === id ? { ...item, cfg: project.cfg, ...reset, ...nextRevision(item) } : item) }));
    try {
      const result = await api.startTrain({ protectModel, id: project.id, modelId: project.modelId, name: project.name, cfg: project.cfg });
      get().patchProject(id, { out: result.out, dir: result.dir });
      return true;
    } catch (error) {
      const message = errorMessage(error);
      set((state) => ({
        projects: state.projects.map((item) => item.id === id
          ? { ...original, status: original.hasModel ? original.status : 'failed', log: [...original.log.slice(-190), message], updated: Date.now() }
          : item),
      }));
      toast('تعذّر بدء التدريب: ' + message, 'error');
      notifyTrainFailed(id, project.name, message);
      return false;
    }
  },

  startTeachTraining: async (id) => {
    const project = get().projects.find((item) => item.id === id);
    if (!project) return false;
    if (project.status === 'training') { toast('يوجد تدريب قيد التنفيذ لهذا المشروع.', 'info'); return false; }
    const teach = ensureTeach(project);
    const selected = selectionForTraining(teach);
    if (!selected.length) {
      toast(teach.mode === 0 ? 'لا توجد أمثلة جديدة. أضف أمثلة من المحادثة أو اختر «كل الأمثلة».' : 'لا توجد أمثلة للتدريب بعد.', 'info');
      return false;
    }
    const built = buildTeachTrainingConfig(project, teach, selected);
    if (!built.ok) { toast(built.error, 'error'); return false; }
    const nextTeach: TeachConfig = { ...teach, runIds: selected.map((pair) => pair.id) };
    set((state) => ({
      projects: state.projects.map((item) => item.id === id
        ? { ...item, cfg0: project.cfg0 || built.baseCfg, cfg: built.cfg, method: String(built.cfg.method), teach: nextTeach, updated: Date.now() }
        : item),
    }));
    if (!await get().startProject(id)) {
      get().patchProject(id, { cfg: project.cfg, cfg0: project.cfg0, method: project.method, teach });
      return false;
    }
    toast(project.hasModel ? 'بدأ إكمال تدريب النموذج من آخر نسخة.' : 'بدأ تدريب النموذج.', 'info');
    return true;
  },

  stopProject: async (id) => {
    get().patchProject(id, { stop: true, paused:false });
    try { await api.stopTrain(id); } catch(e) { toast(errorMessage(e),'error'); }
  },

  deleteProject: async (id) => {
    const project = get().projects.find((item) => item.id === id);
    if (!project) return;
    try {
      if (project.status === 'training' && !await api.stopTrain(id)) throw Error('لم يتوقف التدريب');
      const dir = project.dir || project.out;
      if (dir && !await api.removeDir(dir)) throw Error('تعذّر نقل المجلد إلى سلة المحذوفات');
    } catch (error) {
      toast('تعذّر حذف المشروع: ' + errorMessage(error), 'error');
      return;
    }
    set((state) => ({
      projects: state.projects.filter((item) => item.id !== id),
      chatTrainingProjectId: state.chatTrainingProjectId === id ? '' : state.chatTrainingProjectId,
    }));
    toast('تم حذف المشروع.', 'success');
  },

  exportProject: async (id) => {
    const project = get().projects.find((item) => item.id === id);
    if (!project || !project.out) { toast('لا يوجد مجلد نموذج جاهز للتصدير.', 'error'); return; }
    try {
      const destination = await api.exportModel(project.out, project.modelId);
      if (destination) toast('تم تصدير النموذج إلى: ' + destination, 'success');
    } catch (error) {
      toast('تعذّر التصدير: ' + errorMessage(error), 'error');
    }
  },

  setChatTrainingProject: (id) => set({ chatTrainingProjectId: id }),

  pruneProjectsUnder: async (path) => {
    const state = get();
    const matched = state.projects.filter((project) =>
      (project.dir && (project.dir === path || project.dir.startsWith(path + '\\') || project.dir.startsWith(path + '/')))
      || (project.out && (project.out === path || project.out.startsWith(path + '\\') || project.out.startsWith(path + '/'))));
    for (const project of matched) {
      if (project.status === 'training') {
        try { await api.stopTrain(project.id); } catch {}
      }
    }
    if (matched.length) {
      const ids = new Set(matched.map((project) => project.id));
      set((current) => ({
        projects: current.projects.filter((project) => !ids.has(project.id)),
        chatTrainingProjectId: ids.has(current.chatTrainingProjectId) ? '' : current.chatTrainingProjectId,
      }));
    }
    return matched.length;
  },

  connectProvider: async (id, input) => {
    const state = get();
    const provider = state.providers[id] || baseProviderState(id);
    const meta = PROVIDER_BY_ID[id];
    const remote = !!meta && !meta.local;
    const baseDefault = provider.baseUrl || meta?.baseUrl || '';
    const baseUrl = (input.baseUrl ?? baseDefault).trim().replace(/\/+$/, '');
    const key = (input.apiKey || '').trim();
    if (remote && !key && !provider.hasKey) return { ok: false, error: 'أدخل مفتاح API أولاً.' };
    if (!remote && !baseUrl) return { ok: false, error: 'أدخل عنوان الخدمة (Base URL) أولاً.' };
    if (baseUrl && !/^https?:\/\//i.test(baseUrl)) return { ok: false, error: 'عنوان الخدمة يجب أن يبدأ بـ http:// أو https://' };

    let hasKey = !!provider.hasKey;
    let keyHint = provider.keyHint || '';
    if (key) {
      try {
        await api.saveSecret(id, key);
        hasKey = true;
        keyHint = maskKey(key);
      } catch (error) {
        return { ok: false, error: 'تعذّر حفظ المفتاح مشفّراً: ' + errorMessage(error) };
      }
    }
    const savedProvider: ProviderState = {
      ...provider, id, baseUrl: baseUrl || meta?.baseUrl, connected: true, hasKey, keyHint,
      lastError: undefined,
    };
    set((current) => ({ providers: { ...current.providers, [id]: savedProvider } }));
    if (!await flushConfig()) return { ok: false, error: 'تعذّر حفظ إعدادات المزود.' };
    try {
      const models = await api.listProviderModels(id, savedProvider.baseUrl);
      const cleanModels = models.map((model) => ({ ...model }));
      const now = Date.now();
      set((current) => ({
        providers: {
          ...current.providers,
          [id]: { ...current.providers[id], models: cleanModels, verified: true, connected: true, lastError: undefined, lastSync: now },
        },
      }));
      return { ok: true, models: cleanModels.length };
    } catch (error) {
      const message = errorMessage(error);
      set((current) => ({
        providers: {
          ...current.providers,
          [id]: { ...current.providers[id], verified: false, connected: true, lastError: message },
        },
      }));
      return { ok: false, error: message };
    }
  },

  refreshProviderModels: async (id) => {
    const state = get();
    const provider = state.providers[id];
    const meta = PROVIDER_BY_ID[id];
    if (!provider) return { ok: false, error: 'المزود غير موجود.' };
    const remote = !!meta && !meta.local;
    if (remote && !provider.hasKey) return { ok: false, error: 'احفظ مفتاح API أولاً.' };
    if (!remote && !provider.baseUrl) return { ok: false, error: 'أدخل عنوان الخدمة (Base URL) أولاً.' };
    try {
      const models = await api.listProviderModels(id, provider.baseUrl);
      const cleanModels = models.map((model) => ({ ...model }));
      set((current) => ({
        providers: {
          ...current.providers,
          [id]: { ...current.providers[id], models: cleanModels, verified: true, connected: true, lastError: undefined, lastSync: Date.now() },
        },
      }));
      return { ok: true, models: cleanModels.length };
    } catch (error) {
      const message = errorMessage(error);
      set((current) => ({
        providers: { ...current.providers, [id]: { ...current.providers[id], verified: false, lastError: message } },
      }));
      return { ok: false, error: message };
    }
  },

  selectProviderModel: (id, modelId) => set((state) => {
    const provider = state.providers[id];
    if (!provider) return state;
    const value = modelId.trim();
    return {
      providers: {
        ...state.providers,
        [id]: { ...provider, selectedModel: value, selectedModels: value ? [value] : [] },
      },
    };
  }),

  toggleProviderModel: (id, modelId) => set((state) => {
    const provider = state.providers[id];
    const value = modelId.trim();
    if (!provider || !value) return state;
    const current = selectedModelsOf(provider);
    const next = current.includes(value)
      ? current.filter((item) => item !== value)
      : [...current, value];
    return {
      providers: {
        ...state.providers,
        [id]: { ...provider, selectedModels: next, selectedModel: next[0] || '' },
      },
    };
  }),

  addManualModel: (id, modelId) => {
    const trimmed = modelId.trim();
    if (!validProviderModelId(trimmed)) return false;
    const provider = get().providers[id];
    if (!provider) return false;
    const chosen = selectedModelsOf(provider);
    if (chosen.includes(trimmed)) return false;
    const manualModels = effectiveModels(provider).some(model => model.id === trimmed)
      ? provider.manualModels : [...provider.manualModels, trimmed];
    const selectedModels = [...chosen, trimmed];
    set((state) => ({
      providers: {
        ...state.providers,
        [id]: { ...provider, manualModels, selectedModels, selectedModel: selectedModels[0] },
      },
    }));
    return true;
  },

  removeManualModel: (id, modelId) => set((state) => {
    const provider = state.providers[id];
    if (!provider) return state;
    const manualModels = (provider.manualModels || []).filter((item) => item !== modelId);
    const stillExists = provider.models.some((model) => model.id === modelId);
    const nextSelected = stillExists
      ? selectedModelsOf(provider)
      : selectedModelsOf(provider).filter((item) => item !== modelId);
    return {
      providers: {
        ...state.providers,
        [id]: {
          ...provider, manualModels,
          selectedModels: nextSelected,
          selectedModel: nextSelected[0] || '',
        },
      },
    };
  }),

  disconnectProvider: async (id) => {
    try { await api.deleteSecret(id); } catch {}
    const meta = PROVIDER_BY_ID[id];
    set((state) => {
      const provider = state.providers[id];
      if (!provider) return state;
      const fallback = baseProviderState(id);
      return {
        providers: {
          ...state.providers,
          [id]: {
            ...provider,
            baseUrl: provider.custom ? provider.baseUrl : (meta?.baseUrl || fallback.baseUrl),
            models: [], manualModels: [], selectedModel: '', selectedModels: [],
            connected: false, verified: false, hasKey: false, keyHint: '', lastError: undefined, lastSync: undefined,
          },
        },
      };
    });
    toast(`تم فصل ${get().providers[id]?.name || id}.`, 'info');
  },

  deleteCustomProvider: async (id) => {
    const provider = get().providers[id];
    if (!provider || !provider.custom) return;
    try { await api.deleteSecret(id); } catch {}
    set((state) => {
      const next = { ...state.providers };
      delete next[id];
      return { providers: next };
    });
    toast(`تم حذف المزود المخصص «${provider.name}».`, 'success');
  },

  disconnectAllProviders: async () => {
    const providers = get().providers;
    const deletions = Object.values(providers)
      .filter((provider) => provider.hasKey || provider.keyHint)
      .map((provider) => api.deleteSecret(provider.id).catch(() => false));
    await Promise.all(deletions);
    set((state) => {
      const next: Record<string, ProviderState> = {};
      for (const [id, provider] of Object.entries(state.providers)) {
        const meta = PROVIDER_BY_ID[id];
        next[id] = {
          ...provider,
          baseUrl: provider.custom ? provider.baseUrl : (meta?.baseUrl || baseProviderState(id).baseUrl),
          models: [], manualModels: [], selectedModel: '', selectedModels: [],
          connected: false, verified: false, hasKey: false, keyHint: '', lastError: undefined, lastSync: undefined,
        };
      }
      return { providers: next };
    });
    toast('تم فصل جميع المزودين وحذف مفاتيحهم المشفّرة.', 'success');
  },

  addCustomProvider: async (input) => {
    const name = input.name.trim();
    const baseUrl = input.baseUrl.trim().replace(/\/+$/, '');
    if (!name) return { ok: false, error: 'أدخل اسم المزود.' };
    if (!baseUrl) return { ok: false, error: 'أدخل عنوان الخدمة (Base URL).' };
    if (!/^https?:\/\//i.test(baseUrl)) return { ok: false, error: 'عنوان الخدمة يجب أن يبدأ بـ http:// أو https://' };
    const state = get();
    if (Object.values(state.providers).some((provider) => provider.name.trim().toLowerCase() === name.toLowerCase())) {
      return { ok: false, error: 'يوجد مزود بهذا الاسم بالفعل. اختر اسماً مختلفاً.' };
    }
    const id = makeCustomId();

    const manualIds = [...new Set((input.models || []).map(item => item.trim()))];
    if (manualIds.some(item => !validProviderModelId(item))) return { ok: false, error: 'معرّف النموذج غير صالح.' };
    const provider: ProviderState = {
      ...baseProviderState(id), id, name, category: 'custom', custom: true, baseUrl,
      description: 'مزود مخصص متوافق مع OpenAI', connected: false, verified: false,
      manualModels: manualIds, selectedModels: manualIds, selectedModel: manualIds[0] || '',
    };
    set((current) => ({ providers: { ...current.providers, [id]: provider } }));
    const result = await get().connectProvider(id, { baseUrl, apiKey: input.apiKey });
    return { id, ...result };
  },

  _handleTrainEvent: (event) => {
    const state = get();
    const project = state.projects.find((item) => item.id === event.id);
    if (!project) return;
    let next: Project = project;
    let notifyDone: string | null = null;
    let notifyError: string | null = null;
    let notifyExitFail = false;

    if (event.type === 'progress') {
      const loss = [...project.loss, Number(event.loss) || 0];
      next = {
        ...project,
        step: Number(event.step) || project.step,
        total: Number(event.total) || project.total,
        phase: event.phase || project.phase,
        loss: loss.length > 400 ? loss.filter((_, index) => index % 2 === 0) : loss,
        updated: Date.now(),
      };
      const { id: _id, type: _type, step: _step, total: _total, loss: _loss, phase: _phase, msg: _msg, code: _code, ...live } = event;
      const history = project.metrics?.history || [];
      const prevSeries = project.metrics?.series || [];
      const stepNum = Number(event.step) || project.step;
      const lossNum = Number(event.loss) || 0;
      const point = {
        step: stepNum,
        loss: lossNum,
        ...(live.val_loss != null ? { val_loss: live.val_loss } : {}),
        ...(live.val_acc != null ? { val_acc: live.val_acc } : {}),
        ...(live.lr != null ? { lr: live.lr } : {}),
        ...(live.grad_norm != null ? { grad_norm: live.grad_norm } : {}),
        ...(live.tps != null ? { tps: live.tps } : {}),
        ...(live.sps != null ? { sps: live.sps } : {}),
        ...(live.ram != null ? { ram: live.ram } : {}),
        ...(live.vram != null ? { vram: live.vram } : {}),
        ...(live.gpu_temp != null ? { gpu_temp: live.gpu_temp } : {}),
        ...(live.gpu_power != null ? { gpu_power: live.gpu_power } : {}),
        ...(live.reward != null ? { reward: live.reward } : {}),
        ...(live.kl != null ? { kl: live.kl } : {}),
        ...(live.policy_loss != null ? { policy_loss: live.policy_loss } : {}),
        ...(live.response_length != null ? { response_length: live.response_length } : {}),
      };
      const series = [...prevSeries, point].slice(-1500);
      next.metrics = {
        ...project.metrics, ...live,
        history: live.val_loss == null ? history : [...history, live.val_loss].slice(-200),
        series,
      };
    } else if (event.type === 'log') {
      next = { ...project, log: [...project.log, String(event.msg || '')].slice(-200), updated: Date.now() };
    } else if (event.type === 'eval') {
      next = {
        ...project,
        ev: {
          loss: Number(event.loss) || 0,
          ppl: event.ppl != null ? Number(event.ppl) || 0 : 0,
          ...(event.map50 != null ? { map50: Number(event.map50) } : {}),
          ...(event.map50_95 != null ? { map50_95: Number(event.map50_95) } : {}),
          ...(event.accuracy != null ? { accuracy: Number(event.accuracy) } : {}),
          ...(event.precision != null ? { precision: Number(event.precision) } : {}),
          ...(event.recall != null ? { recall: Number(event.recall) } : {}),
          ...(event.f1 != null ? { f1: Number(event.f1) } : {}),
          ...(Array.isArray(event.per_class) ? { per_class: event.per_class } : {}),
          ...(Array.isArray(event.confusion_matrix) ? { confusion_matrix: event.confusion_matrix } : {}),
          ...(Array.isArray(event.labels) ? { labels: event.labels } : {}),
        },
        updated: Date.now(),
      };
    } else if (event.type === 'done') {
      const teach = project.teach ? { ...project.teach } : undefined;
      const halted = !!project.stop || !!event.stopped || event.saved === false;
      if (teach && !halted) {
        const ids = new Set(teach.runIds || []);
        teach.pairs = teach.pairs.map((pair) => ids.has(pair.id) ? { ...pair, trained: true } : pair);
        teach.runIds = [];
      }
      next = {
        ...project,
        status: halted ? 'stopped' : 'ready', paused:false, cfg:{...project.cfg,continuous:false},
        hasModel: project.method !== 'none' && event.saved !== false,
        teach,
        stop: false,
        updated: Date.now(),
      };
      if (!halted) notifyDone = project.name;
    } else if (event.type === 'error') {
      const teach = project.teach ? { ...project.teach, runIds: [] } : undefined;
      next = {
        ...project, status: 'failed', teach, stop: false,
        log: [...project.log, 'خطأ: ' + String(event.msg || 'فشل التدريب')].slice(-200), updated: Date.now(),
      };
      notifyError = String(event.msg || 'فشل التدريب');
    } else if (event.type === 'exit') {
      if (event.saved !== undefined) next = { ...project, hasModel: event.saved };
      if (project.status === 'training') {
        next = { ...next, status: project.stop ? 'stopped' : 'failed', stop: false, updated: Date.now() };
        if (!project.stop) {
          const teach = project.teach ? { ...project.teach, runIds: [] } : undefined;
          next = { ...next, teach };
          notifyExitFail = true;
        }
      }
    }

    set({ projects: state.projects.map((item) => item.id === project.id ? next : item) });
    if (notifyDone) playCue(state.settings.sound);
    if (notifyDone) toast(`اكتمل تدريب «${notifyDone}». النموذج جاهز للاختبار.`, 'success');
    if (notifyDone) notifyTrainDone(project.id, project.name);
    if (notifyError) toast('فشل التدريب: ' + notifyError, 'error');
    if (notifyError) notifyTrainFailed(project.id, project.name, notifyError);
    if (notifyExitFail) notifyTrainFailed(project.id, project.name);
  },
}));

export const selectors = {
  usable: (providers: Record<string, ProviderState>) => Object.values(providers).filter((provider) => provider.connected && effectiveModels(provider).length > 0),
};
