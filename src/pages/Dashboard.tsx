import { useLibrary } from '../services/datasets';
import { useEffect, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft, Boxes, Check, ChevronLeft, Cpu, FolderKanban, HardDrive, MemoryStick, MessagesSquare, PlusCircle, Plug, RefreshCw, Server,
  Sparkles, type LucideIcon,
} from 'lucide-react';
import { Logo, Wordmark } from '../components/Brand';
import { Button, Card, CardHead, EmptyState, MethodBadge, Progress, StatusBadge, Tag } from '../components/ui';
import { BRAND } from '../shared/catalog';
import { cx, formatBytes, relativeTime } from '../shared/utils';
import { effectiveModels } from '../services/providers';
import { progressPercent } from '../services/training';
import { evalSummary } from '../shared/taskMetrics';
import { useAppStore } from '../store/useAppStore';
import { useUiStore } from '../store/useUiStore';

function StatCard({ icon: Icon, label, value, sub, tone }: { icon: LucideIcon; label: string; value: string | number; sub: string; tone?: string }) {
  return (
    <div className="stat-card">
      <span className={cx('stat-ico', tone)}><Icon size={17} /></span>
      <div className="stat-body">
        <small>{label}</small>
        <b>{value}</b>
        <em>{sub}</em>
      </div>
    </div>
  );
}

