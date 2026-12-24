import { DEFAULT_TRAINER_PROMPT } from '../shared/catalog';
import type {
  DpoPair, HwInfo, Project, ProjectCfg, ProjectType, RagConfig, TeachConfig, TeachPair,
} from '../shared/types';
import type { MethodChoice } from '../shared/catalog';
import { defaultRag, defaultTeach } from './config';

export type FinetuneType = 'lora' | 'qlora' | 'full';

export type NewProjectForm = {
  projectType: ProjectType;
  engine: 'torch' | 'accelerate';
  context: number;
  name: string;
  modelId: string;
  description: string;
  method: MethodChoice;
  finetune: {
    type: FinetuneType;
    base: string;
    rank: number;
    alpha: number;
    epochs: number;
    lr: string;
    batch: number;
    gradientCheckpointing: boolean;
  };
  scratch: { layers: number; hidden: number; heads: number; ctx: number; batch: number; epochs: number };
  distill: {
    batch: number;
    mode: 'local' | 'api';
    teacher: string;
    student: string;
    teacherProviderId: string;
    teacherModel: string;
    topic: string;
    count: number;
    temp: number;
    kl: number;
    epochs: number;
  };
  rag: { base: string; topk: number; size: number };
  persona: { enabled: boolean; dialect: string; traits: string[]; formality: number; humor: number };
  data: string[];
  datasetIds: string[];
  dpoEnabled: boolean;
  dpoPairs: DpoPair[];
  ragEnabled: boolean;
  ragDocs: string[];
  media: {
    folder: string;
    size: number;
    seconds: number;
    flip: boolean;
    epochs: number;
    batch: number;
    lr: string;
  };
  controls: {
    earlyStoppingPatience: number;
    maxCheckpoints: number;
    checkpointSteps: number;
  };
};

export function initialNewProjectForm(projectType: ProjectType = 'text_llm'): NewProjectForm {
  return {
    projectType,
    engine: 'torch', context: 512,
    name: '',
    modelId: '',
    description: '',
    method: 'finetune',
    finetune: { type: 'lora', base: '', rank: 16, alpha: 32, epochs: 3, lr: '2e-4', batch: 4, gradientCheckpointing: false },
    scratch: { layers: 6, hidden: 256, heads: 4, ctx: 256, batch: 8, epochs: 10 },
    distill: { batch: 2, mode: 'local', teacher: '', student: '', teacherProviderId: '', teacherModel: '', topic: '', count: 60, temp: 4, kl: 70, epochs: 2 },
    rag: { base: '', topk: 5, size: 512 },
    persona: { enabled: false, dialect: 'خليجي', traits: ['ودود', 'مختصر'], formality: 35, humor: 60 },
    data: [],
    datasetIds: [],
    dpoEnabled: false,
    dpoPairs: [],
    ragEnabled: false,
    ragDocs: [],
    media: {
      folder: '',
      size: 96,
      seconds: 3,
      flip: false,
      epochs: 8,
      batch: 8,
      lr: '0.001',
    },
    controls: {
      earlyStoppingPatience: 0,
      maxCheckpoints: 3,
      checkpointSteps: 0,
    },
  };
}

export function buildPersonaSystem(persona: NewProjectForm['persona']): string | undefined {
  if (!persona.enabled) return undefined;
  const traits = persona.traits.length ? persona.traits.join('، ') : 'طبيعي';
  return `تحدث بلهجة ${persona.dialect}. الأسلوب: ${traits}. الرسمية ${persona.formality}٪ والدعابة ${persona.humor}٪.`;
}

export function estimateScratch(layers: number, hidden: number, ctx = 256, batch = 8) {
  const params = 12 * layers * hidden * hidden + (ctx + 512) * hidden;
  const format = (value: number) => value >= 1e9 ? `${(value / 1e9).toFixed(2)}B` : `${Math.round(value / 1e6)}M`;
  return {
    params,
    paramsLabel: format(params),
    memoryGB: ((params * 16 + batch * ctx * hidden * layers * 48) / 1024 ** 3).toFixed(params >= 1e9 ? 1 : 2),
    tokensLabel: `${((params * 20) / 1e9).toFixed(1)}B`,
  };
}

