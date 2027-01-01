import { maskKey } from '../shared/utils';
import { assignMissingModelIds } from './modelIds';
import { isLogoData } from './logo';
import {
  DEFAULT_TRAINER_PROMPT, PROVIDER_BY_ID, PROVIDER_CATALOG, projectCategoryOf, resolveProjectType,
} from '../shared/catalog';
import type {
  AppConfig, DatasetReport, Project, ProjectCfg, ProviderCategory, ProviderState, RagConfig, Settings,
  TeachConfig, TeachPair, TeachSession,
} from '../shared/types';

export function makeCustomId(): string {
  return `custom:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function baseProviderState(id: string): ProviderState {
  const meta = PROVIDER_BY_ID[id];
  if (!meta) {
    return {
      id, name: id, category: 'custom', custom: true, baseUrl: '', models: [], manualModels: [],
      selectedModel: '', selectedModels: [], connected: false, verified: false, hasKey: false, keyHint: '', description: 'مزود مخصص متوافق مع OpenAI',
    };
  }
  return {
    id: meta.id, name: meta.name, category: meta.category, baseUrl: meta.baseUrl, models: [], manualModels: [],
    selectedModel: '', selectedModels: [], connected: false, verified: false, hasKey: false, keyHint: '', description: meta.description,
  };
}

export function freshProviders(): Record<string, ProviderState> {
  return Object.fromEntries(PROVIDER_CATALOG.map((item) => [item.id, baseProviderState(item.id)]));
}

export function defaultTeach(): TeachConfig {
  return {
    providerId: '', model: '', prompt: DEFAULT_TRAINER_PROMPT, template: 'friendly',
    pairs: [], sessions: [], mode: 0, epochs: 2, runIds: [],
  };
}

export function defaultRag(): RagConfig {
  return { docs: [], k: 5, size: 512 };
}

function normalizeModelList(value: unknown): ProviderState['models'] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: ProviderState['models'] = [];
  for (const item of value) {
    if (typeof item === 'string' && item.trim()) {
      if (!seen.has(item.trim())) { seen.add(item.trim()); out.push({ id: item.trim() }); }
    } else if (item && typeof item === 'object') {
      const raw = item as Record<string, unknown>;
      const id = String(raw.id || '').trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        ...(typeof raw.name === 'string' && raw.name ? { name: raw.name } : {}),
        ...(typeof raw.contextLength === 'number' ? { contextLength: raw.contextLength } : {}),
        ...(typeof raw.created === 'number' ? { created: raw.created } : {}),
      });
    }
  }
  return out;
}

function fixProvider(saved: Partial<ProviderState> & Record<string, any>, secretNames: string[]): ProviderState {
  const id = String(saved.id || '');
  const base = baseProviderState(id);
  const custom = !!saved.custom || !PROVIDER_BY_ID[id] || saved.category === 'custom';
  const rawSelected = Array.isArray(saved.selectedModels)
    ? saved.selectedModels.map((item) => String(item || '').trim()).filter(Boolean)
    : [];
  const selectedModels = [...new Set(rawSelected)];
  const legacySelected = String(saved.selectedModel || '').trim();
  if (legacySelected) {
    const at = selectedModels.indexOf(legacySelected);
    if (at === -1) selectedModels.unshift(legacySelected);
    else if (at > 0) { selectedModels.splice(at, 1); selectedModels.unshift(legacySelected); }
  }
  const state: ProviderState = {
    ...base,
    description: typeof saved.description === 'string' ? saved.description : base.description,
    id,
    name: String(saved.name || base.name || id),
    category: (saved.category as ProviderCategory) || (custom ? 'custom' : base.category),
    custom,
    baseUrl: typeof saved.baseUrl === 'string' ? saved.baseUrl : base.baseUrl,
    models: normalizeModelList(saved.models),
    manualModels: Array.isArray(saved.manualModels) ? [...new Set(saved.manualModels.map(String).filter(Boolean))] : [],
    selectedModel: selectedModels[0] || '',
    selectedModels,
    connected: !!saved.connected,
    verified: !!saved.verified,
    hasKey: secretNames.includes(id),
    keyHint: typeof saved.keyHint === 'string' ? maskKey(saved.keyHint) : '',
    lastError: typeof saved.lastError === 'string' ? saved.lastError : undefined,
    lastSync: typeof saved.lastSync === 'number' ? saved.lastSync : undefined,
  };
  const meta = PROVIDER_BY_ID[id];
  const requiresKey = meta ? meta.needsKey : false;
  if (requiresKey && !state.hasKey) {
    state.connected = false;
    state.verified = false;
  }
  return state;
}

function fixRag(raw: any): RagConfig {
  const rag = defaultRag();
  if (!raw || typeof raw !== 'object') return rag;
  if (Array.isArray(raw.docs)) rag.docs = raw.docs.map(String).filter(Boolean);
  if (Number.isFinite(Number(raw.k))) rag.k = Math.max(1, Math.min(20, Number(raw.k)));
  if (Number.isFinite(Number(raw.size))) rag.size = Math.max(128, Math.min(4096, Number(raw.size)));
  return rag;
}

function fixCfg(raw: any): ProjectCfg {
  const cfg: ProjectCfg = raw && typeof raw === 'object' ? { ...raw } : { method: 'lora' };
  cfg.method = String(cfg.method || 'lora');
  cfg.data = Array.isArray(cfg.data) ? cfg.data.map(String) : [];
  cfg.pairs = Array.isArray(cfg.pairs) ? cfg.pairs.filter((item: unknown) => item && typeof item === 'object') as Array<Record<string, unknown>> : [];
  if (cfg.datasetIds !== undefined) cfg.datasetIds = Array.isArray(cfg.datasetIds) ? cfg.datasetIds.filter((id) => /^ds-[a-f0-9]{12}$/.test(String(id))) : [];
  return cfg;
}

function fixPairs(value: unknown): TeachPair[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item) => item && typeof item === 'object').map((raw: any) => ({
    id: String(raw.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`),
    q: String(raw.q ?? raw.prompt ?? ''),
    a: String(raw.a ?? raw.response ?? ''),
    s: Number(raw.s ?? 0),
    t: Number(raw.t ?? Date.now()),
    trained: !!raw.trained,
    ...(raw.source === 'self' || raw.source === 'chat' || raw.source === 'file' ? { source: raw.source } : {}),
  })).filter((pair) => pair.q && pair.a);
}

