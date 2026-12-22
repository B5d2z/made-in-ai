import type { HfModel, ModelInfo } from '../shared/types';

type Kind = 'openai' | 'anthropic' | 'gemini' | 'ollama';
type ProviderEndpoint = { kind: Kind; baseUrl: string; requiresKey: boolean; local?: boolean };

export const LIVE_CATALOG: Record<string, ProviderEndpoint> = {
  OpenAI: { kind: 'openai', baseUrl: 'https://api.openai.com/v1', requiresKey: true },
  Anthropic: { kind: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', requiresKey: true },
  'Google Gemini': { kind: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', requiresKey: true },
  xAI: { kind: 'openai', baseUrl: 'https://api.x.ai/v1', requiresKey: true },
  'Mistral AI': { kind: 'openai', baseUrl: 'https://api.mistral.ai/v1', requiresKey: true },
  DeepSeek: { kind: 'openai', baseUrl: 'https://api.deepseek.com/v1', requiresKey: true },
  Groq: { kind: 'openai', baseUrl: 'https://api.groq.com/openai/v1', requiresKey: true },
  'Together AI': { kind: 'openai', baseUrl: 'https://api.together.xyz/v1', requiresKey: true },
  'Fireworks AI': { kind: 'openai', baseUrl: 'https://api.fireworks.ai/inference/v1', requiresKey: true },
  OpenCode: { kind: 'openai', baseUrl: 'https://opencode.ai/inference/v1', requiresKey: true },
  OpenRouter: { kind: 'openai', baseUrl: 'https://openrouter.ai/api/v1', requiresKey: true },
  'Hugging Face': { kind: 'openai', baseUrl: 'https://router.huggingface.co/v1', requiresKey: true },
  Ollama: { kind: 'ollama', baseUrl: 'http://localhost:11434', requiresKey: false, local: true },
  'LM Studio': { kind: 'openai', baseUrl: 'http://localhost:1234/v1', requiresKey: false, local: true },
  vLLM: { kind: 'openai', baseUrl: 'http://localhost:8000/v1', requiresKey: false, local: true },
};

const NON_CHAT = /(embed|embedding|whisper|tts|dall-e|moderation|transcribe|speech|audio|realtime|sora|davinci|babbage|text-similarity|text-search|code-search|rerank|guard|safety|ocr|image|video|music|aqa|classifier|prompt-caching)/i;

const trimBase = (value: unknown) => String(value || '').trim().replace(/\/+$/, '');

function endpoints(id: string, baseUrl: string) {
  const meta = LIVE_CATALOG[id];
  const raw = trimBase(baseUrl || (meta && meta.baseUrl));
  if (!raw) throw new Error('عنوان الخدمة (Base URL) مطلوب');
  if (meta && meta.kind === 'ollama') {
    const root = raw.replace(/\/v1$/i, '');
    return { openai: `${root}/v1`, models: `${root}/api/tags` };
  }
  let openai = raw;
  if (!/\/v1$/i.test(openai)) openai += '/v1';
  return { openai, models: `${openai}/models` };
}

function messageFromError(status: number, text: string): string {
  let message = '';
  try {
    const parsed = JSON.parse(text);
    const err = parsed.error;
    if (Array.isArray(err)) message = err.map((item: any) => item?.message || '').join(' ');
    else message = (err && (err.message || err)) || parsed.message || parsed.detail || '';
  } catch {
    message = text || '';
  }
  if (typeof message !== 'string') {
    try { message = JSON.stringify(message); } catch { message = ''; }
  }
  message = message.replace(/\s+/g, ' ').trim().slice(0, 320);
  const prefix = status === 401 || status === 403
    ? 'المفتاح غير صحيح أو لا يملك صلاحية الوصول'
    : status === 404
      ? 'العنوان أو النموذج غير موجود (404)'
      : status === 429
        ? 'تم تجاوز حد الطلبات لدى المزود (429)'
        : status >= 500
          ? `خدمة المزود غير متاحة حالياً (${status})`
          : `رفض المزود الطلب (${status})`;
  return message ? `${prefix}: ${message}` : prefix;
}

async function getJson(url: string, headers: Record<string, string>, timeoutMs: number): Promise<any> {
  let response: Response;
  try {
    response = await fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error: any) {
    if (error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new Error('انتهت مهلة الاتصال بالمزود. تحقق من الشبكة أو من أن الخادم المحلي يعمل.');
    }
    throw new Error('تعذّر الاتصال بالمزود (الشبكة أو CORS). تحقق من الشبكة أو عنوان الخدمة.');
  }
  const text = await response.text();
  if (!response.ok) throw new Error(messageFromError(response.status, text));
  if (!text.trim()) return {};
  try { return JSON.parse(text); } catch { throw new Error('أعاد المزود استجابة غير صالحة (ليست JSON)'); }
}

function normalizeModels(list: unknown[]): ModelInfo[] {
  const found = new Map<string, ModelInfo>();
  for (const raw of Array.isArray(list) ? list : []) {
    let id = '';
    let name = '';
    let contextLength = 0;
    let created = 0;
    if (typeof raw === 'string') {
      id = raw;
    } else if (raw && typeof raw === 'object') {
      const item = raw as Record<string, any>;
      id = item.id || item.model || item.name || '';
      name = item.display_name || item.displayName || item.title || '';
      contextLength = Number(item.context_length || item.contextLength || item.max_context_length || item.max_model_len || (item.top_provider && item.top_provider.context_length) || 0);
      created = Number(item.created || item.created_at || 0);
    }
    id = String(id || '').trim();
    if (id.startsWith('models/')) id = id.slice('models/'.length);
    if (!id || NON_CHAT.test(id)) continue;
    const existing = found.get(id);
    const entry: ModelInfo = {
      id,
      ...(name && name !== id ? { name: String(name) } : {}),
      ...(contextLength > 0 ? { contextLength } : {}),
      ...(created > 0 ? { created } : {}),
    };
    if (!existing || (!existing.name && entry.name)) found.set(id, { ...existing, ...entry });
  }
  const models = [...found.values()];
  if (models.some((model) => model.created)) {
    return models.sort((a, b) => (b.created || 0) - (a.created || 0) || a.id.localeCompare(b.id));
  }
  return models.sort((a, b) => a.id.localeCompare(b.id));
}

export async function fetchProviderModels(id: string, baseUrl: string, key: string | null): Promise<ModelInfo[]> {
  const meta = LIVE_CATALOG[id];
  if (!meta) {
    const ep = endpoints(id, baseUrl);
    const json = await getJson(ep.models, key ? { Authorization: `Bearer ${key}` } : {}, 25000);
    const list = Array.isArray(json) ? json : (json.data || json.models || []);
    return normalizeModels(list);
  }
  if (meta.requiresKey && !key) throw new Error('أضف مفتاح API أولاً');

  if (meta.kind === 'anthropic') {
    const base = trimBase(baseUrl || meta.baseUrl);
    const all: unknown[] = [];
    let after = '';
    for (let page = 0; page < 8; page += 1) {
      const url = `${base}/models?limit=1000${after ? `&after_id=${encodeURIComponent(after)}` : ''}`;
      const json = await getJson(url, {
        'x-api-key': key || '',
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      }, 25000);
      const batch = Array.isArray(json.data) ? json.data : [];
      all.push(...batch);
      if (!json.has_more || !json.last_id || !batch.length) break;
      after = String(json.last_id);
    }
    return normalizeModels(all);
  }

  if (meta.kind === 'gemini') {
    const base = trimBase(baseUrl || meta.baseUrl);
    const all: unknown[] = [];
    let token = '';
    for (let page = 0; page < 8; page += 1) {
      const url = `${base}/models?pageSize=1000${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`;
      const json = await getJson(url, { 'x-goog-api-key': key || '' }, 25000);
      const batch = Array.isArray(json.models) ? json.models : [];
      all.push(...batch);
      if (!json.nextPageToken || !batch.length) break;
      token = String(json.nextPageToken);
    }
    const usable = (all as Array<Record<string, any>>).filter((model) => {
      const methods = model.supportedGenerationMethods;
      return !Array.isArray(methods) || methods.includes('generateContent');
    });
    return normalizeModels(usable);
  }

  if (meta.kind === 'ollama') {
    const ep = endpoints(id, baseUrl);
    const json = await getJson(ep.models, {}, 15000);
    return normalizeModels(json.models || json.data || []);
  }

  const ep = endpoints(id, baseUrl);
  const headers: Record<string, string> = key ? { Authorization: `Bearer ${key}` } : {};
  const json = await getJson(ep.models, headers, 25000);
  const list = Array.isArray(json) ? json : (json.data || json.models || []);
  return normalizeModels(list);
}

export async function fetchHfModels(query: string, token: string | null): Promise<HfModel[]> {
  const url = new URL('https://huggingface.co/api/models');
  url.searchParams.set('filter', 'text-generation');
  url.searchParams.set('sort', 'downloads');
  url.searchParams.set('direction', '-1');
  url.searchParams.set('limit', '100');
  if (query) url.searchParams.set('search', query);
  ['safetensors', 'downloads', 'likes', 'gated'].forEach((name) => url.searchParams.append('expand[]', name));
  const run = (auth: boolean) => getJson(url.toString(), auth && token ? { Authorization: `Bearer ${token}` } : {}, 25000);
  let data: any[];
  try {
    data = await run(true);
  } catch (error) {
    if (token && String(error).includes('401')) data = await run(false);
    else throw error;
  }
  return (Array.isArray(data) ? data : []).map((model: any) => ({
    id: String(model.id || ''),
    downloads: Number(model.downloads) || 0,
    likes: Number(model.likes) || 0,
    gated: !!model.gated,
    bytes: Number(model.safetensors?.totalFileSize) || 0,
    params: (model.safetensors && Number(model.safetensors.total)) || 0,
  })).filter((model) => model.id);
}
