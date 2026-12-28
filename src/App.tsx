import { playTrainingSound, trainingSound } from './services/sounds';
import { Suspense, lazy, useEffect, useRef } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { CircleAlert, RefreshCw } from 'lucide-react';
import { Logo, Wordmark } from './components/Brand';
import { UpdateHost } from './components/Updates';
import { useNotifyStore } from './store/useNotifyStore';
import { Sidebar } from './components/Sidebar';
import { Tour } from './components/Tour';
import { McpApproval } from './components/McpApproval';
import { HfPickerModal } from './components/HfPickerModal';
import { Button, ConfirmHost, Spinner, Toasts } from './components/ui';
import { BRAND } from './shared/catalog';
import { getLocale, setLocalePreference } from './i18n';
import { api } from './services/bridge';
import { useAppStore } from './store/useAppStore';
import { toast, useUiStore } from './store/useUiStore';
const Dashboard = lazy(() => import('./pages/Dashboard').then((mod) => ({ default: mod.Dashboard })));
const NewProject = lazy(() => import('./pages/NewProject').then((mod) => ({ default: mod.NewProject })));
const Projects = lazy(() => import('./pages/Projects').then((mod) => ({ default: mod.Projects })));
const ProjectDetail = lazy(() => import('./pages/ProjectDetail').then((mod) => ({ default: mod.ProjectDetail })));
const LocalChat = lazy(() => import('./pages/LocalChat').then((mod) => ({ default: mod.LocalChat })));
const ChatTraining = lazy(() => import('./pages/ChatTraining').then((mod) => ({ default: mod.ChatTraining })));
const TestModel = lazy(() => import('./pages/TestModel').then((mod) => ({ default: mod.TestModel })));
const Datasets = lazy(() => import('./pages/Datasets').then((mod) => ({ default: mod.Datasets })));
const Models = lazy(() => import('./pages/Models').then((mod) => ({ default: mod.Models })));
const Evals = lazy(() => import('./pages/Evals').then((mod) => ({ default: mod.Evals })));
const Deploy = lazy(() => import('./pages/Deploy').then((mod) => ({ default: mod.Deploy })));
const Providers = lazy(() => import('./pages/Providers').then((mod) => ({ default: mod.Providers })));
const Library = lazy(() => import('./pages/Library').then((mod) => ({ default: mod.Library })));
const Settings = lazy(() => import('./pages/Settings').then((mod) => ({ default: mod.Settings })));
const McpCenter = lazy(() => import('./pages/McpCenter'));
const Lab = lazy(() => import('./pages/Lab').then((mod) => ({ default: mod.Lab })));
import { logoPng } from './services/logo';

function useAppearance() {
  const glass = useAppStore((state) => state.settings.glass);
  const fontSize = useAppStore((state) => state.settings.fontSize);
  const reduceMotion = useAppStore((state) => state.settings.reduceMotion);
  const logo = useAppStore((state) => state.settings.logo);

  const ready = useAppStore(state => state.ready);
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const applyLogo = async () => {
      const icon = !logo || logo.startsWith('data:image/png;') ? logo || '' : await logoPng(logo);
      if (cancelled) return;
      const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (link) link.href = icon || new URL('icon.png', document.baseURI).href;
      if (!await api.setAppIcon(icon)) throw new Error('setAppIcon');
    };
    void applyLogo().catch(() => {
      if (!cancelled) toast('تعذّر تحديث أيقونة النافذة.', 'error');
    });
    return () => { cancelled = true; };
  }, [ready, logo]);

  useEffect(() => {
    const root = document.documentElement;
    const blur = typeof glass === 'number' ? glass : 18;
    root.style.setProperty('--glass-blur', `${Math.max(0, Math.min(40, blur))}px`);
  }, [glass]);

  useEffect(() => {
    const root = document.documentElement;
    const size = typeof fontSize === 'number' ? fontSize : 14;
    root.style.setProperty('--fs', `${Math.max(12, Math.min(18, size))}px`);
  }, [fontSize]);

  useEffect(() => {
    document.documentElement.classList.toggle('rm', !!reduceMotion);
  }, [reduceMotion]);
}

