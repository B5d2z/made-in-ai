export type TrainingMethod = 'scratch' | 'lora' | 'qlora' | 'full' | 'distill' | 'dpo' | 'rl' | 'none' | 'image' | 'audio' | 'detect';

export type ProjectCategory = 'text' | 'image' | 'audio' | 'multimodal';

export type ProjectType =
  | 'text_llm'
  | 'image_classification'
  | 'audio_classification'
  | 'object_detection';

export type Modality = 'text' | 'image' | 'audio';

export type ImageArch =
  | 'tiny_cnn'
  | 'resnet_small'
  | 'mobilenet_small'
  | 'resnet18'
  | 'mobilenet_v3_small'
  | 'efficientnet_b0';

export type AudioArch =
  | 'audio_cnn'
  | 'audio_resnet'
  | 'audio_crnn'
  | 'audio_cnn1d';

export type MediaInitMode = 'scratch' | 'pretrained' | 'local';
export type MediaOptimizer = 'adamw' | 'adam' | 'sgd';
export type MediaLossFn = 'cross_entropy' | 'label_smoothing' | 'focal';

export type ImageAugConfig = {
  hFlip: boolean;
  vFlip: boolean;
  rotate: number;
  crop: number;
  brightness: number;
  contrast: number;
  resizeJitter: number;
  noise: number;
};

export type AudioAugConfig = {
  speed: number;
  pitch: number;
  noise: number;
  gain: number;
  timeShift: number;
};

export type AudioPreprocessConfig = {
  denoise: boolean;
  normalize: boolean;
  splitLong: boolean;
};

export type PerClassMetric = {
  label: string;
  precision: number;
  recall: number;
  f1: number;
  support: number;
};

export type ClassificationEvalReport = {
  accuracy: number;
  precision: number;
  recall: number;
  f1: number;
  per_class: PerClassMetric[];
  confusion_matrix: number[][];
  labels: string[];
};

export type MediaCapabilities = {
  torchvision: boolean;
  ffmpeg: boolean;
  cuda: boolean;
  image_formats: string[];
  audio_formats: string[];
};

export type ImageDatasetInspection = {
  folder: string;
  classes: Array<{
    name: string;
    count: number;
    total: number;
    previews: Array<{ file: string; name: string; width: number; height: number; dataUrl: string }>;
    samples: string[];
  }>;
  totalFiles: number;
  validFiles: number;
  corrupted: Array<{ file: string; class: string; error: string }>;
  duplicates: Array<{ file: string; duplicateOf: string; class: string }>;
  totalBytes: number;
  minSize: [number, number] | null;
  maxSize: [number, number] | null;
};

export type AudioDatasetInspection = {
  folder: string;
  classes: Array<{
    name: string;
    count: number;
    total: number;
    durationSec: number;
    samples: Array<{ file: string; name: string; duration: number; sampleRate: number; isSilent: boolean }>;
  }>;
  totalFiles: number;
  validFiles: number;
  corrupted: Array<{ file: string; class: string; error: string }>;
  silent: Array<{ file: string; class: string; duration: number; rms: number }>;
  duplicates: Array<{ file: string; duplicateOf: string; class: string }>;
  totalBytes: number;
  totalDurationSec: number;
  minDuration: number;
  maxDuration: number;
  avgDuration: number;
  tooShort: number;
  tooLong: number;
  supportedFormats: string[];
  ffmpegAvailable: boolean;
};

export type ImageAugPreview = {
  original: string;
  augmented: string;
  size: number;
  channels: number;
};

export type AudioSampleInspection = {
  file: string;
  name: string;
  origSampleRate: number;
  sampleRate: number;
  channels: number;
  duration: number;
  rms: number;
  peak: number;
  isSilent: boolean;
  waveform: number[];
  spectrogram: string;
  audioUrl: string;
  processed?: {
    waveform: number[];
    spectrogram: string;
    audioUrl: string;
    duration: number;
  };
};

export type ProjectStatus = 'draft' | 'queued' | 'training' | 'ready' | 'failed' | 'stopped';

