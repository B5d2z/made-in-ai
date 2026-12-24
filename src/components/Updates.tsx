import { useEffect } from 'react';
import { ArrowUpCircle, CheckCircle2, Download, RefreshCw, Sparkles } from 'lucide-react';
import { create } from 'zustand';
import { getLocale } from '../i18n';
import { api } from '../services/bridge';
import { BRAND } from '../shared/catalog';
import type { UpdateNews, UpdateResult } from '../shared/types';
import { flushConfig, useAppStore } from '../store/useAppStore';
import { notifyUpdateAvailable, notifyUpdateInstalled } from '../store/useNotifyStore';
import { toast, useUiStore } from '../store/useUiStore';
import { Button, Card, Modal, Progress, Spinner } from './ui';

type UpdateState = {
  status: UpdateResult['status'] | 'checking' | 'idle';
  version?: string;
  sha?: string;
  dialog: boolean;
  news: UpdateNews | null;
  error?: string;
  progress?: { stage: string; percent: number };
};

const stages: Record<string, string> = {
  download: 'تنزيل التحديث', verify: 'التحقق من الملفات', packages: 'تثبيت الحزم', build: 'بناء الواجهة',
  python: 'تحديث مكتبات Python', restart: 'إعادة تشغيل البرنامج',
};

const useUpdate = create<UpdateState>(() => ({ status: 'idle', dialog: false, news: null }));
const set = useUpdate.setState;

const labels: Record<UpdateState['status'], string> = {
  idle: 'تحقق من أحدث نسخة على GitHub.',
  checking: 'جارٍ التحقق من التحديثات…',
  current: 'أنت تستخدم أحدث نسخة.',
  available: 'يتوفر تحديث جديد',
  installing: 'جارٍ تجهيز التحديث. سيُعاد فتح التطبيق تلقائياً.',
  busy: 'انتظر انتهاء التدريب أو التنزيل أو التوليد ثم أعد المحاولة.',
  offline: 'تعذّر الاتصال بـ GitHub. تحقق من اتصالك وأعد المحاولة.',
  changed: 'تغيّرت النسخة المتاحة. تحقّق من جديد.',
  modified: 'احفظ تعديلاتك المحلية في Git وتأكد أن فرع main يمكن تحديثه مباشرة.',
  failed: 'لم يكتمل التحديث. أعد المحاولة من الإعدادات.',
  unsupported: 'التحديث المباشر متاح لنسخة ويندوز التي تعمل من مجلد المشروع.',
};

async function check() {
  const { status } = useUpdate.getState();
  if (status === 'checking' || status === 'installing') return;
  set({ status: 'checking', version: undefined, sha: undefined });
  try {
    const result = await api.checkUpdate();
    set(result);
    if (result.status === 'available' && result.version) notifyUpdateAvailable(result.version);
  }
  catch { set({ status: 'offline' }); }
}

async function install() {
  const { status, sha } = useUpdate.getState();
  if (status !== 'available' || !sha) return;
  set({ status: 'installing', error: undefined, progress: undefined });
  const off = api.onUpdateProgress?.((progress) => set({ progress }));
  try {
    if (!await flushConfig()) { set({ status: 'available' }); return; }
    set(await api.installUpdate(sha));
  } catch (error) { set({ status: 'failed', error: String(error) }); }
  finally { off?.(); }
}

function open() {
  const { status } = useUpdate.getState();
  set({ dialog: true });
  if (status !== 'available') void check();
}

export function openUpdateDialog() {
  open();
}

export function showInstalledNews(features: UpdateNews['features']) {
  set({ news: { show: true, failed: false, features } });
}

function Status() {
  const { status, version, sha, progress, error } = useUpdate();
  return (
    <div className="update-status" role="status">
      <span>{labels[status]}</span>
      {status === 'installing' && progress && <><Progress value={progress.percent} /><span className="hint">{`${stages[progress.stage] || progress.stage} · ${progress.percent}%`}</span></>}
      {status === 'failed' && error && <pre className="train-log ltr">{error}</pre>}
      {status === 'available' && <b dir="ltr">v{version} · {sha?.slice(0, 7)}</b>}
    </div>
  );
}