function BootScreen({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  return (
    <div className="boot-screen">
      <div className="boot-card">
        <div className="boot-brand">
          <Logo size={64} />
          <Wordmark />
          <span>{BRAND.tagline}</span>
        </div>
        {error ? (
          <>
            <div className="boot-error">
              <CircleAlert size={16} />
              <span>تعذّر تحميل إعدادات التطبيق: {error}</span>
            </div>
            <p className="boot-hint">يمكنك إعادة المحاولة. إن استمرت المشكلة فأعد تشغيل التطبيق.</p>
            <Button variant="primary" icon={RefreshCw} onClick={onRetry}>إعادة المحاولة</Button>
          </>
        ) : (
          <div className="boot-loading">
            <Spinner size={20} />
            <span>جارٍ تجهيز مساحة العمل…</span>
          </div>
        )}
      </div>
      <div className="boot-foot">© {BRAND.year} {BRAND.name} · {BRAND.handle}</div>
    </div>
  );
}

function Shell() {
  const location = useLocation();
  const pageRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const element = pageRef.current;
    if (element) element.scrollTop = 0;
  }, [location.pathname]);

  return (
    <div className="app-shell">
      <Sidebar />
      <main className="page" ref={pageRef} key={location.pathname}>
        <Suspense fallback={<div className="page-inner"><Spinner /></div>}>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/new" element={<NewProject />} />
          <Route path="/projects" element={<Projects />} />
          <Route path="/projects/:id" element={<ProjectDetail />} />
          <Route path="/media" element={<Navigate to="/new?type=image_classification" replace />} />
          <Route path="/chat" element={<LocalChat />} />
          <Route path="/chat-training" element={<ChatTraining />} />
          <Route path="/test" element={<TestModel />} />
          <Route path="/datasets" element={<Datasets />} />
          <Route path="/models" element={<Models />} />
          <Route path="/evals" element={<Evals />} />
          <Route path="/deploy" element={<Deploy />} />
          <Route path="/mcp" element={<McpCenter />} />
          <Route path="/lab" element={<Lab />} />
          <Route path="/providers" element={<Providers />} />
          <Route path="/library" element={<Library />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </Suspense>
      </main>
      <UpdateHost />
      <McpApproval />
      <Toasts />
      <HfPickerModal />
      <ConfirmHost />
      <Tour />
    </div>
  );
}

export function App() {
  const ready = useAppStore((state) => state.ready);
  const bootError = useAppStore((state) => state.bootError);
  const bootstrap = useAppStore((state) => state.bootstrap);
  const settings = useAppStore((state) => state.settings);
  const openTour = useUiStore((state) => state.openTour);
  const training = useAppStore(s => s.projects.some(p => p.status === 'training' && !p.paused && !p.stop));
  const sound = trainingSound(settings);
  useEffect(() => {
    if (training) return playTrainingSound(sound, true);
  }, [training, sound]);
  const autoTourTried = useRef(false);
  const langChecked = useRef(false);

  useAppearance();

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    if (ready) useNotifyStore.getState().hydrate();
  }, [ready]);

  useEffect(() => {
    if (!ready || bootError || langChecked.current) return;
    langChecked.current = true;
    const wanted = settings.language === 'en' ? 'en' : 'ar';
    if (wanted !== getLocale()) {
      setLocalePreference(wanted);
      window.location.reload();
    }
  }, [ready, bootError, settings.language]);

  useEffect(() => {
    if (!ready || bootError || autoTourTried.current) return;
    autoTourTried.current = true;
    let seenLocal = false;
    try { seenLocal = localStorage.getItem('mia') === '1'; } catch {}
    if (settings.tourSeen || seenLocal) return;
    const timer = setTimeout(() => openTour(), 420);
    return () => clearTimeout(timer);
  }, [ready, bootError, settings.tourSeen, openTour]);

  if (!ready) return <BootScreen error={null} onRetry={() => void bootstrap()} />;
  if (bootError) {
    return (
      <BootScreen
        error={bootError}
        onRetry={() => {
          useAppStore.setState({ ready: false, bootError: null });
          void bootstrap();
        }}
      />
    );
  }
  return <Shell />;
}