function fixSessions(value: unknown, pairs: TeachPair[]): TeachSession[] {
  if (Array.isArray(value)) {
    return value.filter((item) => item && typeof item === 'object').map((raw: any) => ({ id: Number(raw.id) || 0, t: Number(raw.t) || Date.now(), n: Number(raw.n) || 0 }));
  }
  const sessions = new Map<number, TeachSession>();
  pairs.forEach((pair) => {
    const existing = sessions.get(pair.s);
    if (existing) existing.n += 1;
    else sessions.set(pair.s, { id: pair.s, t: pair.t, n: 1 });
  });
  return [...sessions.values()];
}

function fixTeach(raw: any, legacyPv: Record<string, any> | null, providers: Record<string, ProviderState>): TeachConfig {
  const base = defaultTeach();
  if (!raw || typeof raw !== 'object') return base;
  const isV2 = typeof raw.providerId === 'string';
  let providerId = isV2 ? raw.providerId : '';
  let model = isV2 ? String(raw.model || '') : '';
  if (!isV2) {
    const legacyProvider = typeof raw.model === 'string' ? raw.model.trim() : '';
    if (legacyProvider) {
      providerId = legacyProvider;
      const saved = legacyPv && legacyPv[legacyProvider];
      model = (saved && typeof saved.id === 'string' && saved.id) || '';
    }
  }
  if (providerId && !providers[providerId]) {
    providerId = '';
    model = '';
  }
  const pairs = fixPairs(raw.pairs);
  return {
    providerId,
    model,
    prompt: typeof raw.prompt === 'string' && raw.prompt.trim() ? raw.prompt : base.prompt,
    template: typeof raw.template === 'string' ? raw.template : undefined,
    pairs,
    sessions: fixSessions(raw.sessions, pairs),
    mode: raw.mode === 1 ? 1 : 0,
    epochs: Number.isFinite(Number(raw.epochs)) ? Math.max(1, Math.min(100, Number(raw.epochs))) : 2,
    runIds: Array.isArray(raw.runIds) ? raw.runIds.map(String) : [],
  };
}

