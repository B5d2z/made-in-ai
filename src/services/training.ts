import { DEFAULT_TRAINER_PROMPT, IMAGE_ARCH_CARDS } from '../shared/catalog';
import type {
  AudioArch, AudioAugConfig, AudioPreprocessConfig, DpoPair, HwInfo, ImageArch, ImageAugConfig,
  MediaInitMode, MediaLossFn, MediaOptimizer, Project, ProjectCfg, ScratchOptions, ProjectType, RagConfig, TeachConfig, TeachPair,
} from '../shared/types';
import type { MethodChoice } from '../shared/catalog';
import { defaultRag, defaultTeach } from './config';

export type FinetuneType = 'lora' | 'qlora' | 'full';

export function defaultImageAug(): ImageAugConfig {
  return {
    hFlip: true,
    vFlip: false,
    rotate: 10,
    crop: 0,
    brightness: 15,
    contrast: 15,
    resizeJitter: 0,
    noise: 0,
  };
}

export function defaultAudioAug(): AudioAugConfig {
  return {
    speed: 0,
    pitch: 0,
    noise: 10,
    gain: 15,
    timeShift: 15,
  };
}

export function defaultAudioPreprocess(): AudioPreprocessConfig {
  return {
    denoise: false,
    normalize: true,
    splitLong: false,
  };
}

export function isPretrainedArch(arch: string): boolean {
  return !!IMAGE_ARCH_CARDS.find((card) => card.id === arch && card.pretrained);
}

export function validateSplitRatios(valSplit: number, testSplit: number): { train: number; val: number; test: number; valid: boolean } {
  const val = Math.max(0, Math.min(40, Math.round(valSplit)));
  const test = Math.max(0, Math.min(40, Math.round(testSplit)));
  const train = 100 - val - test;
  return { train, val, test, valid: train >= 40 && val >= 0 && test >= 0 };
}