export type DpoPair = { prompt: string; chosen: string; rejected: string };

export type RagConfig = { docs: string[]; k: number; size: number };

export type TeachPair = {
  id: string;
  q: string;
  a: string;
  s: number;
  t: number;
  trained: boolean;
  source?: 'chat' | 'self' | 'file';
};

export type TeachSession = { id: number; t: number; n: number };

export type TeachConfig = {
  providerId: string;
  model: string;
  prompt: string;
  template?: string;
  pairs: TeachPair[];
  sessions: TeachSession[];
  mode: 0 | 1;
  epochs: number;
  runIds: string[];
};

export type ScratchOptions = {
  performance?: 'fast'|'balanced'|'quality'|'auto'|'manual';
  fp16?: boolean;
  encoding?: 'bpe'|'bytes'|'unigram'|'wordpiece';
  tokenizerPath?: string;
  vocabSize?: number;
  attention?: 'mha'|'mqa'|'gqa';
  activation?: 'gelu'|'swiglu'|'silu';
  norm?: 'layernorm'|'rmsnorm';
  position?: 'absolute'|'rope';
  headDim?: number;
  kvHeads?: number;
  intermediate?: number;
  dropout?: number;
  bias?: boolean;
  tieWeights?: boolean;
  accumulation?: number;
  precision?: 'fp16'|'fp32'|'bf16';
  optimizer?: MediaOptimizer;
  gradient_checkpointing?: boolean;
  lr_scheduler?: 'constant'|'linear'|'cosine';
  warmup_steps?: number;
  lr?: number;
  seed?: number;
  validationRatio?: number;
  testRatio?: number;
  maskSpecial?: boolean;
};
export type ProjectCfg = ScratchOptions & {
  engine?: 'torch' | 'accelerate';
  method: TrainingMethod | string;
  data: string[];
  datasetIds?: string[];
  skipPrevious?: boolean;
  staged?: boolean;
  pairs: Array<Record<string, unknown>>;
  epochs?: number;
  batch?: number;
  lr?: number;
  system?: string;
  base?: string;
  rank?: number;
  alpha?: number;
  gradient_checkpointing?: boolean;
  layers?: number;
  hidden?: number;
  heads?: number;
  ctx?: number;
  teacher?: string;
  student?: string;
  temp?: number;
  kl?: number;
  teacherApi?: string;
  teacherModel?: string;
  size?: number;
  seconds?: number;
  flip?: boolean;
  arch?: string;
  init_mode?: MediaInitMode;
  local_weights?: string;
  channels?: number;
  class_names?: string[];
  optimizer?: MediaOptimizer;
  loss_fn?: MediaLossFn;
  val_split?: number;
  test_split?: number;
  mixed_precision?: boolean;
  grad_accum?: number;
  skip_duplicates?: boolean;
  image_aug?: ImageAugConfig;
  audio_task?: string;
  sample_rate?: number;
  min_duration?: number;
  max_duration?: number;
  language?: string;
  dialect?: string;
  audio_preprocess?: AudioPreprocessConfig;
  audio_aug?: AudioAugConfig;
  early_stopping_patience?: number;
  early_stopping_min_delta?: number;
  max_checkpoints?: number;
  checkpoint_steps?: number;
  checkpoint_seconds?: number;
  resume?: boolean;
  continuous?: boolean;
  [key: string]: unknown;
};

export type Project = {
  testedAt?: number;
  modelRevision?: number;
  avatar?: string;
  birthday?: string;
  paused?: boolean;
  id: string;
  modelId: string;
  name: string;
  description?: string;
  projectType?: ProjectType;
  category?: ProjectCategory;
  modalities?: Modality[];
  method: string;
  cfg: ProjectCfg;
  cfg0?: ProjectCfg;
  status: ProjectStatus;
  step: number;
  total: number;
  phase: string;
  loss: number[];
  log: string[];
  ev: { loss: number; ppl: number; accuracy?: number; precision?: number; recall?: number; f1?: number; map50?: number; map50_95?: number; per_class?: PerClassMetric[]; confusion_matrix?: number[][]; labels?: string[] } | null;
  metrics?: TrainMetrics;
  out: string | null;
  dir?: string;
  rag: RagConfig;
  teach?: TeachConfig;
  hasModel?: boolean;
  stop?: boolean;
  created: number;
  updated: number;
};

