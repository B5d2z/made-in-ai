import { Hardware } from '../components/Hardware';
import { McpCard } from "../components/McpCard";
import { useEffect, useRef, useState } from 'react';
import {
  CircleAlert, CircleCheck, Cpu, Download, FolderOpen, HardDrive, Image as ImageIcon, Info, Languages, Palette, Play, RefreshCw, RotateCcw, Save,
  Settings2, ShieldCheck, Terminal, Upload,
} from 'lucide-react';
import { UpdateCard } from '../components/Updates';
import { Logo, Wordmark } from '../components/Brand';
import { Button, Card, CardHead, Field, Input, KeyValue, Segmented, Slider, Spinner, Switch, Tag } from '../components/ui';
import { getLocale, setLocalePreference, type Locale } from '../i18n';
import { BRAND } from '../shared/catalog';
import type { EnvReport } from '../shared/types';
import { cx, errorMessage, formatBytes } from '../shared/utils';
import { api } from '../services/bridge';
import { isLogoData, logoPng } from '../services/logo';
import { flushConfig, useAppStore } from '../store/useAppStore';
import { toast, useUiStore } from '../store/useUiStore';

type SettingsTab = 'general' | 'appearance' | 'about';

const DEFAULTS = { glass: 18, fontSize: 14, reduceMotion: false };

function XIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