export function encodeMonoWavBase64(samples: Float32Array, sampleRate: number): string {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);
  let offset = 44;
  for (let i = 0; i < numSamples; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  const bytes = new Uint8Array(buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return 'data:audio/wav;base64,' + btoa(bin);
}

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
  scratch: ScratchOptions & { layers: number; hidden: number; heads: number; ctx: number; batch: number; epochs: number };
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
  rl: {
    algo: 'grpo' | 'ppo';
    baseKind: 'hf' | 'scratch';
    base: string;
    rewardModel: string;
    epochs: number;
    lr: string;
    groupSize: number;
    maxNew: number;
    temperature: number;
    kl: number;
    lora: boolean;
    rank: number;
    alpha: number;
    ruleLength: boolean;
    minLen: number;
    maxLen: number;
    ruleKeyword: string;
    ruleRegex: string;
    ruleExact: string;
    rulePrefix: string;
    ruleSuffix: string;
  };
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
    imageArch: ImageArch;
    audioArch: AudioArch;
    initMode: MediaInitMode;
    localWeights: string;
    imageChannels: 1 | 3;
    audioChannels: 1 | 2;
    classNames: string[];
    optimizer: MediaOptimizer;
    lossFn: MediaLossFn;
    valSplit: number;
    testSplit: number;
    mixedPrecision: boolean;
    gradAccum: number;
    skipDuplicates: boolean;
    imageAug: ImageAugConfig;
    audioTask: string;
    sampleRate: number;
    minDuration: number;
    maxDuration: number;
    language: string;
    dialect: string;
    audioPreprocess: AudioPreprocessConfig;
    audioAug: AudioAugConfig;
    detectArch: string;
    detectFormat: string;
    conf: number;
    iou: number;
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
    scratch: { performance:'balanced', encoding:'bpe', layers: 6, hidden: 256, heads: 4, ctx: 256, batch: 8, epochs: 10 },
    distill: { batch: 2, mode: 'local', teacher: '', student: '', teacherProviderId: '', teacherModel: '', topic: '', count: 60, temp: 4, kl: 70, epochs: 2 },
    rag: { base: '', topk: 5, size: 512 },
    rl: {
      algo: 'grpo', baseKind: 'hf', base: '', rewardModel: '', epochs: 1, lr: '1e-5', groupSize: 4, maxNew: 32,
      temperature: 0.8, kl: 0.05, lora: true, rank: 8, alpha: 16, ruleLength: true, minLen: 8, maxLen: 240,
      ruleKeyword: '', ruleRegex: '', ruleExact: '', rulePrefix: '', ruleSuffix: '',
    },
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
      seconds: 4,
      flip: true,
      epochs: 12,
      batch: 8,
      lr: '0.001',
      imageArch: 'resnet_small',
      audioArch: 'audio_cnn',
      initMode: 'scratch',
      localWeights: '',
      imageChannels: 3,
      audioChannels: 1,
      classNames: [],
      optimizer: 'adamw',
      lossFn: 'cross_entropy',
      valSplit: 15,
      testSplit: 15,
      mixedPrecision: false,
      gradAccum: 1,
      skipDuplicates: true,
      imageAug: defaultImageAug(),
      audioTask: 'sound_classification',
      sampleRate: 16000,
      minDuration: 0.3,
      maxDuration: 4,
      language: 'ar',
      dialect: 'عام',
      audioPreprocess: defaultAudioPreprocess(),
      audioAug: defaultAudioAug(),
      detectArch: 'tinydet',
      detectFormat: 'native',
      conf: 0.25,
      iou: 0.45,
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

export function estimateScratch(layers: number, hidden: number, ctx = 256, batch = 8, vocab = 256) {
  const params = 12 * layers * hidden * hidden + (ctx + 2*vocab) * hidden;
  const format = (value: number) => value >= 1e9 ? `${(value / 1e9).toFixed(2)}B` : `${Math.round(value / 1e6)}M`;
  return {
    params,
    paramsLabel: format(params),
    memoryGB: ((params * 16 + batch * ctx * (hidden * layers * 48 + (vocab>256?vocab*12:0))) / 1024 ** 3).toFixed(params >= 1e9 ? 1 : 2),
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
  if (form.projectType === 'object_detection') {
    const lr = Number.parseFloat(form.media.lr);
    if (!Number.isFinite(lr) || lr <= 0) return { ok: false, error: 'معدل التعلم غير صالح. مثال صحيح: 0.001' };
    const split = validateSplitRatios(form.media.valSplit, form.media.testSplit);
    if (!split.valid) return { ok: false, error: 'نسبة التدريب يجب أن لا تقل عن 40٪ من البيانات.' };
    const folder = form.media.folder.trim();
    const draft = !folder;
    const cfg: ProjectCfg = {
      method: 'detect',
      engine: form.engine,
      arch: form.media.detectArch || 'tinydet',
      init_mode: form.media.initMode,
      detect_format: form.media.detectFormat || 'native',
      epochs: Math.max(1, form.media.epochs),
      batch: Math.max(1, form.media.batch),
      size: Math.max(64, form.media.size),
      lr,
      val_split: split.val,
      test_split: split.test,
      conf: form.media.conf,
      iou: form.media.iou,
      ...(form.media.classNames.length ? { class_names: [...form.media.classNames] } : {}),
      data: folder ? [folder] : [],
      pairs: [],
      ...controlFields,
    };
    return { ok: true, cfg, rag: defaultRag(), shouldRun: !draft, draft };
  }
  if (form.projectType === 'image_classification' || form.projectType === 'audio_classification') {
    const isImg = form.projectType === 'image_classification';
    const kind = isImg ? 'image' : 'audio';
    const lr = Number.parseFloat(form.media.lr);
    if (!Number.isFinite(lr) || lr <= 0) return { ok: false, error: 'معدل التعلم غير صالح. مثال صحيح: 0.001' };
    const split = validateSplitRatios(form.media.valSplit, form.media.testSplit);
    if (!split.valid) return { ok: false, error: 'نسبة التدريب يجب أن لا تقل عن 40٪ من البيانات.' };
    const effectiveMaxDur = form.media.seconds !== 4 && form.media.maxDuration === 4 ? form.media.seconds : form.media.maxDuration;
    if (!isImg && form.media.minDuration >= effectiveMaxDur) {
      return { ok: false, error: 'الحد الأدنى لمدة التسجيل يجب أن يكون أصغر من الحد الأقصى.' };
    }
    if (form.media.initMode === 'local' && !form.media.localWeights.trim()) {
      return { ok: false, error: 'اختر ملف أوزان محلي (.pt) أو بدّل طريقة التهيئة إلى التدريب من الصفر.' };
    }
    const folder = form.media.folder.trim();
    const draft = !folder;
    const arch = isImg ? form.media.imageArch : form.media.audioArch;
    const initMode = isImg && form.media.initMode === 'pretrained' && !isPretrainedArch(arch)
      ? 'scratch'
      : form.media.initMode;
    const imgAug: ImageAugConfig = {
      ...form.media.imageAug,
      hFlip: form.media.imageAug.hFlip || form.media.flip,
    };
    const cfg: ProjectCfg = {
      method: kind,
      engine: form.engine,
      arch,
      init_mode: initMode,
      ...(initMode === 'local' && form.media.localWeights.trim() ? { local_weights: form.media.localWeights.trim() } : {}),
      epochs: Math.max(1, form.media.epochs),
      batch: Math.max(1, form.media.batch),
      size: Math.max(32, form.media.size),
      channels: isImg ? form.media.imageChannels : form.media.audioChannels,
      optimizer: form.media.optimizer,
      loss_fn: form.media.lossFn,
      val_split: split.val,
      test_split: split.test,
      mixed_precision: !!form.media.mixedPrecision,
      grad_accum: Math.max(1, Math.min(16, form.media.gradAccum || 1)),
      skip_duplicates: !!form.media.skipDuplicates,
      ...(form.media.classNames.length >= 2 ? { class_names: [...form.media.classNames] } : {}),
      ...(isImg
        ? {
            flip: !!imgAug.hFlip,
            image_aug: imgAug,
          }
        : {
            audio_task: form.media.audioTask,
            sample_rate: form.media.sampleRate,
            min_duration: form.media.minDuration,
            max_duration: effectiveMaxDur,
            seconds: Math.max(1, Math.round(effectiveMaxDur)),
            language: form.media.language,
            ...(form.media.language === 'ar' ? { dialect: form.media.dialect } : {}),
            audio_preprocess: { ...form.media.audioPreprocess },
            audio_aug: { ...form.media.audioAug },
            flip: false,
          }),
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
      performance:s.performance,fp16:s.fp16,encoding:s.encoding,
      layers: s.layers, hidden: s.hidden, heads, ctx: s.ctx,
      epochs: s.epochs, lr: 3e-4, batch: s.batch,
      data: [...form.data], datasetIds: [...form.datasetIds], pairs: [],
      ...controlFields,
      ...(system ? { system } : {}),
    };
    return { ok: true, cfg, rag, shouldRun: !draft, draft };
  }

  if (form.method === 'rl') {
    const rl = form.rl;
    const base = rl.base.trim();
    if (!base) return { ok: false, error: 'حدّد النموذج المدرَّب الذي سيُحسَّن بالتعلم المعزز.' };
    const lr = Number.parseFloat(rl.lr);
    if (!Number.isFinite(lr) || lr <= 0) return { ok: false, error: 'معدل التعلم غير صالح. مثال صحيح: 1e-5' };
    const rules: Array<Record<string, unknown>> = [];
    if (rl.ruleLength) rules.push({ type: 'length', min: rl.minLen, max: rl.maxLen, weight: 1 });
    if (rl.ruleKeyword.trim()) rules.push({ type: 'keyword', value: rl.ruleKeyword.trim(), weight: 1 });
    if (rl.ruleRegex.trim()) rules.push({ type: 'regex', value: rl.ruleRegex.trim(), weight: 1 });
    if (rl.ruleExact.trim()) rules.push({ type: 'exact', value: rl.ruleExact.trim(), weight: 1 });
    if (rl.rulePrefix.trim() || rl.ruleSuffix.trim()) rules.push({ type: 'format', prefix: rl.rulePrefix.trim(), suffix: rl.ruleSuffix.trim(), weight: 1 });
    const pairs = form.dpoEnabled
      ? form.dpoPairs.filter((pair) => pair.prompt.trim() && pair.chosen.trim() && pair.rejected.trim())
      : [];
    if (!rules.length && !pairs.length && !rl.rewardModel.trim()) {
      return { ok: false, error: 'فعّل مكافأة قاعدة واحدة على الأقل، أو أضف أزواج تفضيل، أو حدّد نموذج مكافأة.' };
    }
    const draft = form.data.length + form.datasetIds.length === 0 && pairs.length === 0;
    const cfg: ProjectCfg = {
      method: 'rl', engine: form.engine, ctx: form.context,
      rl_algo: rl.algo, rl_base: rl.baseKind, base,
      reward_model: rl.rewardModel.trim(), reward_rules: rules,
      epochs: rl.epochs, batch: rl.groupSize, lr, group_size: rl.groupSize, max_new: rl.maxNew,
      temperature: rl.temperature, kl: rl.kl, lora: rl.baseKind === 'hf' ? rl.lora : false,
      rank: rl.rank, alpha: rl.alpha,
      data: [...form.data], datasetIds: [...form.datasetIds],
      pairs: pairs.map((pair) => ({ prompt: pair.prompt.trim(), chosen: pair.chosen.trim(), rejected: pair.rejected.trim() })),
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
    ...controlFields,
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
  if (cfg.method === 'none') {
    cfg.method = 'lora';
    cfg.rank = 16;
    cfg.alpha = 32;
    cfg.lr = 2e-4;
    cfg.batch = 2;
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