export type DatasetReport = {
  name: string;
  path: string;
  engine?: string;
  rows: number;
  invalid: number;
  empty: number;
  duplicates: number;
  quality: number;
  firstError?: string | null;
};

export type ModelInfo = {
  id: string;
  name?: string;
  contextLength?: number;
  created?: number;
};

export type ProviderCategory = 'commercial' | 'cloud' | 'local' | 'custom';

export type ProviderState = {
  id: string;
  name: string;
  category: ProviderCategory;
  custom?: boolean;
  baseUrl?: string;
  models: ModelInfo[];
  manualModels: string[];
  selectedModel: string;
  selectedModels: string[];
  connected: boolean;
  verified: boolean;
  hasKey?: boolean;
  keyHint?: string;
  lastError?: string;
  lastSync?: number;
  description?: string;
};

export type Settings = {
  device?: string;
  pulse?: boolean;
  trainingSound?: string;
  sound?: string;
  name?: string;
  email?: string;
  team?: string;
  language?: string;
  py?: string;
  ws?: string;
  glass?: number;
  fontSize?: number;
  reduceMotion?: boolean;
  tourSeen?: boolean;
  logo?: string;
  logoName?: string;
};

export type AppConfig = {
  version: 2;
  settings: Settings;
  providers: Record<string, ProviderState>;
  projects: Project[];
  datasets: DatasetReport[];
  chatTrainingProjectId?: string;
  defaultProviderId?: string;
};

export type HfModel = {
  files?: string[];
  bytes?: number;
  id: string;
  downloads: number;
  likes: number;
  gated: boolean;
  params: number;
};

export type HfProgress = { repo: string; bytes?: number; expected?: number; done?: boolean; path?: string; error?: string };

export type HwInfo = {
  ram: number;
  free: number;
  cpu: string;
  cores: number;
  platform: string;
  release: string;
  ws: string;
  disk: { free: number; total: number } | null;
  py: string;
  torch: boolean | null;
  torchv: string;
  device: string;
  gpu: { name: string; vram: number } | null;
  hf?: boolean;
};

export type EnvReport = { ok: boolean; torch?: string; device?: string; gpu?: string; vram?: number; hf?: boolean; msg?: string };

export type TrainPoint = {
  step: number;
  loss: number;
  val_loss?: number;
  val_acc?: number;
  lr?: number;
  grad_norm?: number;
  tps?: number;
  sps?: number;
  ram?: number;
  vram?: number;
  gpu_temp?: number;
  gpu_power?: number;
  reward?: number;
  kl?: number;
  policy_loss?: number;
  response_length?: number;
};

export type TrainMetrics = {
  profile?: {prepare_s:number;batch_s:number;compute_s:number;validation_s:number;save_s:number;mode:string;precision:string;vocab:number;encoding:string};
  val_loss?: number; val_acc?: number; val_f1?: number; ppl?: number; arch?: string; epoch?: number; epochs?: number;
  tokens?: number; samples?: number; tps?: number; sps?: number; elapsed?: number; eta?: number;
  params?: number; trainable_params?: number; lr?: number; grad_norm?: number; batch_size?: number; ctx?: number;
  best_loss?: number; best_val_loss?: number; best_step?: number;
  last_checkpoint?: string; last_checkpoint_step?: number; data_bytes?: number; early_stopped?: boolean;
  ram?: number; ram_total?: number; vram?: number; vram_total?: number; gpu_temp?: number; gpu_power?: number;
  reward?: number; kl?: number; policy_loss?: number; response_length?: number;
  history?: number[]; series?: TrainPoint[]; sample?: string;
};