export function Settings() {
  const settings = useAppStore((state) => state.settings);
  const hwInfo = useAppStore((state) => state.hwInfo);
  const hwLoading = useAppStore((state) => state.hwLoading);
  const encryptionAvailable = useAppStore((state) => state.encryptionAvailable);
  const loadHwInfo = useAppStore((state) => state.loadHwInfo);
  const updateSettings = useAppStore((state) => state.updateSettings);
  const openTour = useUiStore((state) => state.openTour);

  const [tab, setTab] = useState<SettingsTab>('general');
  const [pyDraft, setPyDraft] = useState(settings.py || '');
  const [picking, setPicking] = useState(false);
  const [logoBusy, setLogoBusy] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);

  const [envBusy, setEnvBusy] = useState<'check' | 'install' | null>(null);
  const [envReport, setEnvReport] = useState<EnvReport | null>(null);
  const [envChecked, setEnvChecked] = useState(false);
  const [envLog, setEnvLog] = useState<string[]>([]);
  const [envLogOpen, setEnvLogOpen] = useState(false);
  const logRef = useRef<HTMLPreElement>(null);

  const glass = typeof settings.glass === 'number' ? settings.glass : DEFAULTS.glass;
  const fontSize = typeof settings.fontSize === 'number' ? settings.fontSize : DEFAULTS.fontSize;
  const reduceMotion = settings.reduceMotion ?? DEFAULTS.reduceMotion;
  const workspace = settings.ws || hwInfo?.ws || '';

  useEffect(() => { if (!hwInfo) void loadHwInfo(); }, [hwInfo, loadHwInfo]);

  useEffect(() => { setPyDraft(settings.py || ''); }, [settings.py]);

  useEffect(() => {
    const off = api.onEnvLog((message) => {
      setEnvLog((previous) => [...previous.slice(-400), String(message)]);
    });
    return () => { if (typeof off === 'function') off(); };
  }, []);

  useEffect(() => {
    const element = logRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [envLog]);

  const pickWorkspace = async () => {
    if (picking) return;
    setPicking(true);
    try {
      const dir = await api.pickDir();
      if (!dir) return;
      updateSettings({ ws: dir });
      flushConfig();
      void loadHwInfo(true);
      toast('تم تغيير مساحة العمل. ستُستخدم للمشاريع والبيانات الجديدة.', 'success');
    } catch (error) {
      toast('تعذّر اختيار المجلد: ' + errorMessage(error), 'error');
    } finally {
      setPicking(false);
    }
  };

  const resetWorkspace = () => {
    updateSettings({ ws: '' });
    flushConfig();
    void loadHwInfo(true);
    toast('أُعيدت مساحة العمل إلى الموقع الافتراضي.', 'info');
  };

  const savePython = () => {
    const value = pyDraft.trim();
    if (value === (settings.py || '')) return;
    updateSettings({ py: value });
    flushConfig();
    void loadHwInfo(true);
    toast(value ? 'حُفظ مسار Python.' : 'أُعيد مسار Python إلى الافتراضي.', 'success');
  };

  const runCheck = async () => {
    if (envBusy) return;
    setEnvBusy('check');
    setEnvChecked(false);
    setEnvReport(null);
    try {
      const report = await api.envCheck();
      setEnvReport(report);
      setEnvChecked(true);
      void loadHwInfo(true);
      toast(report.ok ? 'بيئة التدريب جاهزة.' : (report.msg || 'بيئة التدريب غير مكتملة.'), report.ok ? 'success' : 'error');
    } catch (error) {
      const message = errorMessage(error);
      setEnvReport({ ok: false, msg: message });
      setEnvChecked(true);
      toast('تعذّر فحص البيئة: ' + message, 'error');
    } finally {
      setEnvBusy(null);
    }
  };

  const runInstall = async () => {
    if (envBusy) return;
    setEnvBusy('install');
    setEnvLog([]);
    setEnvLogOpen(true);
    try {
      const ok = await api.envInstall();
      toast(ok ? 'اكتمل تثبيت المتطلبات. أعد فحص البيئة للتأكد.' : 'فشل تثبيت المتطلبات. راجع السجل للأسباب.', ok ? 'success' : 'error');
      if (ok) {
        const report = await api.envCheck();
        setEnvReport(report);
        setEnvChecked(true);
        void loadHwInfo(true);
      }
    } catch (error) {
      setEnvLog((previous) => [...previous, errorMessage(error)]);
      toast('تعذّر التثبيت: ' + errorMessage(error), 'error');
    } finally {
      setEnvBusy(null);
    }
  };

  const customLogo = typeof settings.logo === 'string' && settings.logo.startsWith('data:image/') ? settings.logo : '';
  const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif', 'image/svg+xml'];
  const LOGO_MAX_BYTES = 2 * 1024 * 1024;

  const readLogoFile = (file: File) => new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('تعذّر قراءة ملف الشعار.'));
    reader.readAsDataURL(file);
  });

  const handleLogoFile = async (file: File | undefined) => {
    if (!file || logoBusy) return;
    setLogoError(null);
    const allowedType = LOGO_TYPES.includes(file.type.toLowerCase()) || /\.(png|jpe?g|webp|gif|svg)$/i.test(file.name);
    if (!allowedType) {
      const message = 'صيغة الشعار غير مدعومة. استخدم PNG أو JPG أو WebP أو SVG.';
      setLogoError(message);
      toast(message, 'error');
      return;
    }
    if (file.size > LOGO_MAX_BYTES) {
      const message = 'حجم الشعار كبير. الحد الأقصى 2 ميجابايت.';
      setLogoError(message);
      toast(message, 'error');
      return;
    }
    setLogoBusy(true);
    try {
      const dataUrl = await readLogoFile(file);
      if (!isLogoData(dataUrl)) {
        throw new Error('الملف المختار ليس صورة شعار صالحة.');
      }
      const logo = await logoPng(dataUrl);
      updateSettings({ logo, logoName: file.name });
      if (!await flushConfig()) {
        updateSettings({ logo: settings.logo, logoName: settings.logoName });
        return;
      }
      toast('تم حفظ شعار التطبيق.', 'success');
    } catch (error) {
      const message = errorMessage(error);
      setLogoError(message);
      toast(message, 'error');
    } finally {
      setLogoBusy(false);
    }
  };

  const resetLogo = async () => {
    if (logoBusy) return;
    setLogoError(null);
    setLogoBusy(true);
    updateSettings({ logo: '', logoName: '' });
    if (await flushConfig()) toast('أُعيد شعار MADE IN AI الافتراضي.', 'info');
    else updateSettings({ logo: settings.logo, logoName: settings.logoName });
    setLogoBusy(false);
  };

  const resetAppearance = () => {
    updateSettings({ ...DEFAULTS });
    toast('أُعيدت إعدادات المظهر إلى الافتراضي.', 'info');
  };

  const changeLanguage = async (value: Locale) => {
    if (value === getLocale()) return;
    updateSettings({ language: value });
    await flushConfig();
    setLocalePreference(value);
    window.location.reload();
  };

  const defaultWorkspace = !settings.ws;
  const locale = getLocale();

  return (
    <div className="page-inner settings-page">
      <div className="page-head">
        <div>
          <h1>الإعدادات</h1>
          <p className="sub">اضبط مساحة العمل وبيئة التدريب ومظهر التطبيق. كل التغييرات تُحفظ تلقائياً على جهازك.</p>
        </div>
        <div className="head-actions">
          <Segmented<SettingsTab>
            value={tab}
            onChange={setTab}
            options={[
              { value: 'general', label: 'عام', icon: Settings2 },
              { value: 'appearance', label: 'المظهر', icon: Palette },
              { value: 'about', label: 'حول', icon: Info },
            ]}
          />
        </div>
      </div>

      {tab === 'general' && (
        <div className="settings-layout">
          <div className="settings-main">
            <UpdateCard />
            <McpCard />
            <Hardware settings />
            <Card>
              <CardHead
                title="لغة الواجهة"
                icon={Languages}
                hint="تُطبَّق فوراً على كل الصفحات"
              />
              <div className="setting-row">
                <div>
                  <b>لغة التطبيق</b>
                  <span>تُستخدم هذه اللغة للواجهة والأسئلة المحلية الجديدة. تبقى أمثلتك المحفوظة بلغتها الأصلية.</span>
                </div>
                <Segmented<Locale>
                  value={locale}
                  onChange={(value) => void changeLanguage(value)}
                  options={[
                    { value: 'ar', label: 'العربية' },
                    { value: 'en', label: 'English' },
                  ]}
                />
              </div>
            </Card>

            <Card>
              <CardHead
                title="مساحة العمل"
                icon={FolderOpen}
                hint="المكان الذي تُحفظ فيه المشاريع والبيانات والنماذج"
                actions={<Tag tone={defaultWorkspace ? 'neutral' : 'silver'}>{defaultWorkspace ? 'الموقع الافتراضي' : 'مجلد مخصص'}</Tag>}
              />
              <div className="ws-current">
                <span className="ws-current-ico"><FolderOpen size={18} /></span>
                <div>
                  <small>المسار الحالي</small>
                  <code className="ltr" title={workspace}>{workspace || '…'}</code>
                </div>
              </div>
              <p className="settings-note">
                يحتوي هذا المجلد على أربعة أقسام: <b>Projects</b> لكل مشروع، <b>Downloads</b> للنماذج المنزَّلة من Hugging Face،
                {' '}<b>Datasets</b> لملفات التدريب، و<b>Exports</b> للنسخ المصدَّرة. تغيير المساحة يسري على المشاريع والبيانات الجديدة،
                ويمكنك دائماً تصفّح الحالي من صفحة المكتبة.
              </p>
              <div className="row-actions">
                <Button variant="primary" icon={FolderOpen} loading={picking} onClick={() => void pickWorkspace()}>تغيير المجلد</Button>
                {!defaultWorkspace && (
                  <Button icon={RotateCcw} onClick={resetWorkspace}>استعادة الافتراضي</Button>
                )}
              </div>
            </Card>

            <Card>
              <CardHead
                title="بيئة التدريب (Python)"
                icon={Terminal}
                hint="Python + PyTorch للمحرّك المحلي"
                actions={(
                  <Button
                    variant="ghost"
                    size="icon"
                    icon={RefreshCw}
                    loading={hwLoading}
                    onClick={() => void loadHwInfo(true)}
                    aria-label="تحديث معلومات الجهاز"
                  />
                )}
              />
              <Field
                label="مسار Python"
                hint="اتركه فارغاً لاستخدام Python الافتراضي في النظام. مثال: C:\Python312\python.exe"
              >
                <div className="input-action">
                  <Input
                    dir="ltr"
                    placeholder="python"
                    value={pyDraft}
                    onChange={(event) => setPyDraft(event.target.value)}
                    onKeyDown={(event) => { if (event.key === 'Enter') savePython(); }}
                  />
                  <Button icon={Save} onClick={savePython} disabled={pyDraft.trim() === (settings.py || '')}>حفظ</Button>
                </div>
              </Field>

              <div className="env-status-row">
                <div className={cx('env-status', envBusy === 'install' ? 'busy' : !envChecked ? 'idle' : envReport?.ok ? (envReport.hf ? 'ok' : 'warn') : 'bad')}>
                  {envBusy === 'install' ? <Spinner size={17} />
                    : !envChecked ? <Info size={17} />
                      : envReport?.ok ? (envReport.hf ? <CircleCheck size={17} /> : <CircleAlert size={17} />) : <CircleAlert size={17} />}
                  <div>
                    {envBusy === 'install' && <><b>جارٍ تثبيت المتطلبات…</b><span>ينزّل المكتبات اللازمة من الإنترنت وقد يستغرق عدة دقائق.</span></>}
                    {envBusy === 'check' && <><b>جارٍ فحص البيئة…</b><span>نتحقق من PyTorch والأجهزة المتاحة.</span></>}
                    {!envBusy && !envChecked && <><b>لم تُفحص البيئة بعد</b><span>اضغط «فحص البيئة» للتأكد من جاهزية Python و PyTorch للتدريب.</span></>}
                    {!envBusy && envChecked && envReport?.ok && envReport.hf && (
                      <><b>البيئة جاهزة لكل طرق التدريب</b><span>PyTorch {envReport.torch || hwInfo?.torchv || ''} · الجهاز: {envReport.device || hwInfo?.device || 'cpu'}</span></>
                    )}
                    {!envBusy && envChecked && envReport?.ok && !envReport.hf && (
                      <><b>PyTorch مثبّت، لكن ينقصه transformers/peft</b><span>مطلوبان لـ Fine-tuning و DPO والتقطير. اضغط «تثبيت المتطلبات» لإكمالهما.</span></>
                    )}
                    {!envBusy && envChecked && !envReport?.ok && (
                      <><b>بيئة التدريب غير جاهزة</b><span>{envReport?.msg || 'تأكد من تثبيت Python ثم اضغط «تثبيت المتطلبات».'}</span></>
                    )}
                  </div>
                </div>
                <div className="row-actions">
                  <Button icon={Play} loading={envBusy === 'check'} disabled={!!envBusy} onClick={() => void runCheck()}>فحص البيئة</Button>
                  <Button variant="primary" icon={Download} loading={envBusy === 'install'} disabled={!!envBusy} onClick={() => void runInstall()}>تثبيت المتطلبات</Button>
                </div>
              </div>

              {envLogOpen && (
                <div className="env-log-wrap">
                  <div className="env-log-head">
                    <span><Terminal size={13} /> سجل التثبيت</span>
                    <button type="button" onClick={() => setEnvLogOpen(false)}>إخفاء</button>
                  </div>
                  <pre className="env-log ltr" ref={logRef}>
                    {envLog.length ? envLog.join('\n') : (envBusy === 'install' ? 'جارٍ بدء pip…' : 'لا يوجد سجل.')}
                  </pre>
                </div>
              )}

              <p className="settings-note">
                التدريب من الصفر يكفيه PyTorch فقط. أما Fine-tuning وQLoRA وDPO والتقطير المحلي فتحتاج أيضاً إلى
                {' '}<code className="ltr">transformers</code> و<code className="ltr">peft</code> و<code className="ltr">accelerate</code>.
                التثبيت ينزّل حزماً كبيرة الحجم ويحتاج اتصالاً بالإنترنت.
              </p>
            </Card>
          </div>

          <aside className="settings-side">
            <Card>
              <CardHead title="مواصفات الجهاز" icon={Cpu} />
              {hwInfo ? (
                <div className="kv-list">
                  <KeyValue label="النظام">{({ win32: 'Windows', darwin: 'macOS', linux: 'Linux' } as Record<string, string>)[hwInfo.platform] || hwInfo.platform} {hwInfo.release}</KeyValue>
                  <KeyValue label="المعالج">{hwInfo.cpu} · {hwInfo.cores} نواة</KeyValue>
                  <KeyValue label="الذاكرة (RAM)" mono>{formatBytes(hwInfo.ram)}</KeyValue>
                  <KeyValue label="كرت الرسوميات">{hwInfo.gpu ? `${hwInfo.gpu.name} · ${formatBytes(hwInfo.gpu.vram)}` : 'بدون GPU — التدريب على المعالج'}</KeyValue>
                  <KeyValue label="جهاز التدريب">{({ cuda: 'GPU (CUDA)', mps: 'Apple GPU', cpu: 'المعالج (CPU)' } as Record<string, string>)[hwInfo.device] || hwInfo.device}</KeyValue>
                  <KeyValue label="PyTorch">{hwInfo.torch ? `جاهز · ${hwInfo.torchv || ''}` : 'غير مثبّت'}</KeyValue>
                  {hwInfo.disk && <KeyValue label="القرص" mono>{formatBytes(hwInfo.disk.free)} متاح من {formatBytes(hwInfo.disk.total)}</KeyValue>}
                </div>
              ) : (
                <div className="lib-loading"><Spinner size={18} /><span>جارٍ قراءة مواصفات الجهاز…</span></div>
              )}
            </Card>

            <Card>
              <CardHead title="الخصوصية والتخزين" icon={ShieldCheck} />
              <div className="settings-privacy">
                <div className={cx('privacy-row', encryptionAvailable === false && 'warn')}>
                  {encryptionAvailable === false ? <CircleAlert size={15} /> : <ShieldCheck size={15} />}
                  <div>
                    <b>{encryptionAvailable === false ? 'تشفير المفاتيح غير متاح على هذا النظام' : 'مفاتيح API مشفّرة'}</b>
                    <span>تُحفظ المفاتيح عبر تشفير نظام التشغيل ولا تُعرض للواجهة مرة أخرى.</span>
                  </div>
                </div>
                <div className="privacy-row">
                  <HardDrive size={15} />
                  <div>
                    <b>كل شيء محلي</b>
                    <span>تبقى مشاريعك ونماذجك على جهازك. يتصل التطبيق بـ GitHub للتحقق من التحديثات دون إرسال ملفاتك.</span>
                  </div>
                </div>
              </div>
            </Card>
          </aside>
        </div>
      )}

      {tab === 'appearance' && (
        <div className="settings-layout">
          <div className="settings-main">
            <Card>
              <CardHead
                title="شعار التطبيق"
                icon={ImageIcon}
                hint="يظهر في الشريط الجانبي والمحادثة وأيقونة النافذة"
              />
              <div className="logo-settings">
                <div className="logo-preview-wrap">
                  <Logo size={84} />
                  <span className="logo-preview-ring" aria-hidden="true" />
                </div>
                <div className="logo-settings-info">
                  <b>{customLogo ? (settings.logoName || 'شعار مخصص') : 'شعار MADE IN AI الافتراضي'}</b>
                  <span>ارفع شعارك الخاص (PNG أو JPG أو WebP أو SVG، حتى 2 ميجابايت) وسيُستخدم فوراً في كل الواجهة وأيقونة نافذة التطبيق. يُحفظ الشعار محلياً على جهازك فقط.</span>
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,.png,.jpg,.jpeg,.webp,.gif,.svg"
                    hidden
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0];
                      event.currentTarget.value = '';
                      void handleLogoFile(file);
                    }}
                  />
                  <div className="row-actions">
                    <Button variant="primary" icon={Upload} loading={logoBusy} onClick={() => logoInputRef.current?.click()}>
                      {customLogo ? 'تغيير الشعار' : 'رفع شعار مخصص'}
                    </Button>
                    {customLogo && (
                      <Button icon={RotateCcw} onClick={() => void resetLogo()} disabled={logoBusy}>
                        استعادة الشعار الافتراضي
                      </Button>
                    )}
                  </div>
                </div>
              </div>
              {logoError && (
                <div className="alert alert-danger logo-error" role="alert">
                  <CircleAlert size={15} />
                  <span>{logoError}</span>
                </div>
              )}
            </Card>

            <Card>
              <CardHead
                title="المظهر والقراءة"
                icon={Palette}
                hint="تُطبَّق التغييرات فوراً"
                actions={<Button size="sm" variant="ghost" icon={RotateCcw} onClick={resetAppearance}>استعادة الافتراضي</Button>}
              />
              <div className="appearance-fields">
                <Slider
                  label="شدة الزجاج (Glassmorphism)"
                  value={glass}
                  min={0}
                  max={40}
                  step={1}
                  unit="px"
                  onChange={(value) => updateSettings({ glass: value })}
                  hint="مقدار الضبابية خلف اللوحات والنوافذ الزجاجية. 0 يجعل الخلفيات صلبة تماماً."
                />
                <Slider
                  label="حجم الخط"
                  value={fontSize}
                  min={12}
                  max={18}
                  step={1}
                  unit="px"
                  onChange={(value) => updateSettings({ fontSize: value })}
                  hint="الحجم الأساسي للنصوص في كل الصفحات."
                />
                <div className="setting-row">
                  <div>
                    <b>تقليل الحركة</b>
                    <span>يوقف الانتقالات والحركات (مفيد للأجهزة الأبطأ أو لمن يفضّل واجهة ثابتة).</span>
                  </div>
                  <Switch checked={reduceMotion} onChange={(value) => updateSettings({ reduceMotion: value })} label="تقليل الحركة" />
                </div>
              </div>
            </Card>

            <Card>
              <CardHead title="معاينة مباشرة" icon={Info} hint="شكل العناصر بالإعدادات الحالية" />
              <div className="appearance-preview">
                <div className="preview-bg" aria-hidden="true"><i /><i /><i /></div>
                <div className="preview-glass">
                  <b>نص تجريبي بحجم {fontSize}px</b>
                  <p>هكذا ستظهر النصوص والبطاقات الزجاجية داخل التطبيق. عدّل القيم بالأعلى ولاحظ الفرق مباشرة.</p>
                  <div className="preview-tags"><Tag tone="silver">زجاج {glass}px</Tag><Tag tone="info">خط {fontSize}px</Tag>{reduceMotion && <Tag tone="warning">حركة مخفّضة</Tag>}</div>
                </div>
              </div>
            </Card>
          </div>

          <aside className="settings-side">
            <Card>
              <CardHead title="الوضع" icon={Palette} />
              <p className="settings-note">
                الوضع الداكن الفاخر (أسود/فضي) هو الهوية الأساسية لـ <b>MADE IN AI</b> وهو مفعّل دائماً للحفاظ على تباين مريح للعين
                مع عناصر الزجاج والإضاءة الفضية. إن أردت تقليل التأثيرات البصرية فخفّض «شدة الزجاج» وأوقف الحركة.
              </p>
            </Card>
          </aside>
        </div>
      )}

      {tab === 'about' && (
        <div className="settings-layout">
          <div className="settings-main">
            <Card className="about-hero">
              <div className="about-brand">
                <Logo size={64} />
                <div>
                  <Wordmark />
                  <p>{BRAND.tagline}</p>
                </div>
              </div>
              <p className="about-desc">
                <b>MADE IN AI</b> تطبيق سطح مكتب متكامل لبناء وتدريب نماذج الذكاء الاصطناعي الخاصة بك: اختر الطريقة (Fine-tuning،
                من الصفر، التقطير، أو RAG)، علّم النموذج بأسلوبك عبر المحادثة، درّبه محلياً على جهازك، ثم اختبره وصدّره.
              </p>
              <div className="about-actions">
                <Button icon={Play} onClick={openTour}>إعادة الجولة التعريفية</Button>
                <a className="btn" href={BRAND.xUrl} target="_blank" rel="noreferrer">
                  <XIcon /> متابعة {BRAND.handle} على X
                </a>
              </div>
            </Card>

            <Card>
              <CardHead title="معلومات التطبيق" icon={Info} />
              <div className="kv-list">
                <KeyValue label="الاسم">{BRAND.name}</KeyValue>
                <KeyValue label="الإصدار" mono>{BRAND.version}</KeyValue>
                <KeyValue label="المطوّر والحقوق">{BRAND.name}</KeyValue>
                <KeyValue label="الحساب الرسمي">
                  <a className="about-x-link ltr" href={BRAND.xUrl} target="_blank" rel="noreferrer"><XIcon /> {BRAND.handle}</a>
                </KeyValue>
                <KeyValue label="الترخيص">استخدام خاص — جميع الحقوق محفوظة</KeyValue>
              </div>
            </Card>
          </div>

          <aside className="settings-side">
            <Card className="about-rights">
              <CardHead title="حقوق الملكية" icon={ShieldCheck} />
              <div className="rights-mark"><Wordmark /></div>
              <p>
                جميع الحقوق محفوظة © {BRAND.year} <b>{BRAND.name}</b>. الاسم والشعار والهوية البصرية ملك لـ {BRAND.name}،
                ولا يجوز إعادة نشر التطبيق أو توزيعه تحت اسم آخر.
              </p>
              <a href={BRAND.xUrl} target="_blank" rel="noreferrer" className="rights-x">
                <XIcon />
                <span><b>X · {BRAND.handle}</b><i className="ltr">x.com/B5d2z</i></span>
              </a>
            </Card>

            <div className="eval-tip">
              <CircleAlert size={14} />
              <p>النماذج التي تدرّبها تعمل على جهازك. أنت مسؤول عن البيانات التي تستخدمها وعن التزامك بشروط مزوّدي الخدمات التي تربطها.</p>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