export type BuildPayloadResult =
  | { ok: true; cfg: ProjectCfg; rag: RagConfig; shouldRun: boolean; draft: boolean }
  | { ok: false; error: string };

export function buildProjectPayload(
  form: NewProjectForm,
  generatedPairs: Array<{ prompt: string; response: string }> = [],
): BuildPayloadResult {
  const name = form.name.trim();
  if (!name) return { ok: false, error: 'أدخل اسم المشروع أولاً.' };
  const controlFields = {
    ...(form.controls.earlyStoppingPatience > 0 ? { early_stopping_patience: form.controls.earlyStoppingPatience } : {}),
    max_checkpoints: Math.max(1, form.controls.maxCheckpoints || 3),
    ...(form.controls.checkpointSteps > 0 ? { checkpoint_steps: form.controls.checkpointSteps } : {}),
  };
  if (form.projectType === 'image_classification' || form.projectType === 'audio_classification') {
    const kind = form.projectType === 'image_classification' ? 'image' : 'audio';
    const lr = Number.parseFloat(form.media.lr);
    if (!Number.isFinite(lr) || lr <= 0) return { ok: false, error: 'معدل التعلم غير صالح. مثال صحيح: 0.001' };
    const folder = form.media.folder.trim();
    const draft = !folder;
    const cfg: ProjectCfg = {
      method: kind,
      engine: form.engine,
      epochs: Math.max(1, form.media.epochs),
      batch: Math.max(1, form.media.batch),
      size: Math.max(32, form.media.size),
      seconds: Math.max(1, form.media.seconds),
      flip: kind === 'image' ? !!form.media.flip : false,
      lr,
      data: folder ? [folder] : [],
      pairs: [],
      ...controlFields,
    };
    return { ok: true, cfg, rag: defaultRag(), shouldRun: !draft, draft };
  }
  const system = buildPersonaSystem(form.persona);
  const useRag = form.method === 'rag' || form.ragEnabled;
  if (form.method === 'rag' && form.ragDocs.length === 0) {
    return { ok: false, error: 'أضف ملف معرفة واحداً على الأقل لطريقة RAG، أو اختر طريقة تدريب أخرى.' };
  }
  if (form.method !== 'rag' && form.ragEnabled && form.ragDocs.length === 0) {
    return { ok: false, error: 'أضف ملف معرفة واحداً على الأقل لتفعيل RAG، أو أوقف الخيار.' };
  }
  const rag: RagConfig = useRag
    ? {
        docs: [...form.ragDocs],
        k: form.method === 'rag' ? form.rag.topk : Math.max(1, Math.min(20, form.rag.topk)),
        size: form.method === 'rag' ? form.rag.size : Math.max(128, Math.min(4096, form.rag.size)),
      }
    : defaultRag();

  if (form.method === 'finetune') {
    const ft = form.finetune;
    const base = ft.base.trim();
    if (!base) return { ok: false, error: 'حدّد النموذج الأساسي (من Hugging Face أو مجلد محلي).' };
    const lr = Number.parseFloat(ft.lr);
    if (!Number.isFinite(lr) || lr <= 0) return { ok: false, error: 'معدل التعلم غير صالح. مثال صحيح: 2e-4' };
    const dpoPairs = ft.type !== 'full' && form.dpoEnabled
      ? form.dpoPairs.filter((pair) => pair.prompt.trim() && pair.chosen.trim() && pair.rejected.trim())
      : [];
    const draft = form.data.length + form.datasetIds.length === 0;
    const cfg: ProjectCfg = {
      method: ft.type, ctx: form.context, engine: form.engine,
      base,
      data: [...form.data], datasetIds: [...form.datasetIds],
      pairs: dpoPairs.map((pair) => ({ prompt: pair.prompt.trim(), chosen: pair.chosen.trim(), rejected: pair.rejected.trim() })),
      epochs: ft.epochs,
      batch: ft.batch,
      lr,
      rank: ft.rank,
      alpha: ft.alpha,
      gradient_checkpointing: ft.gradientCheckpointing,
      ...controlFields,
      ...controlFields,
      ...(system ? { system } : {}),
    };
    return { ok: true, cfg, rag, shouldRun: !draft, draft };
  }

  if (form.method === 'scratch') {
    const s = form.scratch;
    const draft = form.data.length + form.datasetIds.length === 0;
    let heads = Math.max(1, Math.min(s.heads, s.hidden));
    while (s.hidden % heads !== 0 && heads > 1) heads -= 1;
    const cfg: ProjectCfg = {
      method: 'scratch', engine: form.engine,
      layers: s.layers, hidden: s.hidden, heads, ctx: s.ctx,
      epochs: s.epochs, lr: 3e-4, batch: s.batch,
      data: [...form.data], datasetIds: [...form.datasetIds], pairs: [],
      ...controlFields,
      ...(system ? { system } : {}),
    };
    return { ok: true, cfg, rag, shouldRun: !draft, draft };
  }

  if (form.method === 'rag') {
    const base = form.rag.base.trim();
    if (!base) return { ok: false, error: 'حدّد النموذج الأساسي الذي سيعمل معه RAG.' };
    const cfg: ProjectCfg = {
      method: 'none', base, data: [], pairs: [], epochs: 1, lr: 5e-5,
      ...(system ? { system } : {}),
    };
    return { ok: true, cfg, rag, shouldRun: true, draft: false };
  }

  const dist = form.distill;
  if (dist.mode === 'local') {
    const teacher = dist.teacher.trim();
    const student = dist.student.trim();
    if (!teacher) return { ok: false, error: 'حدّد نموذج المعلّم المحلي.' };
    if (!student) return { ok: false, error: 'حدّد نموذج الطالب المحلي.' };
    if (teacher === student) return { ok: false, error: 'يجب أن يختلف نموذج المعلّم عن نموذج الطالب.' };
    const draft = form.data.length + form.datasetIds.length === 0;
    const cfg: ProjectCfg = {
      method: 'distill', teacher, student, engine: form.engine, ctx: form.context,
      temp: dist.temp, kl: dist.kl / 100, epochs: dist.epochs, lr: 5e-5, batch: dist.batch,
      data: [...form.data], datasetIds: [...form.datasetIds], pairs: [],
      ...controlFields,
      ...(system ? { system } : {}),
    };
    return { ok: true, cfg, rag, shouldRun: !draft, draft };
  }

  const student = dist.student.trim();
  if (!dist.teacherProviderId) return { ok: false, error: 'اختر مزود API لنموذج المعلّم.' };
  if (!dist.teacherModel) return { ok: false, error: 'اختر نموذج المعلّم من قائمة نماذج المزود.' };
  if (!student) return { ok: false, error: 'حدّد النموذج الطالب المحلي.' };
  if (generatedPairs.length === 0 && form.data.length + form.datasetIds.length === 0) {
    return { ok: false, error: 'اكتب موضوع التقطير لتوليد الأمثلة، أو أضف ملف بيانات.' };
  }
  const cfg: ProjectCfg = {
    method: 'lora', base: student, engine: form.engine, ctx: form.context,
    rank: 16, alpha: 32, epochs: dist.epochs, lr: 2e-4, batch: dist.batch,
    teacherApi: dist.teacherProviderId, teacherModel: dist.teacherModel,
    data: [...form.data], datasetIds: [...form.datasetIds],
    pairs: generatedPairs.map((pair) => ({ prompt: pair.prompt, response: pair.response })),
    ...(system ? { system } : {}),
  };
  return { ok: true, cfg, rag, shouldRun: true, draft: false };
}

