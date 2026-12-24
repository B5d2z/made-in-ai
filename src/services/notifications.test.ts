import { beforeEach, describe, expect, it } from 'vitest';
import {
  insertNotification, loadNotifications, markAllNotificationsRead, markNotificationRead,
  NOTIFY_KEY, saveNotifications, unreadCount, type AppNotification,
} from './notifications';

const memory = new Map<string, string>();

beforeEach(() => {
  memory.clear();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => { memory.set(key, String(value)); },
      removeItem: (key: string) => { memory.delete(key); },
    },
  });
});

function item(patch: Partial<AppNotification> = {}): AppNotification {
  return {
    id: patch.id || 'n1',
    key: patch.key || 'train-done:p1:1',
    kind: patch.kind || 'train-done',
    title: patch.title || 'اكتمل تدريب النموذج',
    body: patch.body || 'جاهز',
    at: patch.at || 1,
    read: patch.read ?? false,
    ...patch,
  };
}

describe('in-app notifications', () => {
  it('persists history locally and restores unread items', () => {
    const items = [item({ id: 'a' }), item({ id: 'b', read: true, key: 'train-failed:p1:2', kind: 'train-failed' })];
    saveNotifications(items);
    expect(memory.get(NOTIFY_KEY)).toContain('"id":"a"');
    expect(loadNotifications()).toEqual(items);
    expect(unreadCount(loadNotifications())).toBe(1);
  });

  it('dedupes update notices and keeps later training events', () => {
    const first = insertNotification([], item({ id: 'u1', key: 'update-available:0.9.0', kind: 'update-available', title: 'يتوفر تحديث جديد' }));
    const again = insertNotification(first, item({ id: 'u2', key: 'update-available:0.9.0', kind: 'update-available', title: 'يتوفر تحديث جديد' }));
    expect(again).toHaveLength(1);
    const trained = insertNotification(again, item({ id: 't1', key: 'train-done:p1:9' }));
    const trainedAgain = insertNotification(trained, item({ id: 't2', key: 'train-done:p1:10' }));
    expect(trainedAgain.map((entry) => entry.id)).toEqual(['t2', 't1', 'u1']);
  });

  it('marks one or all items as read and can clear history', () => {
    const items = [item({ id: 'a' }), item({ id: 'b', key: 'k2' })];
    expect(unreadCount(markNotificationRead(items, 'a'))).toBe(1);
    expect(unreadCount(markAllNotificationsRead(items))).toBe(0);
    saveNotifications([]);
    expect(loadNotifications()).toEqual([]);
  });

  it('ignores damaged stored records', () => {
    memory.set(NOTIFY_KEY, JSON.stringify([{ id: 'bad' }, item({ id: 'ok' })]));
    expect(loadNotifications().map((entry) => entry.id)).toEqual(['ok']);
  });
});
