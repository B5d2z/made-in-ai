import { create } from 'zustand';
import {
  insertNotification, loadNotifications, markAllNotificationsRead, markNotificationRead,
  saveNotifications, unreadCount, type AppNotification, type NotifyFeature, type NotifyKind,
} from '../services/notifications';

type NotifyInput = {
  key: string;
  kind: NotifyKind;
  title: string;
  body: string;
  projectId?: string;
  name?: string;
  detail?: string;
  version?: string;
  features?: NotifyFeature[];
};

type NotifyState = {
  items: AppNotification[];
  open: boolean;
  hydrate: () => void;
  setOpen: (open: boolean) => void;
  push: (input: NotifyInput) => AppNotification | null;
  markRead: (id: string) => void;
  markAllRead: () => void;
  clearAll: () => void;
};

function persist(items: AppNotification[]) {
  saveNotifications(items);
  return items;
}

export const useNotifyStore = create<NotifyState>((set, get) => ({
  items: loadNotifications(),
  open: false,
  hydrate: () => set({ items: loadNotifications() }),
  setOpen: (open) => set({ open }),
  push: (input) => {
    const next: AppNotification = {
      id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
      key: input.key,
      kind: input.kind,
      title: input.title,
      body: input.body,
      at: Date.now(),
      read: false,
      ...(input.projectId ? { projectId: input.projectId } : {}),
      ...(input.name ? { name: input.name } : {}),
      ...(input.detail ? { detail: input.detail } : {}),
      ...(input.version ? { version: input.version } : {}),
      ...(input.features?.length ? { features: input.features } : {}),
    };
    const items = insertNotification(get().items, next);
    if (items === get().items) return get().items.find((item) => item.key === input.key) || null;
    set({ items: persist(items) });
    return next;
  },
  markRead: (id) => set((state) => ({ items: persist(markNotificationRead(state.items, id)) })),
  markAllRead: () => set((state) => ({ items: persist(markAllNotificationsRead(state.items)) })),
  clearAll: () => set({ items: persist([]) }),
}));

export const notifyUnread = () => unreadCount(useNotifyStore.getState().items);

export function notifyUpdateAvailable(version: string) {
  return useNotifyStore.getState().push({
    key: `update-available:${version}`,
    kind: 'update-available',
    title: 'يتوفر تحديث جديد',
    body: `الإصدار ${version} جاهز للتثبيت.`,
    version,
  });
}

export function notifyUpdateInstalled(version: string, features: NotifyFeature[] = []) {
  return useNotifyStore.getState().push({
    key: `update-installed:${version}`,
    kind: 'update-installed',
    title: 'تم تثبيت التحديث',
    body: `اطّلع على مزايا الإصدار ${version}.`,
    version,
    features,
  });
}

export function notifyTrainDone(projectId: string, name: string) {
  return useNotifyStore.getState().push({
    key: `train-done:${projectId}:${Date.now()}`,
    kind: 'train-done',
    title: 'اكتمل تدريب النموذج',
    body: `النموذج «${name}» جاهز للاختبار.`,
    projectId,
    name,
  });
}

export function notifyTrainFailed(projectId: string, name: string, detail?: string) {
  const reason = detail?.trim();
  return useNotifyStore.getState().push({
    key: `train-failed:${projectId}:${Date.now()}`,
    kind: 'train-failed',
    title: 'فشل التدريب',
    body: reason ? `تعذّر إكمال تدريب «${name}»: ${reason}` : `تعذّر إكمال تدريب «${name}».`,
    projectId,
    name,
    ...(reason ? { detail: reason } : {}),
  });
}