export function ensureTeach(project: Project): TeachConfig {
  return {
    ...defaultTeach(),
    ...(project.teach || {}),
    pairs: project.teach?.pairs || [],
    sessions: project.teach?.sessions || [],
    runIds: project.teach?.runIds || [],
  };
}

export function isDraft(project: Project): boolean {
  return project.status === 'draft';
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function buildTeachTrainingConfig(
  project: Project,
  teach: TeachConfig,
  pairsToUse: TeachPair[],
): { ok: true; cfg: ProjectCfg; baseCfg: ProjectCfg } | { ok: false; error: string } {
  if (!pairsToUse.length) return { ok: false, error: 'لا توجد أمثلة جديدة للتدريب.' };
  const baseCfg = deepClone(project.cfg0 || (project.cfg as ProjectCfg));
  const cfg: ProjectCfg = deepClone(baseCfg);
  cfg.continuous = false;
  cfg.resume = !!project.hasModel;
  cfg.epochs = teach.epochs;
  cfg.pairs = (teach.mode === 1 ? baseCfg.pairs : []).concat(pairsToUse.map((pair) => ({ prompt: pair.q, response: pair.a })));
  cfg.data = teach.mode === 1 ? baseCfg.data : [];
  cfg.datasetIds = teach.mode === 1 ? baseCfg.datasetIds : [];
  cfg.skipPrevious = false;
  if (cfg.method === 'none' || cfg.method === 'dpo') {
    Object.assign(cfg, { method: 'lora', rank: cfg.rank || 16, alpha: cfg.alpha || 32, lr: cfg.lr || 2e-4 });
  }
  if (!cfg.base && cfg.method !== 'scratch') {
    return { ok: false, error: 'هذا المشروع بلا نموذج أساسي محدد.' };
  }
  return { ok: true, cfg, baseCfg };
}

export function selectionForTraining(teach: TeachConfig): TeachPair[] {
  return teach.mode === 1 ? teach.pairs : teach.pairs.filter((pair) => !pair.trained);
}

export function progressPercent(project: Pick<Project, 'step' | 'total' | 'status'>): number {
  if (project.total > 0) return Math.max(0, Math.min(100, Math.round((project.step * 100) / project.total)));
  return project.status === 'ready' ? 100 : 0;
}

export function latestLoss(project: Pick<Project, 'loss'>): number | null {
  return project.loss.length ? project.loss[project.loss.length - 1] : null;
}

export { DEFAULT_TRAINER_PROMPT };

export const profiles = {
  light: { ctx: 512, batch: 1, rank: 8, hidden: 128, layers: 4, heads: 4 },
  medium: { ctx: 2048, batch: 2, rank: 16, hidden: 256, layers: 6, heads: 4 },
  high: { ctx: 4096, batch: 4, rank: 32, hidden: 512, layers: 8, heads: 8 },
} as const;

export type Profile = keyof typeof profiles;

export function deviceProfile(hw: Pick<HwInfo, 'device' | 'gpu' | 'free'>): Profile {
  const cuda = hw.device === 'cuda' && hw.gpu;
  const gib = (cuda ? cuda.vram : hw.free) / 1024 ** 3;
  if (cuda && gib >= 24) return 'high';
  return gib >= (cuda ? 10 : 16) ? 'medium' : 'light';
}

export function applyProfile(form: NewProjectForm, key: Profile): NewProjectForm {
  const { ctx, batch, rank, hidden, layers, heads } = profiles[key];
  if (form.method === 'scratch') return { ...form, scratch: { ...form.scratch, ctx, batch, hidden, layers, heads } };
  if (form.method === 'distill') return { ...form, context: ctx, distill: { ...form.distill, batch: Math.max(1, batch / 2) } };
  if (form.method === 'rag') return { ...form, rag: { ...form.rag, size: Math.min(ctx, 2048), topk: batch * 2 } };
  return { ...form, context: ctx, finetune: { ...form.finetune, batch, rank, alpha: rank * 2, gradientCheckpointing: key !== 'high' } };
}
