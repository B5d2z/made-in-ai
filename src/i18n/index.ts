import en from './en.json';

export type Locale = 'ar' | 'en';
type Entry = string | { one: string; other: string };

const LANG_KEY = 'mia_lang';
const DICT = en as Record<string, Entry>;

function readStoredLocale(): Locale {
  if (typeof window === 'undefined') return 'ar';
  try {
    return localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'ar';
  } catch {
    return 'ar';
  }
}

let current: Locale = readStoredLocale();

export function getLocale(): Locale {
  return current;
}

export function getIntlLocale(): string {
  return current === 'en' ? 'en-US' : 'ar';
}

export function isRtl(): boolean {
  return current !== 'en';
}

export function applyDocumentLocale(locale: Locale): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.lang = locale === 'en' ? 'en' : 'ar';
  root.dir = locale === 'en' ? 'ltr' : 'rtl';
  root.classList.toggle('lang-en', locale === 'en');
}

export function setLocalePreference(locale: Locale): void {
  current = locale;
  try {
    localStorage.setItem(LANG_KEY, locale);
  } catch {}
  applyDocumentLocale(locale);
}

export function t(text: string, args?: unknown[]): string {
  const entry = current === 'en' ? DICT[text] : undefined;
  let template: string;
  if (entry === undefined) template = text;
  else if (typeof entry === 'string') template = entry;
  else {
    const count = args && typeof args[0] === 'number' ? args[0] : 2;
    template = Math.abs(count) === 1 ? entry.one : entry.other;
  }
  if (!args || !args.length) return template;
  return template.replace(/\{(\d+)\}/g, (match, index: string) => {
    const i = Number(index);
    return i < args.length ? String(args[i]) : match;
  });
}

export function localize(text: string | null | undefined): string {
  if (!text) return '';
  if (current !== 'en') return text;
  const source = String(text);
  let match = source.match(/^السطر\s+(\d+):\s*([\s\S]*)$/);
  if (match) {
    let detail = match[2];
    const invalid = detail.match(/^JSON غير صالح\s*\(توقع\s*'(.+?)'\s*أو\s*'(.+?)'\)\.?$/);
    if (invalid) detail = `Invalid JSON (expected '${invalid[1]}' or '${invalid[2]}').`;
    return `Line ${match[1]}: ${detail}`;
  }
  match = source.match(/^الصف\s+(\d+):\s*العمود\s+"([^"]+)"\s+فارغ ولا يحتوي نصاً\.?$/);
  if (match) return `Row ${match[1]}: Column "${match[2]}" is empty and contains no text.`;
  match = source.match(/^الصف\s+(\d+):\s*([\s\S]*)$/);
  if (match) return `Row ${match[1]}: ${match[2]}`;
  return t(source);
}

applyDocumentLocale(current);

export default t;
