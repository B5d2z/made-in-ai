'use strict';

const CATALOG = {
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

const trimBase = (value) => String(value || '').trim().replace(/\/+$/, '');

function providerMeta(id) {
  return CATALOG[id] || null;
}

function endpoints(id, baseUrl) {
  const meta = providerMeta(id);
  const raw = trimBase(baseUrl || (meta && meta.baseUrl));
  if (!raw) throw new Error('عنوان الخدمة (Base URL) مطلوب');
  if (meta && meta.kind === 'ollama') {
    const root = raw.replace(/\/v1$/i, '');
    return { root, openai: `${root}/v1`, models: `${root}/api/tags` };
  }
  let openai = raw;
  if (!/\/v1$/i.test(openai)) openai += '/v1';
  return { root: raw, openai, models: `${openai}/models` };
}

function authHeaders(meta, key) {
  const headers = { 'content-type': 'application/json' };
  if (key && (!meta || meta.kind === 'openai')) headers.Authorization = `Bearer ${key}`;
  return headers;
}

function messageFromError(status, text) {
  let message = '';
  try {
    const parsed = JSON.parse(text);
    const err = parsed.error;
    message = (err && (err.message || err)) || parsed.message || parsed.detail || '';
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

async function request(url, options, timeoutMs, fetchImpl) {
  const target = new URL(url);
  const authenticated = Object.keys(options.headers || {}).some(h=>['authorization','x-api-key','x-goog-api-key'].includes(h.toLowerCase()));
  if (target.username || target.password || !['http:', 'https:'].includes(target.protocol)) throw Error('عنوان المزود غير صالح');
  if (authenticated && target.protocol !== 'https:' && !['127.0.0.1','localhost','[::1]'].includes(target.hostname))
    throw Error('استخدم HTTPS لحماية مفتاح المزود عند الاتصال بخادم خارجي.');
  let response;
  try {
    response = await fetchImpl(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    if (error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new Error('انتهت مهلة الاتصال بالمزود. تحقق من الشبكة أو من أن الخادم المحلي يعمل.');
    }
    const code = (error && error.cause && error.cause.code) || (error && error.message) || 'خطأ غير معروف';
    throw new Error(`تعذّر الاتصال بالمزود (${code}). تحقق من الشبكة أو عنوان الخدمة.`);
  }
  return response;
}

async function readJson(response) {
  const text = await response.text();
  if (!response.ok) throw new Error(messageFromError(response.status, text));
  if (!text.trim()) return {};
  try { return JSON.parse(text); } catch { throw new Error('أعاد المزود استجابة غير صالحة (ليست JSON)'); }
}

function normalizeModels(list) {
  const found = new Map();
  for (const raw of Array.isArray(list) ? list : []) {
    let id = '';
    let name = '';
    let contextLength = 0;
    let created = 0;
    if (typeof raw === 'string') {
      id = raw;
    } else if (raw && typeof raw === 'object') {
      id = raw.id || raw.model || raw.name || '';
      name = raw.display_name || raw.displayName || raw.title || '';
      contextLength = Number(raw.context_length || raw.contextLength || raw.max_context_length || raw.max_model_len || (raw.top_provider && raw.top_provider.context_length) || 0);
      created = Number(raw.created || raw.created_at || 0);
    }
    id = String(id || '').trim();
    if (id.startsWith('models/')) id = id.slice('models/'.length);
    if (!id || NON_CHAT.test(id)) continue;
    const existing = found.get(id);
    const entry = { id, ...(name && name !== id ? { name: String(name) } : {}), ...(contextLength > 0 ? { contextLength } : {}), ...(created > 0 ? { created } : {}) };
    if (!existing || (!existing.name && entry.name)) found.set(id, { ...existing, ...entry });
  }
  const models = [...found.values()];
  if (models.some((m) => m.created)) {
    return models.sort((a, b) => (b.created || 0) - (a.created || 0) || a.id.localeCompare(b.id));
  }
  return models.sort((a, b) => a.id.localeCompare(b.id));
}

async function listModels({ id, baseUrl, key, fetchImpl = fetch }) {
  const meta = providerMeta(id);
  if (meta && meta.requiresKey && !key) throw new Error('أضف مفتاح API أولاً');

  if (meta && meta.kind === 'anthropic') {
    const base = trimBase(baseUrl || meta.baseUrl);
    const all = [];
    let after = '';
    for (let page = 0; page < 8; page += 1) {
      const url = `${base}/models?limit=1000${after ? `&after_id=${encodeURIComponent(after)}` : ''}`;
      const response = await request(url, {
        method: 'GET',
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      }, 25000, fetchImpl);
      const json = await readJson(response);
      const batch = Array.isArray(json.data) ? json.data : [];
      all.push(...batch);
      if (!json.has_more || !json.last_id || !batch.length) break;
      after = String(json.last_id);
    }
    return normalizeModels(all);
  }

  if (meta && meta.kind === 'gemini') {
    const base = trimBase(baseUrl || meta.baseUrl);
    const all = [];
    let token = '';
    for (let page = 0; page < 8; page += 1) {
      const url = `${base}/models?pageSize=1000${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`;
      const response = await request(url, {
        method: 'GET',
        headers: { 'x-goog-api-key': key },
      }, 25000, fetchImpl);
      const json = await readJson(response);
      const batch = Array.isArray(json.models) ? json.models : [];
      all.push(...batch);
      if (!json.nextPageToken || !batch.length) break;
      token = String(json.nextPageToken);
    }
    const models = all.filter((m) => {
      const methods = m.supportedGenerationMethods;
      return !Array.isArray(methods) || methods.includes('generateContent');
    });
    return normalizeModels(models);
  }

  if (meta && meta.kind === 'ollama') {
    const ep = endpoints(id, baseUrl);
    const response = await request(ep.models, { method: 'GET', headers: { 'content-type': 'application/json' } }, 15000, fetchImpl);
    const json = await readJson(response);
    return normalizeModels(json.models || json.data || []);
  }

  const ep = endpoints(id, baseUrl);
  const response = await request(ep.models, {
    method: 'GET',
    headers: authHeaders(meta, key),
  }, 25000, fetchImpl);
  const json = await readJson(response);
  const list = Array.isArray(json) ? json : (json.data || json.models || []);
  return normalizeModels(list);
}

function cleanMessages(messages) {
  return (Array.isArray(messages) ? messages : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && String(m.content == null ? '' : m.content).trim())
    .map((m) => ({ role: m.role, content: String(m.content) }));
}

function mergeTurns(messages, assistantRole = 'assistant', startRole = 'user') {
  const merged = [];
  for (const message of messages) {
    const role = message.role === 'assistant' ? assistantRole : 'user';
    const last = merged[merged.length - 1];
    if (last && last.role === role) last.content += '\n\n' + message.content;
    else merged.push({ role, content: message.content });
  }
  if (!merged.length) merged.push({ role: startRole, content: 'ابدأ.' });
  if (merged[0].role !== startRole) merged.unshift({ role: startRole, content: 'ابدأ.' });
  return merged;
}

function openAiText(json) {
  const choice = json && json.choices && json.choices[0];
  if (!choice) {
    if (json && json.error) throw new Error(typeof json.error === 'string' ? json.error : (json.error.message || JSON.stringify(json.error)));
    return '';
  }
  const content = choice.message && choice.message.content;
  if (Array.isArray(content)) return content.map((part) => (typeof part === 'string' ? part : (part && (part.text || part.content)) || '')).join('');
  return content == null ? '' : String(content);
}

async function openAiChat(ep, key, meta, body, fetchImpl) {
  const headers = authHeaders(meta, key);
  let response = await request(`${ep.openai}/chat/completions`, {
    method: 'POST', headers, body: JSON.stringify(body),
  }, 120000, fetchImpl);
  if (!response.ok) {
    const text = await response.text();
    const lower = text.toLowerCase();
    let changed = false;
    if (response.status === 400 && lower.includes('max_completion_tokens') && 'max_tokens' in body) {
      body.max_completion_tokens = body.max_tokens;
      delete body.max_tokens;
      changed = true;
    }
    if (response.status === 400 && lower.includes('temperature') && 'temperature' in body) {
      delete body.temperature;
      changed = true;
    }
    if (!changed) throw new Error(messageFromError(response.status, text));
    response = await request(`${ep.openai}/chat/completions`, {
      method: 'POST', headers, body: JSON.stringify(body),
    }, 120000, fetchImpl);
    if (!response.ok) throw new Error(messageFromError(response.status, await response.text()));
  }
  const json = await readJson(response);
  const text = openAiText(json);
  const finish = json && json.choices && json.choices[0] && json.choices[0].finish_reason;
  if (!text && finish === 'content_filter') throw new Error('تم حجب الرد من المزود بسبب فلتر المحتوى');
  return text;
}

async function chat({ id, baseUrl, key, model, system, messages, max, temperature, fetchImpl = fetch }) {
  const meta = providerMeta(id);
  const modelId = String(model || '').trim();
  if (!modelId) throw new Error('اختر النموذج أولاً');
  if (meta && meta.requiresKey && !key) throw new Error('أضف مفتاح API للمزود أولاً');
  const conversation = cleanMessages(messages);
  if (!conversation.length) throw new Error('لا توجد رسالة لإرسالها');
  const maxTokens = Math.max(32, Math.min(8192, Number(max) || 1024));
  const temp = typeof temperature === 'number' && Number.isFinite(temperature) ? Math.max(0, Math.min(2, temperature)) : 0.7;

  if (meta && meta.kind === 'anthropic') {
    const base = trimBase(baseUrl || meta.baseUrl);
    const body = { model: modelId, max_tokens: maxTokens, messages: mergeTurns(conversation) };
    if (system) body.system = String(system);
    const response = await request(`${base}/messages`, {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }, 120000, fetchImpl);
    const json = await readJson(response);
    const text = (json.content || []).filter((part) => part && part.type === 'text').map((part) => part.text || '').join('');
    if (!text && json.stop_reason === 'refusal') throw new Error('رفض المزود توليد رد لهذا الطلب');
    return text;
  }

  if (meta && meta.kind === 'gemini') {
    const base = trimBase(baseUrl || meta.baseUrl);
    const contents = mergeTurns(conversation, 'model').map((m) => ({ role: m.role, parts: [{ text: m.content }] }));
    const body = {
      contents,
      generationConfig: { maxOutputTokens: maxTokens, temperature: temp },
      ...(system ? { systemInstruction: { parts: [{ text: String(system) }] } } : {}),
    };
    const response = await request(`${base}/models/${encodeURIComponent(modelId)}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }, 120000, fetchImpl);
    const json = await readJson(response);
    const candidate = json.candidates && json.candidates[0];
    const text = ((candidate && candidate.content && candidate.content.parts) || []).map((part) => part && part.text ? part.text : '').join('');
    if (!text && candidate && candidate.finishReason && candidate.finishReason !== 'STOP') {
      throw new Error(`لم يُرجع المزود نصاً (السبب: ${candidate.finishReason})`);
    }
    return text;
  }

  const ep = endpoints(id, baseUrl);
  const body = {
    model: modelId,
    messages: (system ? [{ role: 'system', content: String(system) }] : []).concat(conversation),
    max_tokens: maxTokens,
    temperature: temp,
  };
  return openAiChat(ep, key, meta, body, fetchImpl);
}

const safeErrors = operation => async input => {
  try { return await operation(input); }
  catch (error) {
    if (!input.key) throw error;
    const message = String(error.message || error).replaceAll(input.key, '[hidden]');
    throw Error(message);
  }
};
module.exports = { CATALOG, listModels:safeErrors(listModels), chat:safeErrors(chat), normalizeModels, endpoints, messageFromError };
