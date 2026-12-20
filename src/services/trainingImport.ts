export type ImportedPair = { q: string; a: string };

export type TrainingFileInput = { name: string; text: string };

export type ParsedTrainingFile = {
  pairs: ImportedPair[];
  rows: number;
  skipped: number;
  errors: string[];
};

export type TrainingImportResult = {
  pairs: ImportedPair[];
  files: number;
  rows: number;
  skipped: number;
  errors: string[];
};

const Q_FIELD_KEYS = [
  'instruction', 'prompt', 'question', 'q', 'query', 'user', 'human', 'input', 'ask',
  'السؤال', 'سؤال', 'المستخدم',
];

const A_FIELD_KEYS = [
  'output', 'response', 'answer', 'a', 'assistant', 'gpt', 'bot', 'reply', 'completion',
  'الجواب', 'جواب', 'الإجابة', 'إجابة', 'المساعد',
];

const TURN_KEYS = ['messages', 'conversations', 'conversation', 'chat', 'turns', 'dialogue'];
const WRAPPER_KEYS = ['pairs', 'examples', 'data', 'dataset', 'rows', 'items', 'records', 'samples', 'training_data'];

const USER_ROLES = new Set(['user', 'human', 'prompt', 'question', 'ask', 'customer', 'المستخدم', 'سؤال', 'السائل']);
const ASSISTANT_ROLES = new Set(['assistant', 'gpt', 'bot', 'ai', 'model', 'response', 'answer', 'chatbot', 'المساعد', 'الجواب', 'الإجابة']);

const clean = (value: unknown): string => {
  if (typeof value === 'string') return value.replace(/^\uFEFF/, '').trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value).trim();
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object') {
          const record = item as Record<string, unknown>;
          return clean(record.text ?? record.content ?? record.value ?? '');
        }
        return '';
      })
      .filter(Boolean)
      .join('\n')
      .trim();
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return clean(record.text ?? record.content ?? record.value ?? '');
  }
  return '';
};

function pushPair(out: ImportedPair[], seen: Set<string>, q: string, a: string): boolean {
  const question = q.trim();
  const answer = a.trim();
  if (!question || !answer) return false;
  const key = `${question}\u0000${answer}`;
  if (seen.has(key)) return false;
  seen.add(key);
  out.push({ q: question, a: answer });
  return true;
}

function lowerRow(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    const k = key.replace(/^\uFEFF/, '').trim().toLowerCase();
    if (k && !(k in out)) out[k] = value;
  }
  return out;
}

function firstField(row: Record<string, unknown>, keys: string[]): { key: string; value: string } | null {
  for (const key of keys) {
    if (!(key in row)) continue;
    const value = clean(row[key]);
    if (value) return { key, value };
  }
  return null;
}

type Attempt = (q: string, a: string) => number;

function fromTurnList(list: unknown, attempt: Attempt): number {
  let added = 0;
  if (!Array.isArray(list)) return 0;
  let pending: string | null = null;
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    if (Array.isArray(item.messages)) {
      pending = null;
      added += fromTurnList(item.messages, attempt);
      continue;
    }
    const role = clean(item.role ?? item.from ?? item.speaker ?? '').toLowerCase();
    const content = clean(item.content ?? item.value ?? item.text ?? item.message ?? '');
    if (!content) continue;
    if (USER_ROLES.has(role)) {
      pending = content;
    } else if (ASSISTANT_ROLES.has(role)) {
      if (pending) {
        added += attempt(pending, content);
        pending = null;
      }
    } else if (pending) {
      pending = null;
    }
  }
  return added;
}

function parseRoleText(text: string, attempt: Attempt): number {
  const userMark = /^(?:#{1,6}\s*)?(?:user|human|q|question|prompt|المستخدم|السؤال|س)\s*[:：]\s*(.*)$/i;
  const assistantMark = /^(?:#{1,6}\s*)?(?:assistant|gpt|bot|a|answer|response|المساعد|الجواب|الإجابة|ج)\s*[:：]\s*(.*)$/i;
  let added = 0;
  let mode: 'none' | 'q' | 'a' = 'none';
  let question = '';
  let answer = '';
  const flush = () => {
    if (question.trim() && answer.trim()) added += attempt(question, answer);
    question = '';
    answer = '';
  };
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const qm = line.match(userMark);
    if (qm) {
      flush();
      mode = 'q';
      question = qm[1] || '';
      continue;
    }
    const am = line.match(assistantMark);
    if (am) {
      if (mode === 'q' || mode === 'a') mode = 'a';
      answer = am[1] || '';
      continue;
    }
    if (mode === 'q') question += (question ? '\n' : '') + line;
    else if (mode === 'a') answer += (answer ? '\n' : '') + line;
  }
  flush();
  return added;
}

function extractRow(raw: unknown, attempt: Attempt): number {
  if (Array.isArray(raw)) {
    let added = 0;
    for (const item of raw) added += extractRow(item, attempt);
    return added;
  }
  if (!raw || typeof raw !== 'object') return 0;
  const row = lowerRow(raw as Record<string, unknown>);

  let added = 0;
  let hadTurns = false;
  for (const key of TURN_KEYS) {
    const value = row[key];
    if (!Array.isArray(value)) continue;
    hadTurns = true;
    added += fromTurnList(value, attempt);
  }
  if (hadTurns && added > 0) return added;

  const qField = firstField(row, Q_FIELD_KEYS);
  const aField = firstField(row, A_FIELD_KEYS);
  if (qField && aField) {
    let question = qField.value;
    if (qField.key === 'instruction') {
      const extra = clean(row.input ?? row.context ?? '');
      if (extra) question = `${question}\n${extra}`;
    }
    added += attempt(question, aField.value);
    return added;
  }

  if (!hadTurns) {
    const text = clean(row.text ?? row.content ?? '');
    if (text) added += parseRoleText(text, attempt);
  }
  return added;
}

function parseJsonValue(value: unknown, attempt: Attempt): number {
  if (Array.isArray(value)) {
    let added = 0;
    for (const item of value) added += extractRow(item, attempt);
    return added;
  }
  if (value && typeof value === 'object') {
    const row = lowerRow(value as Record<string, unknown>);
    for (const key of WRAPPER_KEYS) {
      const inner = row[key];
      if (Array.isArray(inner)) {
        let added = 0;
        for (const item of inner) added += extractRow(item, attempt);
        if (added > 0 || inner.length === 0) return added;
      }
    }
    return extractRow(value, attempt);
  }
  return 0;
}

function parseJsonLines(text: string, attempt: Attempt, errors: string[]): number {
  let added = 0;
  let bad = 0;
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line) continue;
    try {
      added += parseJsonValue(JSON.parse(line), attempt);
    } catch {
      bad += 1;
      if (errors.length < 5) errors.push(`تعذّر قراءة السطر ${index + 1} (JSON غير صالح).`);
    }
  }
  return added;
}