export type DatasetMeta = {
  id: string; name: string; kind: 'train' | 'bank' | 'test'; source: string; origin?: string; path: string;
  rows: number; size: number; invalid: number; duplicates: number; status: 'verified' | 'warnings' | 'cleaned'; created: number;
  category?: DatasetCategory; allowed?: DatasetCategory[]; language?: string; tokens?: number; sizeBefore?: number; report?: CleanReport | null;
};
export type DatasetCategory = 'raw' | 'instruction' | 'preference' | 'conversation' | 'unknown';
export type CleanReport = {
  before: number; after: number; sizeBefore: number; sizeAfter?: number; rejection: string | null;
  reasons: Array<{ code: string; count: number; label: string; fix: string }>;
  errors: Array<{ file: string; line: number; message: string }>; duplicateLines: number[];
};
export type DatasetProgress = { job: string; phase?: string; percent?: number; rows?: number; bytes?: number; total?: number; speed?: number; eta?: number };
export type DatasetRow = { row: number; record: Record<string, string>; truncated?: boolean };
export type Template = { name?: string; prompt: string; response: string; defaults?: Record<string, string> };
export type ImportResult = { ok?: boolean; cancelled?: boolean; dataset?: DatasetMeta; report?: CleanReport };
export type HfDatasetInfo = {
  repo: string; license: string; description: string; gated: boolean;
  configs: Array<{ name: string; splits: Array<{ name: string; rows: number | null; files: number; size: number }> }>;
};
export type UpdateProgress = { stage: string; percent: number };

export type TrainEvent = TrainMetrics & {
  saved?: boolean;
  stopped?: boolean;
  id: string;
  type: 'progress' | 'log' | 'eval' | 'done' | 'error' | 'exit';
  step?: number;
  total?: number;
  phase?: string;
  loss?: number;
  msg?: string;
  ppl?: number;
  code?: number;
  accuracy?: number;
  precision?: number;
  recall?: number;
  f1?: number;
  map50?: number;
  map50_95?: number;
  per_class?: PerClassMetric[];
  confusion_matrix?: number[][];
  labels?: string[];
};

export type LibraryItem = { name: string; path: string; size: number; mtime: number };
export type LibrarySection = { name: string; path: string; items: LibraryItem[] };
export type LibraryData = { root: string; sections: LibrarySection[] };

export type HfMode = 'infer' | 'lora' | 'qlora' | 'full' | 'distill' | 'chat' | 'vision' | 'gguf';

export type LlmProviderKey = string;

export type LlmChatPayload = {
  provider: string;
  model: string;
  system?: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  url?: string;
  max?: number;
  temperature?: number;
};

export type UpdateResult = {
  status: 'available' | 'current' | 'offline' | 'unsupported' | 'installing' | 'busy' | 'changed' | 'modified' | 'failed';
  error?: string;
  version?: string;
  sha?: string;
};
export type UpdateNews = { show: boolean; failed: boolean; features: Array<{ ar: string; en: string }> };