export function SidebarUpdate() {
  const { status } = useUpdate();
  const available = status === 'available';
  return (
    <button type="button" className={'nav-item update-link' + (available ? ' ready' : '')} onClick={open}>
      {status === 'checking' || status === 'installing' ? <Spinner size={16} /> : <ArrowUpCircle size={17} />}
      <span>{available ? 'تحديث متاح' : 'تحديث التطبيق'}</span>
      {available && <i />}
    </button>
  );
}

export function UpdateCard() {
  const { status } = useUpdate();
  return (
    <Card>
      <div className="block-row update-row">
        <div>
          <strong>تحديث التطبيق</strong> <span className="foot-version" dir="ltr">v{BRAND.version}</span>
          <Status />
        </div>
        {status === 'available'
          ? <Button icon={Download} variant="primary" onClick={open}>تحديث الآن</Button>
          : <Button icon={RefreshCw} loading={status === 'checking' || status === 'installing'} onClick={() => void check()}>التحقق من التحديثات</Button>}
      </div>
    </Card>
  );
}

let started = false;
export function UpdateHost() {
  const { status, dialog, news } = useUpdate();
  const tour = useUiStore(state => state.tourOpen);
  const installing = status === 'installing';
  useEffect(() => {
    if (!api.updateStartup || !api.checkUpdate) return;
    const settings = useAppStore.getState().settings;
    if ((settings.language === 'en' ? 'en' : 'ar') !== getLocale()) return;
    if (!started) {
      started = true;
      void api.updateStartup().then(result => {
        if (result?.failed) toast(labels.failed, 'error');
        if (result?.show) {
          set({ news: result });
          notifyUpdateInstalled(BRAND.version, result.features || []);
        }
      }).catch(() => {});
      void check();
    }
    const timer = window.setInterval(() => {
      if (!useUpdate.getState().dialog) void check();
    }, 6 * 60 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);
  const close = () => { if (!installing) set({ dialog: false }); };
  const dismiss = () => set({ news: null });
  return (
    <>
      <Modal open={dialog} title="تحديث التطبيق" icon={ArrowUpCircle} width={490} onClose={close}
        footer={<div className="profile-actions update-foot">
          {!installing && <Button variant="ghost" onClick={close}>إغلاق</Button>}
          {status === 'available'
            ? <Button icon={Download} variant="primary" onClick={() => void install()}>تثبيت وإعادة التشغيل</Button>
            : status !== 'unsupported' && <Button loading={installing || status === 'checking'} icon={RefreshCw} onClick={() => void check()}>
                {installing ? 'جارٍ التجهيز…' : 'التحقق من التحديثات'}
              </Button>}
        </div>}>
        <div className="update-meta">MADE IN AI · v{BRAND.version}</div>
        <Status />
        {status === 'available' && <p className="hint">سيتم تحديث ملفات التطبيق من GitHub وإعادة تشغيله. احفظ عملك أولاً، بما فيه المحادثات المؤقتة.</p>}
      </Modal>
      <Modal open={!!news && !dialog && !tour} title={`ما الجديد؟ · ${BRAND.version}`} icon={Sparkles} width={540} onClose={dismiss}
        footer={<div className="profile-actions update-foot">
          <Button variant="ghost" onClick={dismiss}>إغلاق</Button>
          <Button variant="primary" onClick={dismiss}>متابعة</Button>
        </div>}>
        <div className="update-meta">MADE IN AI · v{BRAND.version}</div>
        <div className="update-news" dir={getLocale() === 'en' ? 'ltr' : 'rtl'}>
          {news?.features.map((feature, index) => <p key={index}><CheckCircle2 size={17} />{feature[getLocale()]}</p>)}
          <p><CheckCircle2 size={17} />تحسينات في الأداء والاستقرار وحلّ بعض المشكلات.</p>
        </div>
      </Modal>
    </>
  );
}