function detectDelimiter(text: string): string {
  const sample = text.split(/\r?\n/).find((line) => line.trim()) || '';
  let best = ',';
  let bestCount = 0;
  for (const delimiter of [',', '\t', ';', '|']) {
    const count = sample.split(delimiter).length - 1;
    if (count > bestCount) {
      best = delimiter;
      bestCount = count;
    }
  }
  return best;
}

function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 1; } else { inQuotes = false; }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && field === '') { inQuotes = true; continue; }
    if (char === delimiter) { row.push(field); field = ''; continue; }
    if (char === '\r' || char === '\n') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim())) rows.push(row);
      row = [];
      continue;
    }
    field += char;
  }
  row.push(field);
  if (row.some((cell) => cell.trim())) rows.push(row);
  return rows;
}

function parseCsv(text: string, attempt: Attempt): number {
  const rows = parseDelimited(text.replace(/^\uFEFF/, ''), detectDelimiter(text));
  if (rows.length < 2) return 0;
  const header = rows[0].map((cell) => cell.trim().toLowerCase());
  let qIndex = -1;
  let aIndex = -1;
  for (const key of Q_FIELD_KEYS) { const at = header.indexOf(key); if (at >= 0) { qIndex = at; break; } }
  for (const key of A_FIELD_KEYS) { const at = header.indexOf(key); if (at >= 0 && at !== qIndex) { aIndex = at; break; } }
  if (qIndex < 0 || aIndex < 0) {
    if (header.length < 2) return 0;
    qIndex = 0;
    aIndex = 1;
  }
  let added = 0;
  for (let index = 1; index < rows.length; index += 1) {
    const cells = rows[index];
    added += attempt(cells[qIndex] || '', cells[aIndex] || '');
  }
  return added;
}

export function parseTrainingFile(name: string, text: string): ParsedTrainingFile {
  const pairs: ImportedPair[] = [];
  const seen = new Set<string>();
  const errors: string[] = [];
  let rows = 0;
  const attempt: Attempt = (q, a) => {
    rows += 1;
    return pushPair(pairs, seen, q, a) ? 1 : 0;
  };

  const source = String(text || '').replace(/^\uFEFF/, '');
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (!source.trim()) {
    errors.push('الملف فارغ.');
    return { pairs, rows, skipped: 0, errors };
  }

  if (ext === 'jsonl' || ext === 'ndjson' || ext === 'json' || ext === 'jsonlines') {
    const trimmed = source.trim();
    let parsedWhole = false;
    if (ext === 'json' || trimmed.startsWith('[') || (trimmed.startsWith('{') && !/\}\s*\r?\n\s*\{/.test(trimmed))) {
      try {
        parseJsonValue(JSON.parse(trimmed), attempt);
        parsedWhole = true;
      } catch {
        parsedWhole = false;
      }
    }
    if (!parsedWhole) {
      const before = pairs.length;
      const lineErrors: string[] = [];
      const added = parseJsonLines(source, attempt, lineErrors);
      if (added === 0 && lineErrors.length) errors.push(...lineErrors);
      if (added > 0) errors.push(...lineErrors);
      if (pairs.length === before && !lineErrors.length && ext === 'json') {
        errors.push('تعذّر قراءة ملف JSON.');
      }
    }
  } else if (ext === 'csv' || ext === 'tsv') {
    parseCsv(source, attempt);
  } else if (ext === 'txt' || ext === 'text' || ext === 'md') {
    parseRoleText(source, attempt);
  } else {
    try {
      parseJsonValue(JSON.parse(source.trim()), attempt);
    } catch {
      if (!parseRoleText(source, attempt)) parseCsv(source, attempt);
    }
  }

  return { pairs, rows, skipped: Math.max(0, rows - pairs.length), errors };
}

export function parseTrainingFiles(files: TrainingFileInput[]): TrainingImportResult {
  const pairs: ImportedPair[] = [];
  const seen = new Set<string>();
  const errors: string[] = [];
  let rows = 0;
  const push = (q: string, a: string) => pushPair(pairs, seen, q, a);
  for (const file of files) {
    const parsed = parseTrainingFile(file.name, file.text);
    rows += parsed.rows;
    for (const pair of parsed.pairs) push(pair.q, pair.a);
    for (const error of parsed.errors) errors.push(`${file.name}: ${error}`);
  }
  return { pairs, files: files.length, rows, skipped: Math.max(0, rows - pairs.length), errors };
}
