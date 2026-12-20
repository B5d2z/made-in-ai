import { getIntlLocale, t } from '../i18n';

export const cx = (...parts: Array<string | false | null | undefined>): string => parts.filter(Boolean).join(' ');

export const cleanErrorMessage = (raw: string): string => {
  let text = String(raw || '').trim();
  for (let i = 0; i < 5; i += 1) {
    const next = text
      .replace(/^Error invoking remote method '[^']*':\s*/i, '')
      .replace(/^(?:Uncaught\s+)?(?:Error|TypeError|RangeError|SyntaxError|DOMException):\s*/i, '')
      .trim();
    if (next === text) break;
    text = next;
  }
  return text;
};

export const errorMessage = (error: unknown): string => {
  if (error instanceof Error && error.message) return t(cleanErrorMessage(error.message));
  if (typeof error === 'string' && error) return t(cleanErrorMessage(error));
  return 'حدث خطأ غير متوقع';
};

export const maskKey = (key: string): string => {
  const trimmed = key.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 6) return '••••••';
  return `••••••••${trimmed.slice(-4)}`;
};

export const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(bytes >= 1e10 ? 0 : 1)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
};

export const formatParams = (value: number): string => {
  if (!value) return 'الحجم غير معروف';
  return value >= 1e9 ? `${(value / 1e9).toFixed(1).replace('.0', '')}B` : `${Math.round(value / 1e6)}M`;
};

export const formatNumber = (value: number): string => new Intl.NumberFormat('en-US').format(value);

export const formatDate = (timestamp: number, withTime = false): string => {
  if (!timestamp || !Number.isFinite(timestamp)) return '—';
  try {
    return new Intl.DateTimeFormat(getIntlLocale(), withTime
      ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
      : { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(timestamp));
  } catch {
    return new Date(timestamp).toLocaleDateString(getIntlLocale());
  }
};

export const relativeTime = (timestamp: number): string => {
  if (!timestamp) return '—';
  const diff = Date.now() - timestamp;
  const minutes = Math.round(diff / 60_000);
  if (minutes < 1) return 'الآن';
  if (minutes < 60) return `قبل ${minutes} د`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `قبل ${hours} س`;
  const days = Math.round(hours / 24);
  if (days < 30) return `قبل ${days} ي`;
  return formatDate(timestamp);
};

export const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));

export const uid = (prefix = 'id'): string => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

export function guessParamsFromId(id: string): number {
  const match = id.match(/(\d+(?:\.\d+)?)\s*([bm])(?![a-z])/i);
  if (!match) return 0;
  return Number.parseFloat(match[1]) * (match[2].toLowerCase() === 'b' ? 1e9 : 1e6);
}

export const downloadBlob = (name: string, content: string, type = 'text/plain;charset=utf-8') => {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