function fixProject(raw: any, index: number, providers: Record<string, ProviderState>, legacyPv: Record<string, any> | null): Project {
  const now = Date.now();
  const rawStatus = String(raw.status || 'draft');
  const status = ['training', 'queued'].includes(rawStatus) ? 'stopped' : rawStatus;
  const method = String(raw.method || (raw.cfg && raw.cfg.method) || 'lora');
  const cfg = fixCfg(raw.cfg);
  const projectType = resolveProjectType({ projectType: raw.projectType, method });
  const category = projectCategoryOf({ projectType, category: raw.category, method });
  const modalities = Array.isArray(raw.modalities) && raw.modalities.length
    ? raw.modalities.filter((m: unknown) => m === 'text' || m === 'image' || m === 'audio')
    : [category === 'image' ? 'image' : category === 'audio' ? 'audio' : 'text'];
  const created = Number(raw.created) || now - index * 60_000;
  const project: Project = {
    avatar: isLogoData(raw.avatar) ? raw.avatar : undefined,
    birthday: typeof raw.birthday === 'string' ? raw.birthday : undefined,
    modelId: typeof raw.modelId === 'string' ? raw.modelId.trim() : '',
    id: String(raw.id || `p${created.toString(36)}${index}`),
    name: String(raw.name || 'مشروع بدون اسم'),
    description: typeof raw.description === 'string' ? raw.description : '',
    projectType,
    category,
    modalities,
    method,
    cfg,
    ...(raw.cfg0 && typeof raw.cfg0 === 'object' ? { cfg0: fixCfg(raw.cfg0) } : {}),
    status: status as Project['status'],
    step: Number(raw.step) || 0,
    total: Number(raw.total) || 0,
    phase: String(raw.phase || ''),
    loss: Array.isArray(raw.loss) ? raw.loss.map(Number).filter(Number.isFinite) : [],
    log: Array.isArray(raw.log) ? raw.log.map(String) : [],
    ev: raw.ev && Number.isFinite(Number(raw.ev.loss)) ? {
      loss: Number(raw.ev.loss),
      ppl: Number(raw.ev.ppl) || 0,
      ...(typeof raw.ev.accuracy === 'number' ? { accuracy: raw.ev.accuracy } : {}),
      ...(typeof raw.ev.precision === 'number' ? { precision: raw.ev.precision } : {}),
      ...(typeof raw.ev.recall === 'number' ? { recall: raw.ev.recall } : {}),
      ...(typeof raw.ev.f1 === 'number' ? { f1: raw.ev.f1 } : {}),
      ...(Array.isArray(raw.ev.per_class) ? { per_class: raw.ev.per_class } : {}),
      ...(Array.isArray(raw.ev.confusion_matrix) ? { confusion_matrix: raw.ev.confusion_matrix } : {}),
      ...(Array.isArray(raw.ev.labels) ? { labels: raw.ev.labels } : {}),
    } : null,
    out: typeof raw.out === 'string' ? raw.out : null,
    ...(raw.metrics && typeof raw.metrics === 'object' ? { metrics: raw.metrics } : {}),
    ...(typeof raw.dir === 'string' ? { dir: raw.dir } : {}),
    rag: fixRag(raw.rag),
    teach: fixTeach(raw.teach, legacyPv, providers),
    testedAt: status==='ready' && Number.isFinite(raw.testedAt) && raw.testedAt>0 ? raw.testedAt : undefined,
    modelRevision: Number.isSafeInteger(raw.modelRevision) ? raw.modelRevision : 0,
    hasModel: raw.hasModel == null ? status === 'ready' && method !== 'none' : !!raw.hasModel,
    created,
    updated: Number(raw.updated) || created,
  };
  return project;
}

function fixDataset(raw: any): DatasetReport | null {
  if (!raw || typeof raw !== 'object' || !raw.path) return null;
  return {
    name: String(raw.name || String(raw.path).split(/[\\/]/).pop() || 'ملف'),
    path: String(raw.path),
    engine: raw.engine ? String(raw.engine) : undefined,
    rows: Number(raw.rows) || 0,
    invalid: Number(raw.invalid) || 0,
    empty: Number(raw.empty) || 0,
    duplicates: Number(raw.duplicates) || 0,
    quality: Number(raw.quality) || 0,
    firstError: raw.firstError ? String(raw.firstError) : null,
  };
}

function fixSettings(raw: any): Settings {
  const out: Settings = raw && typeof raw === 'object' ? { ...raw } : {};
  for (const name of Object.keys(out)) {
    if (/^(?:api[_-]?key|password|secret|token|hf[_-]?token|access[_-]?token)$/i.test(name)) {
      delete (out as Record<string, unknown>)[name];
    }
  }
  if (!isLogoData(out.logo)) {
    delete out.logo;
    delete out.logoName;
  } else if (typeof out.logoName !== 'string') {
    delete out.logoName;
  }
  return out;
}

