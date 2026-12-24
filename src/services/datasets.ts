import { create } from 'zustand';
import type { DatasetMeta, DatasetProgress } from '../shared/types';
import { localize } from '../i18n';
import { errorMessage } from '../shared/utils';
import { toast } from '../store/useUiStore';
import { api } from './bridge';

type Library = { items: DatasetMeta[]; loaded: boolean; ok: boolean; refresh: () => Promise<DatasetMeta[]> };

export const useLibrary = create<Library>((set, get) => ({
  items: [],
  loaded: false,
  ok: false,
  refresh: async () => {
    try {
      const items = await api.datasets<DatasetMeta[]>('list');
      set({ items, loaded: true, ok: true });
      void classifyPending(items);
      return items;
    } catch (error) {
      set({ loaded: true, ok: false });
      toast(problem(error), 'error');
      return get().items;
    }
  },
}));

export function problem(error: unknown): string {
  const text = typeof error === 'string' ? error : errorMessage(error);
  const clean = text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  const [head, ...rest] = clean.split(': ');
  return rest.length ? `${localize(head)}: ${localize(rest.join(': '))}` : localize(clean);
}

export const newJob = () => `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export async function runJob<T>(command: string, args: Record<string, unknown>, onProgress?: (p: DatasetProgress) => void, job = newJob()): Promise<T> {
  const off = onProgress ? api.onDatasets((event) => { if (event.job === job) onProgress(event); }) : null;
  try {
    return await api.datasets<T>('run', { command, args, job });
  } finally {
    off?.();
  }
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** i).toFixed(i ? 1 : 0)} ${units[i]}`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return '—';
  const s = Math.max(0, Math.round(seconds));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

export const KIND_LABEL: Record<DatasetMeta['kind'], string> = { train: 'بيانات تدريب', bank: 'بنك أسئلة', test: 'بنك اختبار' };
export const SOURCE_LABEL: Record<string, string> = {
  file: 'ملف من الجهاز', huggingface: 'Hugging Face', text: 'إدخال نص', ai: 'توليد بالذكاء الاصطناعي',
  manual: 'إدخال يدوي', merge: 'دمج', sample: 'عينة من بنك',
};

export const EXAMPLES = {
  train: {
    jsonl: '{"prompt": "ما عاصمة فرنسا؟", "response": "باريس"}\n{"prompt": "كم ناتج 2 + 3؟", "response": "5"}\n',
    csv: 'prompt,response\nما عاصمة فرنسا؟,باريس\n',
    txt: 'الفقرة الأولى من النص.\n\nالفقرة الثانية بعد سطر فارغ.\n',
  },
  bank: {
    jsonl: '{"question": "ما هو الفاعل؟", "answer": "اسم مرفوع يدل على من قام بالفعل", "category": "النحو"}\n{"question": "ما جمع كلمة كتاب؟"}\n',
    csv: 'question,answer,category\nما هو الفاعل؟,اسم مرفوع,النحو\n',
    txt: '# سؤال في كل سطر، والإجابة اختيارية في السطر التالي\nس: ما هو الفاعل؟\nج: اسم مرفوع يدل على من قام بالفعل\nما جمع كلمة كتاب؟\n',
  },
};

export function parseGenerated(reply: string): Array<Record<string, unknown>> {
  const clean = reply.replace(/```\w*/g, '').trim();
  try {
    const all = JSON.parse(clean);
    if (Array.isArray(all)) return all.filter((item) => item && typeof item === 'object');
  } catch {}
  const rows: Array<Record<string, unknown>> = [];
  for (const line of clean.split('\n')) {
    try {
      const value = JSON.parse(line.trim().replace(/,$/, ''));
      if (value && typeof value === 'object') rows.push(value);
    } catch {}
  }
  return rows;
}

export const CATEGORY_LABEL: Record<string, string> = {
  raw: 'نص خام', instruction: 'تعليمات', conversation: 'محادثات متعددة', preference: 'تفضيلات', unknown: 'غير معروف',
};
export const LANGUAGE_LABEL: Record<string, string> = { ar: 'العربية', en: 'الإنجليزية', mixed: 'مختلطة', other: 'أخرى' };
export const METHOD_LABEL: Record<string, string> = {
  pretrain: 'Pre-training', continued: 'Continued Pre-training', sft: 'SFT', dpo: 'DPO', distill: 'التقطير',
};

export function trainingKinds(category = 'unknown'): string[] {
  if (category === 'raw') return ['pretrain', 'continued', 'distill'];
  if (category === 'instruction' || category === 'conversation') return ['sft', 'distill'];
  return category === 'preference' ? ['dpo'] : [];
}

export function compatible(category = 'unknown', method = ''): boolean {
  if (category === 'preference') return ['dpo', 'lora', 'qlora', 'full', 'rl'].includes(method);
  if (category === 'unknown') return false;
  return method !== 'dpo';
}

let classifying = false;
async function classifyPending(items: DatasetMeta[]) {
  const pending = items.filter((item) => item.kind === 'train' && !item.category);
  if (classifying || !pending.length) return;
  classifying = true;
  try {
    for (const item of pending) await runJob('classify', { id: item.id });
    await useLibrary.getState().refresh();
  } catch (error) { toast(problem(error), 'error'); }
  finally { classifying = false; }
}