export type Metrics = { used: number; ram: number; gpus: Array<{ index: string; name: string; load: number; total: number; used: number }> };
export type McpPrompt={key:string;name:string;projectId?:string;message:string;expires:number};
export type MadeInAiApi = {
  studio<T>(action: 'importTrainingProject' | 'scratchSpeed' | 'setLearningRate' | 'pause' | 'saveCheckpoint' | 'hardware' | 'release' | 'benchmark' | 'predict' | 'ollama' | 'models' | 'importModel' | 'mediaCaps' | 'inspectImageDataset' | 'inspectAudioDataset' | 'previewImageAug' | 'inspectAudioSample' | 'predictAudioB64' | 'readImageDataUrl' | 'readEvalReport' | 'readHistory' | 'inspectDetect' | 'loadDetect' | 'saveDetect' | 'convertDetect' | 'predictDetect' | 'predictDetectVideo' | 'exportDetect' | 'exportLm' | 'modelInfo' | 'versions' | 'restore' | 'notes' | 'saveNotes' | 'stopAndKeep' | 'share' | 'trainTokenizer' | 'encodeTokenizer' | 'optionalDeps', payload?: unknown): Promise<T>;
  mcp?(action: 'start'|'stop'|'status'|'copy'|'scope'|'test', control?:boolean|string): Promise<{running:boolean;control:boolean;url:string;scope?:string|null;stats?:{queued:number;active:number;ok:number;failed:number;last:number;lastError:string;clientSeen:number}}>;
  onMcpPrompt?(callback:(request:McpPrompt|null)=>void):()=>void;
  decideMcp?(key:string,allowed:boolean):void;
  approveMcp?(key:string,message:string,accept:string,cancel:string): Promise<boolean>;
  onMcp?(callback:(request:{key:string;name:string;scope?:string;args:ScratchOptions & {questions?:string[];answers?:string[];layers?:number;hidden?:number;heads?:number;ctx?:number;rate?:number;topic?:string;count?:number;repo?:string;datasetId?:string;projectIds?:string[];limit?:number;projectId?:string;name?:string;epochs?:number;batch?:number;datasetIds?:string[];action?:string;text?:string}})=>Promise<unknown>):()=>void;
  localApi(action: 'start' | 'stop' | 'status' | 'copyToken', payload?: { port?: number }): Promise<{ running: boolean; port: number | null }>;
  updateStartup(): Promise<UpdateNews | null>;
  checkUpdate(): Promise<UpdateResult>;
  installUpdate(sha: string): Promise<UpdateResult>;
  saveSecret(name: string, value: string): Promise<boolean>;
  deleteSecret(name: string): Promise<boolean>;
  listSecrets(): Promise<string[]>;
  secretStatus(): Promise<{ encryption: boolean }>;
  loadConfig(): Promise<unknown>;
  saveConfig(config: AppConfig): Promise<boolean>;
  onSaveBeforeClose?(save: () => Promise<boolean>): void;

  datasets<T = unknown>(action: 'list' | 'run' | 'cancel' | 'remove' | 'rename' | 'templates' | 'saveAs', payload?: unknown): Promise<T>;
  onDatasets(callback: (event: DatasetProgress) => void): () => void;
  onUpdateProgress(callback: (event: UpdateProgress) => void): () => void;
  pickFiles(extensions: string[]): Promise<string[]>;
  pathFor(file: File): string;

  startTrain(payload: { protectModel?:boolean; id: string; modelId: string; name: string; cfg: ProjectCfg }): Promise<{ out: string; dir: string }>;
  stopTrain(id: string): Promise<boolean>;
  onTrain(callback: (event: TrainEvent) => void): () => void;

  chatUnload(): Promise<boolean>;
  chatLoad(dir: string, raw?: boolean): Promise<boolean>;
  chatGen(query: { text: string; dir?: string; raw?: boolean; image?: string; baseline?: boolean; history?: LlmChatPayload['messages']; temperature?: number; ctx?: number; system?: string; docs?: string[]; k?: number; size?: number; max?: number }): Promise<string>;

  envCheck(): Promise<EnvReport>;
  envInstall(): Promise<boolean>;
  envInstallOptional(packages: string[]): Promise<boolean>;
  onEnvLog(callback: (message: string) => void): () => void;

  hfSearch(query: string, mode?: HfMode): Promise<HfModel[]>;
  hfDownload(payload: { repo: string; expected: number; filename?: string }): Promise<{ path?: string; error?: string }>;
  hfCancel(): Promise<boolean>;
  onHf(callback: (event: HfProgress) => void): () => void;
  hwInfo(): Promise<HwInfo>;

  llmChat(payload: LlmChatPayload): Promise<string>;
  listProviderModels(provider: string, baseUrl?: string): Promise<ModelInfo[]>;

  setAppIcon(dataUrl: string): Promise<boolean>;

  importFiles(paths: string[]): Promise<string[]>;
  libList(): Promise<LibraryData>;
  libOpen(target: string): Promise<boolean>;
  libRemove(target: string): Promise<boolean>;
  pickDir(): Promise<string | null>;

  exportModel(dir: string, modelId: string): Promise<string | null>;
  removeDir(dir: string): Promise<boolean>;
};
