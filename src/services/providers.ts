import { DEFAULT_TRAINER_PROMPT, PROVIDER_CATALOG } from '../shared/catalog';
import type { LlmChatPayload, ModelInfo, ProviderState, TeachConfig } from '../shared/types';
import { api } from './bridge';

export function effectiveModels(provider: ProviderState | undefined): ModelInfo[] {
  if (!provider) return [];
  const seen = new Set<string>();
  const out: ModelInfo[] = [];
  for (const model of provider.models) {
    if (!model.id || seen.has(model.id)) continue;
    seen.add(model.id);
    out.push(model);
  }
  for (const id of provider.manualModels || []) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id });
  }
  for (const id of selectedModelsOf(provider)) {
    if (!seen.has(id)) { seen.add(id); out.push({ id }); }
  }
  return out;
}

export function selectedModelsOf(provider: ProviderState | undefined): string[] {
  if (!provider) return [];
  const out: string[] = [];
  for (const raw of [...(provider.selectedModels || []), provider.selectedModel]) {
    const id = String(raw || '').trim();
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

export function orderedProviderStates(providers: Record<string, ProviderState>): ProviderState[] {
  const order = PROVIDER_CATALOG.map((item) => item.id);
  const all = Object.values(providers);
  return all.sort((a, b) => {
    const ai = order.indexOf(a.id);
    const bi = order.indexOf(b.id);
    if (ai === -1 && bi === -1) return a.name.localeCompare(b.name, 'ar');
    if (ai === -1) return 1;
    if (bi === -1) return -1;
    return ai - bi;
  });
}

export function usableProviders(providers: Record<string, ProviderState>): ProviderState[] {
  return orderedProviderStates(providers).filter((provider) =>
    provider.connected && effectiveModels(provider).length > 0,
  );
}

export function connectedProviders(providers: Record<string, ProviderState>): ProviderState[] {
  return orderedProviderStates(providers).filter((provider) => provider.connected);
}

export async function chatWithProvider(
  providers: Record<string, ProviderState>,
  payload: Omit<LlmChatPayload, 'url'> & { url?: string },
): Promise<string> {
  const provider = providers[payload.provider];
  if (!provider || !provider.connected) throw new Error('المزود المحدد غير مربوط. اختر مزوداً آخر أو أعد ربطه من صفحة المزودين.');
  if (!payload.model) throw new Error('اختر النموذج أولاً.');
  const url = payload.url || provider.baseUrl;
  return api.llmChat({ ...payload, url });
}

export function teachUsesApi(teach: TeachConfig): boolean {
  return !!teach.providerId;
}

export function defaultTemplateId(prompt: string): string | undefined {
  if (prompt === DEFAULT_TRAINER_PROMPT) return 'friendly';
  return undefined;
}

export async function generatePairs(options: {
  stopped?: () => boolean;
  delay?: number;
  random?: boolean;
  continuous?: boolean;
  providers: Record<string, ProviderState>;
  providerId: string;
  model: string;
  topic: string;
  count: number;
  style?: string;
  onProgress?: (generated: number) => void;
  onPairs?: (pairs: Array<{ prompt: string; response: string }>) => void;
}): Promise<Array<{ prompt: string; response: string }>> {
  const { providers, providerId, model, topic, count, style, onProgress, onPairs } = options;
  if (!providerId) throw new Error('اختر مزوداً لتوليد الأمثلة.');
  if (!model) throw new Error('اختر النموذج الذي سيلد الأمثلة.');
  if (!topic.trim()) throw new Error('اكتب موضوع التوليد أولاً.');
  const target = options.continuous ? Infinity : Math.max(1, Math.min(10000, Math.floor(count)));
  const system = `أنت مولّد بيانات تدريب لنماذج المحادثة. تكتب أمثلة واقعية ومتنوعة بالعربية${style ? ` ${style}` : ''}. تُعيد JSON صالحاً فقط بلا أي نص آخر أو شرح.`;
  const out: Array<{ prompt: string; response: string }> = [];
  const seen = new Set<string>();
  const maxTries = target + 3;
  let fails = 0;
  for (let attempt = 1; attempt <= maxTries && out.length < target; attempt += 1) {
    if (attempt > 1 && options.delay) {
      for (let ms = options.delay; ms > 0 && !options.stopped?.(); ms -= 100) await new Promise(resolve => setTimeout(resolve, Math.min(ms, 100)));
    }
    if (options.stopped?.()) break;
    const themes = ['الرياضيات', 'الفلك', 'اللغة', 'التاريخ', 'الطبيعة', 'البرمجة', 'السفر', 'الكتابة', 'المهارات اليومية'];
    const subject = options.random ? themes[Math.floor(Math.random() * themes.length)] : topic.trim();
    try {
      const text = await chatWithProvider(providers, {
        provider: providerId,
        model,
        system,
        max: 3000,
        temperature: 0.85,
        messages: [{
          role: 'user',
          content: `الموضوع: ${subject}\nالدفعة رقم ${attempt}، وتجنب تكرار أي أمثلة سابقة.\nاكتب ${Math.min(8, target - out.length)} أمثلة (سؤال المستخدم وجواب المساعد) بصيغة JSON فقط: [{"prompt":"...","response":"..."}]`,
        }],
      });
      if (options.stopped?.()) break;
      const start = text.indexOf('[');
      const end = text.lastIndexOf(']');
      if (start < 0 || end <= start) throw new Error('لم يُعد النموذج قائمة JSON صالحة.');
      const parsed = JSON.parse(text.slice(start, end + 1));
      if (!Array.isArray(parsed)) throw new Error('استجابة النموذج ليست قائمة أمثلة.');
      let added = 0;
      const batchPairs: Array<{ prompt: string; response: string }> = [];
      for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        const prompt = String((item as { prompt?: unknown }).prompt || '').trim();
        const response = String((item as { response?: unknown }).response || '').trim();
        if (!prompt || !response) continue;
        const key = `${prompt}\u0000${response}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const pair = { prompt, response };
        out.push(pair);
        batchPairs.push(pair);
        added += 1;
        if (out.length >= target) break;
      }
      if (!added) throw Error('لم تصل أمثلة جديدة.');
      fails = 0;
      if (batchPairs.length) onPairs?.(batchPairs);
      onProgress?.(out.length);

    } catch (error) {
      if (options.stopped?.()) break;
      fails += 1;
      if (fails >= 3) {
        throw error instanceof Error ? error : new Error(String(error));
      }
    }
  }
  if (!out.length && !options.stopped?.()) throw new Error('لم يولّد النموذج أي أمثلة صالحة. جرّب نموذجاً آخر أو صياغة موضوع أوضح.');
  return out;
}
