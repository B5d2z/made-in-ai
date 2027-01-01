import type {
  EnvReport, HfProgress, HfMode, HwInfo, LibraryData, LlmChatPayload,
  MadeInAiApi, ModelInfo, TrainEvent,
} from '../shared/types';
import { fetchHfModels, fetchProviderModels } from './liveModels';

const CONFIG_KEY = 'mia_mock_config';
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const read = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch { return fallback; }
};
const write = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));

const bankQuestions = [
  'عرّف بنفسك كأنك تتحدث مع شخص جديد.',
  'ما الذي تعمل عليه هذه الأيام؟',
  'كيف تبدأ يومك عادةً؟',
  'اشرح لي مجال عملك كأنني مبتدئ.',
  'ما أكثر سؤال يُطرح عليك في عملك وكيف تجيب عنه؟',
  'كيف تشرح فكرة معقدة بمثال بسيط؟',
];

export function createMockBridge(): MadeInAiApi {
  const trainListeners = new Set<(event: TrainEvent) => void>();
  const hfListeners = new Set<(event: HfProgress) => void>();
  const envListeners = new Set<(message: string) => void>();
  const timers = new Map<string, ReturnType<typeof setInterval>>();
  const secrets: Record<string, string> = Object.create(null);
  let loadedDir = '';
  const emit = (event: TrainEvent) => trainListeners.forEach((listener) => listener(event));

  const pickTopic = (prompt: string) => {
    const match = prompt.match(/الموضوع:\s*([^\n]+)/);
    return (match && match[1].trim()) || 'موضوع تجريبي';
  };

  return {
    async studio<T>(action: string, payload?: unknown): Promise<T> {
      if (action === 'optionalDeps') return { onnx: false, onnxscript: false, safetensors: true } as T;
      if (action === 'exportLm') {
        const data = (payload && typeof payload === 'object' ? payload : {}) as { dest?: string; format?: string };
        return { path: `${data.dest || 'preview'}/model.${data.format === 'onnx' ? 'onnx' : data.format === 'torchscript' ? 'torchscript.pt' : data.format === 'export' ? 'pt2' : 'safetensors'}`, format: data.format || 'safetensors', bytes: 1024 } as T;
      }
      if (action === 'modelInfo') {
        const cfg = (payload && typeof payload === 'object' && 'cfg' in (payload as Record<string, unknown>)
          ? (payload as { cfg?: Record<string, unknown> }).cfg
          : {}) || {};
        const layers = Number(cfg.layers || 0);
        const hidden = Number(cfg.hidden || 0);
        const ctx = Number(cfg.ctx || 0);
        const params = layers && hidden ? 12 * layers * hidden * hidden + (ctx + 512) * hidden : 0;
        return {
          estimated: true,
          params,
          trainable_params: params,
          adapter_params: 0,
          layers: [],
          disk_bytes: 0,
          memory: { fp32: params * 4, fp16: params * 2, int8: params, int4: Math.round(params * 0.5) },
          ctx: ctx || null,
          vocab: cfg.method === 'scratch' ? 256 : null,
          tokenizer: cfg.method === 'scratch' ? 'byte-level' : null,
        } as T;
      }
      if (action === 'loadDetect' || action === 'inspectDetect') {
        return { classes: [], images: [], format: 'native', boxes: 0, unlabeled: [], classCounts: {}, issues: [], duplicates: [], corrupted: [], samples: [] } as T;
      }
      if (action === 'mediaCaps') {
        return {
          torchvision: false,
          ffmpeg: true,
          cuda: false,
          image_formats: ['.png', '.jpeg', '.jpg', '.webp', '.bmp'],
          audio_formats: ['.wav', '.flac', '.ogg', '.mp3', '.m4a', '.aac', '.webm'],
        } as T;
      }
      if (action === 'readEvalReport') {
        return {
          accuracy: 0.9167,
          precision: 0.9201,
          recall: 0.9167,
          f1: 0.9162,
          labels: ['cats', 'dogs', 'birds'],
          confusion_matrix: [
            [11, 1, 0],
            [1, 10, 1],
            [0, 0, 12],
          ],
          per_class: [
            { label: 'cats', precision: 0.9167, recall: 0.9167, f1: 0.9167, support: 12 },
            { label: 'dogs', precision: 0.9091, recall: 0.8333, f1: 0.8696, support: 12 },
            { label: 'birds', precision: 0.9231, recall: 1.0, f1: 0.96, support: 12 },
          ],
        } as T;
      }
      if (action === 'inspectImageDataset') {
        const p = payload as { folder?: string };
        return {
          folder: p?.folder || '/demo/images',
          classes: [
            { name: 'cats', count: 42, total: 43, previews: [], samples: ['/demo/images/cats/01.png'] },
            { name: 'dogs', count: 38, total: 38, previews: [], samples: ['/demo/images/dogs/01.png'] },
            { name: 'birds', count: 35, total: 36, previews: [], samples: ['/demo/images/birds/01.png'] },
          ],
          totalFiles: 117,
          validFiles: 115,
          corrupted: [{ file: '/demo/images/cats/broken.jpg', class: 'cats', error: 'truncated image' }],
          duplicates: [{ file: '/demo/images/birds/copy.png', duplicateOf: '/demo/images/birds/01.png', class: 'birds' }],
          totalBytes: 18420000,
          minSize: [128, 128],
          maxSize: [1024, 768],
        } as T;
      }
      if (action === 'inspectAudioDataset') {
        const p = payload as { folder?: string };
        return {
          folder: p?.folder || '/demo/audio',
          classes: [
            { name: 'yes', count: 32, total: 33, durationSec: 84.5, samples: [{ file: '/demo/audio/yes/01.wav', name: '01.wav', duration: 2.4, sampleRate: 16000, isSilent: false }] },
            { name: 'no', count: 29, total: 30, durationSec: 71.2, samples: [{ file: '/demo/audio/no/01.wav', name: '01.wav', duration: 2.1, sampleRate: 16000, isSilent: false }] },
            { name: 'stop', count: 27, total: 27, durationSec: 65.8, samples: [{ file: '/demo/audio/stop/01.wav', name: '01.wav', duration: 2.6, sampleRate: 16000, isSilent: false }] },
          ],
          totalFiles: 90,
          validFiles: 88,
          corrupted: [{ file: '/demo/audio/yes/bad.wav', class: 'yes', error: 'invalid header' }],
          silent: [{ file: '/demo/audio/no/empty.wav', class: 'no', duration: 1.5, rms: 0.00002 }],
          duplicates: [],
          totalBytes: 12900000,
          totalDurationSec: 221.5,
          minDuration: 0.8,
          maxDuration: 4.2,
          avgDuration: 2.5,
          tooShort: 1,
          tooLong: 2,
          supportedFormats: ['.wav', '.flac', '.ogg', '.mp3', '.m4a', '.aac', '.webm'],
          ffmpegAvailable: true,
        } as T;
      }
      if (action === 'predict' || action === 'predictAudioB64') {
        return [['cats', 0.884], ['dogs', 0.091], ['birds', 0.025]] as T;
      }
      throw Error('Open the desktop app');
    },
    async datasets<T>(action: string): Promise<T> {
      if (action === 'list' || action === 'templates') return [] as T;
      throw Error('Open the desktop app');
    },
    onDatasets() { return () => {}; },
    onUpdateProgress() { return () => {}; },
    async updateStartup() { return null; },
    async checkUpdate() { return { status: 'unsupported' }; },
    async installUpdate() { return { status: 'unsupported' }; },
    async saveSecret(name, value) {
      secrets[name] = value;
      return true;
    },
    async deleteSecret(name) {
      delete secrets[name];
      return true;
    },
    async listSecrets() { return Object.keys(secrets); },
    async secretStatus() { return { encryption: false }; },
    async loadConfig() { return read(CONFIG_KEY, {}); },
    async saveConfig(config) { write(CONFIG_KEY, config); return true; },

    async setAppIcon(dataUrl) {
      try {
        let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
        if (!link) {
          link = document.createElement('link');
          link.rel = 'icon';
          document.head.appendChild(link);
        }
        const custom = dataUrl && /^data:image\//i.test(dataUrl) ? dataUrl : '';
        if (custom) link.href = custom;
        else {
          link.href = new URL('icon.png', document.baseURI).href;
          link.type = 'image/png';
        }
      } catch {}
      return true;
    },

    async pickFiles() { return []; },
    async localApi(action: 'start' | 'stop' | 'status' | 'copyToken') {
      return { running: action === 'start', port: action === 'stop' ? null : 8765 };
    },
    pathFor(file) { return `preview://${file.name}`; },

    async startTrain({ id, name, cfg }) {
      const total = 24;
      const dir = `C:\\Preview\\Projects\\${name}-${id}`;
      const out = `${dir}\\model`;
      let step = 0;
      const timer = setInterval(() => {
        step += 1;
        const progress = step / total;
        const loss = Math.max(0.21, 2.8 * Math.pow(1 - progress, 2.2) + 0.18 + Math.sin(step * 1.7) * 0.04);
        emit({ id, type: 'progress', step, total, phase: String(cfg.method || 'train'), loss: Number(loss.toFixed(4)) });
        if (step >= total) {
          clearInterval(timer);
          timers.delete(id);
          emit({ id, type: 'eval', loss: 0.42, ppl: 1.52 });
          emit({ id, type: 'log', msg: 'حُفظ النموذج بنجاح (وضع المعاينة).' });
          emit({ id, type: 'done' });
          setTimeout(() => emit({ id, type: 'exit', code: 0 }), 30);
        }
      }, 110);
      timers.set(id, timer);
      return { dir, out };
    },
    async stopTrain(id) {
      const timer = timers.get(id);
      if (timer) clearInterval(timer);
      timers.delete(id);
      return true;
    },
    onTrain(callback) { trainListeners.add(callback); return () => trainListeners.delete(callback); },

    async chatUnload() { loadedDir = ''; return true; },
    async chatLoad(dir) { await wait(500); loadedDir = dir; return true; },
    async chatGen(query) {
      await wait(850);
      const context = query.docs && query.docs.length ? ` (بعد الاطلاع على ${query.docs.length} ملف معرفة)` : '';
      return `هذا رد تجريبي من النموذج المحلي${context} على رسالتك: «${query.text.slice(0, 90)}». في التطبيق الفعلي يُشغَّل النموذج المدرَّب عبر Python/PyTorch. (${loadedDir ? 'النموذج محمّل' : 'لم يُحمّل نموذج'})`;
    },

    async envCheck(): Promise<EnvReport> {
      await wait(700);
      return { ok: true, torch: '2.5.1 (معاينة)', device: 'cpu', hf: true };
    },
    async envInstallOptional() { return true; },
    async envInstall() {
      for (const line of ['Collecting requirements...', 'Requirement already satisfied (معاينة)', 'Successfully installed (محاكاة)']) {
        await wait(300);
        envListeners.forEach((listener) => listener(line));
      }
      return true;
    },
    onEnvLog(callback) { envListeners.add(callback); return () => envListeners.delete(callback); },

    async hfSearch(query) {
      return fetchHfModels(query.trim(), secrets['Hugging Face'] || null);
    },
    async hfDownload({ repo }) {
      const expected = 4_000_000_000;
      for (let i = 1; i <= 5; i += 1) {
        await wait(160);
        hfListeners.forEach((listener) => listener({ repo, bytes: (expected * i) / 5, expected }));
      }
      return { path: `C:\\Preview\\Downloads\\${repo.replace('/', '--')}` };
    },
    async hfCancel() { return true; },
    onHf(callback) { hfListeners.add(callback); return () => hfListeners.delete(callback); },
    async hwInfo(): Promise<HwInfo> {
      await wait(300);
      return {
        ram: 32 * 1024 ** 3, free: 18 * 1024 ** 3, cpu: 'Preview CPU · 8 نوى', cores: 8, platform: 'win32', release: '10.0.26100',
        ws: 'C:\\Users\\Preview\\Documents\\MADE IN AI', disk: { free: 240 * 1024 ** 3, total: 512 * 1024 ** 3 }, py: 'python',
        torch: true, torchv: '2.5.1 (معاينة)', device: 'cpu', gpu: null, hf: true,
      };
    },

    async listProviderModels(provider, baseUrl): Promise<ModelInfo[]> {
      const local = ['Ollama', 'LM Studio', 'vLLM'].includes(provider);
      const key = local ? null : (secrets[provider] || null);
      return fetchProviderModels(provider, baseUrl || '', key);
    },
    async llmChat(payload: LlmChatPayload) {
      await wait(550);
      if (!payload.model) throw new Error('اختر النموذج أولاً');
      const last = payload.messages[payload.messages.length - 1]?.content || '';
      if (last.includes( 'الموضوع:') && last.includes('[{"prompt"')) {
        const topic = pickTopic(last);
        const batch = Number((last.match(/الدفعة رقم\s*(\d+)/) || [])[1]) || 1;
        const offset = (batch - 1) * 8;
        return JSON.stringify(Array.from({ length: 8 }, (_, index) => ({
          prompt: `سؤال تجريبي ${offset + index + 1} عن ${topic}؟`,
          response: `إجابة تجريبية واقعية بالعربية حول ${topic} بصياغة طبيعية ومفيدة (${offset + index + 1}).`,
        })));
      }
      if (payload.system && payload.system.includes( 'مقابلة')) {
        const count = payload.messages.filter((message) => message.role === 'assistant').length;
        return bankQuestions[count % bankQuestions.length];
      }
      if (last.includes( 'سؤالاً') || last.includes( 'أسئلة')) return 'ما أهم شيء تريد أن يتعلمه النموذج عن أسلوبك؟';
      return `رد تجريبي من ${payload.provider} · ${payload.model}: ${last.slice(0, 120)}`;
    },

    async importFiles(paths) {
      return paths.map((path) => {
        const name = path.split(/[\\/]/).pop() || path;
        return `C:\\Preview\\Datasets\\${name}`;
      });
    },
    async libList(): Promise<LibraryData> {
      const now = Date.now();
      return {
        root: 'C:\\Users\\Preview\\Documents\\MADE IN AI',
        sections: [
          { name: 'Projects', path: 'C:\\Preview\\Projects', items: [{ name: 'demo-project', path: 'C:\\Preview\\Projects\\demo-project', size: 18_500_000, mtime: now - 3600_000 }] },
          { name: 'Downloads', path: 'C:\\Preview\\Downloads', items: [{ name: 'Qwen--Qwen2.5-7B-Instruct', path: 'C:\\Preview\\Downloads\\Qwen--Qwen2.5-7B-Instruct', size: 15_200_000_000, mtime: now - 86_400_000 }] },
          { name: 'Datasets', path: 'C:\\Preview\\Datasets', items: [] },
          { name: 'Exports', path: 'C:\\Preview\\Exports', items: [] },
        ],
      };
    },
    async libOpen() { return true; },
    async libRemove() { return true; },
    async pickDir() { return null; },

    async exportModel(dir) { await wait(500); return `C:\\Preview\\Exports\\${dir.split(/[\\/]/).pop() || 'model'}`; },
    async removeDir() { return true; },
  };
}

export type { HfMode };