export function Dashboard() {
  const navigate = useNavigate();
  const projects = useAppStore((state) => state.projects);
  const providers = useAppStore((state) => state.providers);
  const datasets = useLibrary((state) => state.items);
  const refreshLibrary = useLibrary((state) => state.refresh);
  useEffect(() => { void refreshLibrary(); }, [refreshLibrary]);
  const hwInfo = useAppStore((state) => state.hwInfo);
  const hwLoading = useAppStore((state) => state.hwLoading);
  const loadHwInfo = useAppStore((state) => state.loadHwInfo);
  const chatProjectId = useAppStore((state) => state.chatTrainingProjectId);
  const openTour = useUiStore((state) => state.openTour);

  useEffect(() => { if (!hwInfo) void loadHwInfo(); }, [hwInfo, loadHwInfo]);

  const stats = useMemo(() => {
    const training = projects.filter((project) => project.status === 'training');
    const readyModels = projects.filter((project) => project.status === 'ready' && project.hasModel);
    const ready = projects.filter((project) => project.status === 'ready');
    const pairs = projects.flatMap((project) => project.teach?.pairs || []);
    const trainedPairs = pairs.filter((pair) => pair.trained).length;
    const connected = Object.values(providers).filter((provider) => provider.connected);
    const withModels = connected.filter((provider) => effectiveModels(provider).length > 0);
    return {
      training, ready, readyModels, pairs: pairs.length, trainedPairs, connected, withModels,
      newPairs: pairs.length - trainedPairs,
    };
  }, [projects, providers]);

  const sorted = useMemo(() => [...projects].sort((a, b) => b.updated - a.updated), [projects]);
  const recent = sorted.slice(0, 8);

  const chatProject = projects.find((project) => project.id === chatProjectId);
  const untrainedInChat = chatProject?.teach?.pairs.filter((pair) => !pair.trained).length || 0;

  const nextStep = useMemo(() => {
    const activeTraining = stats.training[0];
    if (activeTraining) {
      return {
        title: 'يوجد تدريب قيد التنفيذ', text: `«${activeTraining.name}» يتقدم الآن. تابع نسبة الإنجاز ومنحنى الخسارة.`,
        label: 'متابعة التدريب', icon: Sparkles, run: () => navigate(`/projects/${activeTraining.id}`),
      };
    }
    if (!stats.withModels.length) {
      return {
        title: 'اربط مزود ذكاء اصطناعي', text: 'أضف مفتاح API لمزود واحد على الأقل واجلب نماذج حسابك لتوليد بيانات التدريب وأسئلة المحادثة.',
        label: 'فتح المزودين', icon: Plug, run: () => navigate('/providers'),
      };
    }
    if (!projects.length) {
      return {
        title: 'أنشئ مشروعك الأول', text: 'اختر طريقة البناء: Fine-tuning أو من الصفر أو التقطير أو RAG على نموذج جاهز.',
        label: 'مشروع جديد', icon: PlusCircle, run: () => navigate('/new'),
      };
    }
    if (untrainedInChat > 0) {
      return {
        title: 'أمثلة محادثة جاهزة للتدريب', text: `لديك ${untrainedInChat} إجابة محفوظة من جلسات التعليم لم تُدرَّب بعد على النموذج.`,
        label: 'متابعة التدريب بالمحادثة', icon: MessagesSquare, run: () => navigate('/chat-training'),
      };
    }
    if (stats.readyModels.length) {
      return {
        title: 'نموذجك جاهز للاختبار', text: 'جرّب النموذج المدرَّب محلياً وتأكد من جودة إجاباته قبل التصدير.',
        label: 'اختبار النموذج', icon: Boxes, run: () => navigate('/test'),
      };
    }
    return {
      title: 'أكمل تجهيز مشروعك', text: 'أضف بيانات أو علّم النموذج بالمحادثة ثم ابدأ التدريب.',
      label: 'فتح المشاريع', icon: FolderKanban, run: () => navigate('/projects'),
    };
  }, [stats, projects.length, untrainedInChat, navigate]);

  const NextIcon = nextStep.icon;

  const steps = [
    { label: 'ربط مزود API واختيار نموذج', done: stats.withModels.length > 0, to: '/providers' },
    { label: 'إنشاء مشروع واختيار طريقة البناء', done: projects.length > 0, to: '/new' },
    { label: 'إضافة بيانات أو أمثلة محادثة', done: datasets.length > 0 || stats.pairs > 0 || projects.some((project) => (project.cfg.data || []).length > 0 || (project.cfg.datasetIds || []).length > 0 || (project.cfg.pairs || []).length > 0), to: '/datasets' },
    { label: 'تدريب نموذج واختباره', done: stats.readyModels.length > 0, to: '/projects' },
  ];
  const doneCount = steps.filter((step) => step.done).length;

  return (
    <div className="page-inner">
      <div className="dash-hero">
        <div className="dash-hero-main">
          <div className="hero-badge"><Logo size={18} /> <Wordmark compact /> <span>· مساحة عملك الخاصة</span></div>
          <h1 dir="ltr">{BRAND.tagline}</h1>
          <p>اختر طريقة البناء، علّم النموذج بالمحادثة، درّبه على جهازك، ثم اختبره وصدّره — كل ذلك في مكان واحد.</p>
          <div className="hero-actions">
            <Button variant="primary" size="lg" icon={PlusCircle} onClick={() => navigate('/new')}>مشروع جديد</Button>
            <Button size="lg" icon={MessagesSquare} onClick={() => navigate('/chat-training')}>التدريب بالمحادثة</Button>
            <Button size="lg" onClick={() => navigate('/chat')}>دردشة محلية</Button>
            <Button variant="ghost" size="lg" onClick={openTour}>جولة تعريفية</Button>
          </div>
        </div>
        <div className="dash-hero-next">
          <div className="hero-next-top">
            <span className="hero-next-ico"><NextIcon size={18} /></span>
            <small>الخطوة التالية</small>
          </div>
          <h3>{nextStep.title}</h3>
          <p>{nextStep.text}</p>
          <Button variant="primary" iconEnd={ArrowLeft} onClick={nextStep.run}>{nextStep.label}</Button>
          <div className="hero-next-mark" aria-hidden="true"><Wordmark /></div>
        </div>
      </div>

      <div className="stats-grid">
        <StatCard
          icon={FolderKanban} label="المشاريع" value={projects.length}
          sub={stats.training.length ? `${stats.training.length} قيد التدريب · ${stats.ready.length} جاهز` : projects.length ? `${stats.ready.length} جاهز · ${projects.length - stats.ready.length} أخرى` : 'لم تُنشئ مشاريع بعد'}
        />
        <StatCard
          icon={Boxes} label="النماذج الجاهزة" value={stats.readyModels.length} tone="success"
          sub={stats.readyModels.length ? 'جاهزة للاختبار والتصدير' : 'ستظهر هنا بعد اكتمال التدريب'}
        />
        <StatCard
          icon={MessagesSquare} label="أمثلة المحادثة" value={stats.pairs} tone="info"
          sub={stats.pairs ? `${stats.trainedPairs} مدرَّب · ${stats.newPairs} جديد` : 'علّم نموذجك بالمحادثة'}
        />
        <StatCard
          icon={Plug} label="المزودون المتصلون" value={`${stats.connected.length}`} tone="warn"
          sub={stats.withModels.length ? `نماذج محددة لدى ${stats.withModels.length} مزود` : stats.connected.length ? 'حدّد نموذجاً لكل مزود' : 'اربط مزوداً لجلب النماذج'}
        />
      </div>

      <div className="dash-grid">
        <Card className="dash-projects">
          <CardHead
            title="المشاريع الأخيرة"
            icon={FolderKanban}
            hint={projects.length ? `${projects.length} مشروع` : undefined}
            actions={<Link to="/projects" className="link-inline">عرض الكل <ChevronLeft size={14} /></Link>}
          />
          {recent.length === 0 ? (
            <EmptyState
              icon={FolderKanban}
              title="لا توجد مشاريع بعد"
              text="ابدأ بإنشاء مشروع: اختر الطريقة، اضبط الإعدادات، وأضف بياناتك."
              action={<Button variant="primary" icon={PlusCircle} onClick={() => navigate('/new')}>إنشاء مشروع</Button>}
            />
          ) : (
            <div className="project-feed">
              {recent.map((project) => {
                const pct = progressPercent(project);
                return (
                  <button type="button" key={project.id} className="feed-row" onClick={() => navigate(`/projects/${project.id}`)}>
                    <span className={cx('feed-dot', project.status)} />
                    <span className="feed-main">
                      <span className="feed-title">
                        <b>{project.name}</b>
                        <MethodBadge method={project.method} />
                        <StatusBadge status={project.status} />
                      </span>
                      <span className="feed-sub">
                        {project.status === 'training'
                          ? `${project.phase || 'جارٍ التدريب'} · ${project.step}/${project.total || '؟'}`
                          : project.ev ? evalSummary(project) : `آخر تحديث ${relativeTime(project.updated)}`}
                      </span>
                      {project.status === 'training' && <Progress value={pct} />}
                    </span>
                    <ChevronLeft size={16} className="feed-arrow" />
                  </button>
                );
              })}
            </div>
          )}
        </Card>

        <div className="dash-side">
          <Card>
            <CardHead title="خطوات البدء" icon={Check} hint={`${doneCount}/4 مكتملة`} />
            <div className="checklist">
              {steps.map((step) => (
                <Link key={step.label} to={step.to} className={cx('check-row', step.done && 'done')}>
                  <span className="check-box">{step.done && <Check size={13} />}</span>
                  <span>{step.label}</span>
                  <ChevronLeft size={14} className="check-arrow" />
                </Link>
              ))}
            </div>
          </Card>

          <Card className="hw-mini">
            <CardHead
              title="جهازك"
              icon={Cpu}
              actions={<Button variant="ghost" size="icon" icon={RefreshCw} loading={hwLoading} onClick={() => void loadHwInfo(true)} aria-label="تحديث معلومات الجهاز" />}
            />
            {hwInfo ? (
              <div className="hw-mini-grid">
                <div><span><BrainIcon /> المعالج الرسومي</span><b>{hwInfo.gpu ? `${hwInfo.gpu.name}` : 'بدون GPU (CPU)'}</b></div>
                <div><span><MemoryStick size={12} /> الذاكرة</span><b dir="ltr">{formatBytes(hwInfo.ram)} · متاح {formatBytes(hwInfo.free)}</b></div>
                <div><span><Server size={12} /> PyTorch</span><b>{hwInfo.torch ? `جاهز ${hwInfo.torchv ? `· ${hwInfo.torchv}` : ''}` : 'غير مثبت بعد'}</b></div>
                <div><span><HardDrive size={12} /> القرص</span><b dir="ltr">{hwInfo.disk ? `${formatBytes(hwInfo.disk.free)} متاح` : '—'}</b></div>
              </div>
            ) : (
              <div className="hint">جارٍ قراءة مواصفات الجهاز…</div>
            )}
            {hwInfo && !hwInfo.torch && (
              <Link to="/settings" className="hw-warn"><Tag tone="warning">بيئة التدريب</Tag> ثبّت متطلبات Python من الإعدادات</Link>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

function BrainIcon() {
  return <Cpu size={12} />;
}

export function BrandFooterNote() {
  return <span>{BRAND.name} · {BRAND.handle}</span>;
}
