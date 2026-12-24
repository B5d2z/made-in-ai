import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, CheckCheck, CircleAlert, CircleCheck, Sparkles, Trash2, ArrowUpCircle } from 'lucide-react';
import { getLocale, t } from '../i18n';
import { cx, relativeTime } from '../shared/utils';
import type { AppNotification } from '../services/notifications';
import { unreadCount } from '../services/notifications';
import { useAppStore } from '../store/useAppStore';
import { useNotifyStore } from '../store/useNotifyStore';
import { openUpdateDialog, showInstalledNews } from './Updates';
import { Button } from './ui';

function iconFor(kind: AppNotification['kind']) {
  if (kind === 'train-done') return CircleCheck;
  if (kind === 'train-failed') return CircleAlert;
  if (kind === 'update-installed') return Sparkles;
  return ArrowUpCircle;
}

function featureLines(item: AppNotification): string[] {
  if (item.kind !== 'update-installed' || !item.features?.length) return [];
  const locale = getLocale();
  return item.features.map((feature) => feature[locale] || feature.ar || feature.en).filter(Boolean).slice(0, 4);
}

function projectName(item: AppNotification): string {
  if (item.name) return item.name;
  if (!item.projectId) return '';
  return useAppStore.getState().projects.find((project) => project.id === item.projectId)?.name || '';
}

function titleOf(item: AppNotification): string {
  if (item.kind === 'update-available') return t('يتوفر تحديث جديد');
  if (item.kind === 'update-installed') return t('تم تثبيت التحديث');
  if (item.kind === 'train-done') return t('اكتمل تدريب النموذج');
  if (item.kind === 'train-failed') return t('فشل التدريب');
  return item.title;
}

function bodyOf(item: AppNotification): string {
  if (item.kind === 'update-available') return t('الإصدار {0} جاهز للتثبيت.', [item.version || '']);
  if (item.kind === 'update-installed') return t('اطّلع على مزايا الإصدار {0}.', [item.version || '']);
  const name = projectName(item);
  if (item.kind === 'train-done') return t('النموذج «{0}» جاهز للاختبار.', [name]);
  if (item.kind === 'train-failed') {
    return item.detail
      ? t('تعذّر إكمال تدريب «{0}»: {1}', [name, item.detail])
      : t('تعذّر إكمال تدريب «{0}».', [name]);
  }
  return item.body;
}

export function NotifyBell() {
  const items = useNotifyStore((state) => state.items);
  const open = useNotifyStore((state) => state.open);
  const setOpen = useNotifyStore((state) => state.setOpen);
  const markRead = useNotifyStore((state) => state.markRead);
  const markAllRead = useNotifyStore((state) => state.markAllRead);
  const clearAll = useNotifyStore((state) => state.clearAll);
  const navigate = useNavigate();
  const rootRef = useRef<HTMLDivElement>(null);
  const unread = unreadCount(items);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, setOpen]);

  const activate = (item: AppNotification) => {
    markRead(item.id);
    setOpen(false);
    if (item.kind === 'update-available') {
      openUpdateDialog();
      return;
    }
    if (item.kind === 'update-installed') {
      showInstalledNews(item.features || []);
      return;
    }
    if (item.projectId) navigate(`/projects/${item.projectId}`);
  };

  return (
    <div className="notify-root" ref={rootRef}>
      <button
        type="button"
        className={cx('notify-bell', open && 'open', unread > 0 && 'has-unread')}
        aria-label="الإشعارات"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen(!open)}
      >
        <Bell size={17} />
        {unread > 0 && <em className="notify-count">{unread > 99 ? '99+' : unread}</em>}
      </button>
      {open && (
        <div className="notify-panel" role="dialog" aria-label="الإشعارات">
          <div className="notify-head">
            <strong>الإشعارات</strong>
            <div className="notify-actions">
              <Button size="sm" variant="ghost" icon={CheckCheck} onClick={markAllRead} disabled={!unread}>تعليم الكل كمقروء</Button>
              <Button size="sm" variant="ghost" icon={Trash2} onClick={clearAll} disabled={!items.length}>مسح الكل</Button>
            </div>
          </div>
          <div className="notify-list">
            {!items.length && <p className="notify-empty">لا توجد إشعارات بعد.</p>}
            {items.map((item) => {
              const Icon = iconFor(item.kind);
              const lines = featureLines(item);
              return (
                <button
                  type="button"
                  key={item.id}
                  className={cx('notify-item', !item.read && 'unread', item.kind === 'train-failed' && 'failed')}
                  onClick={() => activate(item)}
                >
                  <span className="notify-icon"><Icon size={16} /></span>
                  <span className="notify-copy" dir="auto">
                    <b>{titleOf(item)}</b>
                    <span>{bodyOf(item)}</span>
                    {lines.map((line, index) => <small key={index}>{line}</small>)}
                    <time dateTime={new Date(item.at).toISOString()}>{relativeTime(item.at)}</time>
                  </span>
                  {!item.read && <i className="notify-dot" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
