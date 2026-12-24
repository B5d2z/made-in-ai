export type NotifyKind = 'update-available' | 'update-installed' | 'train-done' | 'train-failed';

export type NotifyFeature = { ar: string; en: string };

export type AppNotification = {
  id: string;
  key: string;
  kind: NotifyKind;
  title: string;
  body: string;
  at: number;
  read: boolean;
  projectId?: string;
  name?: string;
  detail?: string;
  version?: string;
  features?: NotifyFeature[];
};

export const NOTIFY_KEY = 'mia_notifications';
const LIMIT = 80;

type StoreLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

function storage(): StoreLike | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

function cleanFeature(value: unknown): NotifyFeature | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  const ar = typeof item.ar === 'string' ? item.ar.trim() : '';
  const en = typeof item.en === 'string' ? item.en.trim() : '';
  if (!ar && !en) return null;
  return { ar: ar || en, en: en || ar };
}

export function normalizeNotification(value: unknown): AppNotification | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  const kind = item.kind;
  if (kind !== 'update-available' && kind !== 'update-installed' && kind !== 'train-done' && kind !== 'train-failed') return null;
  const id = typeof item.id === 'string' ? item.id.trim() : '';
  const key = typeof item.key === 'string' ? item.key.trim() : '';
  const title = typeof item.title === 'string' ? item.title.trim() : '';
  const body = typeof item.body === 'string' ? item.body.trim() : '';
  const at = typeof item.at === 'number' && Number.isFinite(item.at) ? item.at : 0;
  if (!id || !key || !title || !at) return null;
  const features = Array.isArray(item.features) ? item.features.map(cleanFeature).filter((entry): entry is NotifyFeature => !!entry) : undefined;
  return {
    id,
    key,
    kind,
    title,
    body,
    at,
    read: !!item.read,
    ...(typeof item.projectId === 'string' && item.projectId ? { projectId: item.projectId } : {}),
    ...(typeof item.name === 'string' && item.name.trim() ? { name: item.name.trim() } : {}),
    ...(typeof item.detail === 'string' && item.detail.trim() ? { detail: item.detail.trim() } : {}),
    ...(typeof item.version === 'string' && item.version ? { version: item.version } : {}),
    ...(features && features.length ? { features } : {}),
  };
}

export function loadNotifications(): AppNotification[] {
  const store = storage();
  if (!store) return [];
  try {
    const raw = store.getItem(NOTIFY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeNotification).filter((item): item is AppNotification => !!item).slice(0, LIMIT);
  } catch {
    return [];
  }
}

export function saveNotifications(items: AppNotification[]): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(NOTIFY_KEY, JSON.stringify(items.slice(0, LIMIT)));
  } catch {}
}

export function unreadCount(items: AppNotification[]): number {
  return items.reduce((count, item) => count + (item.read ? 0 : 1), 0);
}

export function shouldDedupe(kind: NotifyKind): boolean {
  return kind === 'update-available' || kind === 'update-installed';
}

export function insertNotification(items: AppNotification[], next: AppNotification): AppNotification[] {
  if (shouldDedupe(next.kind) && items.some((item) => item.key === next.key)) return items;
  return [next, ...items.filter((item) => item.id !== next.id)].slice(0, LIMIT);
}

export function markNotificationRead(items: AppNotification[], id: string): AppNotification[] {
  return items.map((item) => item.id === id ? { ...item, read: true } : item);
}

export function markAllNotificationsRead(items: AppNotification[]): AppNotification[] {
  return items.map((item) => item.read ? item : { ...item, read: true });
}