function slugify(value: string): string {
  return value.trim().replace(/[^\w\u0600-\u06FF]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28) || 'provider';
}

export function normalizeConfig(raw: unknown, secretNames: string[]): AppConfig {
  const data = raw && typeof raw === 'object' ? raw as Record<string, any> : {};
  const secrets = new Set(secretNames);

  if (data.version === 2) {
    const providers: Record<string, ProviderState> = freshProviders();
    if (data.providers && typeof data.providers === 'object') {
      for (const [id, saved] of Object.entries(data.providers as Record<string, any>)) {
        if (!saved || typeof saved !== 'object') continue;
        providers[id] = fixProvider({ ...saved, id }, secretNames);
      }
    }
    const projects = (Array.isArray(data.projects) ? data.projects : []).map((item: any, index: number) => fixProject(item, index, providers, null));
    const datasets = (Array.isArray(data.datasets) ? data.datasets : []).map(fixDataset).filter(Boolean) as DatasetReport[];
    return {
      version: 2,
      settings: fixSettings(data.settings),
      providers,
      projects: assignMissingModelIds(projects),
      datasets,
      chatTrainingProjectId: typeof data.chatTrainingProjectId === 'string' ? data.chatTrainingProjectId : undefined,
      defaultProviderId: typeof data.defaultProviderId === 'string' ? data.defaultProviderId : undefined,
    };
  }

  const providers = freshProviders();
  const legacyPv: Record<string, any> = data.PV && typeof data.PV === 'object' ? data.PV : {};
  const customIdByName = new Map<string, string>();

  for (const entry of Array.isArray(data.CU) ? data.CU : []) {
    if (!Array.isArray(entry) || !entry[0]) continue;
    const name = String(entry[0]).trim();
    const description = String(entry[2] || '');
    const baseUrl = description.includes(' · ') ? description.split(' · ').slice(1).join(' · ').trim() : '';
    let id = name;
    if (PROVIDER_BY_ID[id] || providers[id]) {
      id = `custom:${slugify(name)}-${Object.keys(providers).length}`;
    }
    customIdByName.set(name, id);
    providers[id] = {
      ...baseProviderState(id), id, name, category: 'custom', custom: true, baseUrl,
      description: 'مزود مخصص متوافق مع OpenAI', connected: false, verified: false,
    };
  }

  for (const [name, value] of Object.entries(legacyPv)) {
    if (!value || typeof value !== 'object') continue;
    const saved = value as Record<string, any>;
    const modelId = typeof saved.id === 'string' ? saved.id.trim() : '';
    const hint = typeof saved.k === 'string' ? saved.k : '';
    let id = name;
    if (!PROVIDER_BY_ID[id] && !providers[id]) {
      id = customIdByName.get(name) || (secrets.has(name) ? name : `custom:${slugify(name)}`);
      if (!providers[id]) {
        providers[id] = {
          ...baseProviderState(id), id, name, category: 'custom', custom: true, baseUrl: '',
          description: 'مزود مخصص متوافق مع OpenAI',
        };
      }
    }
    const current = providers[id] || baseProviderState(id);
    providers[id] = {
      ...current,
      connected: true,
      verified: false,
      hasKey: secrets.has(id) || secrets.has(name),
      keyHint: maskKey(hint),
      selectedModel: modelId,
      selectedModels: modelId ? [modelId] : [],
      models: modelId ? [{ id: modelId }] : [],
    };
  }

  const projects = (Array.isArray(data.PROJ) ? data.PROJ : []).map((item: any, index: number) => fixProject(item, index, providers, legacyPv));
  const datasets = (Array.isArray(data.DS) ? data.DS : []).map(fixDataset).filter(Boolean) as DatasetReport[];
  const settings: Settings = fixSettings(data.SV);
  return { version: 2, settings, providers, projects: assignMissingModelIds(projects), datasets };
}

export function serializeConfig(state: {
  settings: Settings;
  providers: Record<string, ProviderState>;
  projects: Project[];
  datasets: DatasetReport[];
  chatTrainingProjectId?: string;
}): AppConfig {
  return {
    version: 2,
    settings: state.settings,
    providers: state.providers,
    projects: state.projects.map((project) => ({ ...project, stop: undefined, metrics: project.metrics ? { ...project.metrics, sample: undefined } : undefined })),
    datasets: state.datasets,
    chatTrainingProjectId: state.chatTrainingProjectId,
  };
}
