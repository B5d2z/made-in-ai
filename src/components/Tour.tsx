import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, X } from 'lucide-react';
import { Button } from './ui';
import { Logo } from './Brand';
import { useAppStore } from '../store/useAppStore';
import { useUiStore } from '../store/useUiStore';
import { BRAND } from '../shared/catalog';

type TourStep = { target: string | null; title: string; text: string };

const STEPS: TourStep[] = [
  {
    target: null,
    title: `مرحباً بك في ${BRAND.name}`,
    text: 'منصتك المتكاملة لبناء وتدريب نماذج ذكاء اصطناعي خاصة بك: اختر الطريقة، علّم النموذج بالمحادثة، درّبه على جهازك، ثم اختبره وصدّره.',
  },
  {
    target: 'sidebar',
    title: 'التنقل في التطبيق',
    text: 'القائمة الجانبية مقسّمة إلى: العمل (المشاريع والتدريب والاختبار)، الأصول (البيانات والنماذج والتقييم والتصدير)، والنظام (المزودون والمكتبة والإعدادات).',
  },
  {
    target: 'nav-new',
    title: 'ابدأ مشروعاً جديداً',
    text: 'معالج من ثلاث خطوات: الأساسيات واختيار الطريقة (Fine-tuning، من الصفر، التقطير، RAG)، ثم الإعدادات والإضافات، ثم البيانات والمراجعة.',
  },
  {
    target: 'nav-chat',
    title: 'التدريب بالمحادثة',
    text: 'علّم نموذجك بأسلوبك: اختر مشروعاً، حدّد المزود والنموذج أو استخدم بنك الأسئلة المحلي، أجب عن الأسئلة، ثم درّب النموذج على إجاباتك خطوة بخطوة.',
  },
  {
    target: 'nav-providers',
    title: 'المزودون والنماذج',
    text: 'اربط حساباتك لدى مزودي API واجلب قائمة النماذج المتاحة فعلياً، واختر النموذج الذي تريده يدوياً. المفاتيح تُحفظ مشفّرة على جهازك.',
  },
  {
    target: 'nav-settings',
    title: 'الإعدادات والمظهر',
    text: 'اضبط مساحة العمل وبيئة التدريب والمظهر، وتابع حالة الجهاز. يمكنك إعادة هذه الجولة في أي وقت من الإعدادات ← حول.',
  },
];

type Rect = { top: number; left: number; width: number; height: number };

export function Tour() {
  const open = useUiStore((state) => state.tourOpen);
  const close = useUiStore((state) => state.closeTour);
  const updateSettings = useAppStore((state) => state.updateSettings);
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [viewport, setViewport] = useState({ w: typeof window === 'undefined' ? 1360 : window.innerWidth, h: typeof window === 'undefined' ? 860 : window.innerHeight });

  const finish = useCallback(() => {
    close();
    updateSettings({ tourSeen: true });
    try { localStorage.setItem('mia', '1'); } catch {}
  }, [close, updateSettings]);

  useEffect(() => {
    if (open) setIndex(0);
  }, [open]);

  const measure = useCallback(() => {
    if (!open) return;
    setViewport({ w: window.innerWidth, h: window.innerHeight });
    const target = STEPS[index]?.target;
    if (!target) { setRect(null); return; }
    const element = document.querySelector(`[data-tour="${target}"]`);
    if (!element) { setRect(null); return; }
    const box = element.getBoundingClientRect();
    setRect({ top: box.top, left: box.left, width: box.width, height: box.height });
  }, [index, open]);

  useLayoutEffect(() => {
    measure();
    const timer = setTimeout(measure, 60);
    return () => clearTimeout(timer);
  }, [measure]);

  useEffect(() => {
    if (!open) return;
    window.addEventListener('resize', measure);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') finish();
      if (event.key === 'ArrowLeft') setIndex((value) => Math.min(STEPS.length - 1, value + 1));
      if (event.key === 'ArrowRight') setIndex((value) => Math.max(0, value - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, measure, finish]);

  if (!open) return null;
  const step = STEPS[index];
  const last = index === STEPS.length - 1;

  const cardStyle = (): React.CSSProperties => {
    if (!rect) {
      return { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' };
    }
    const top = Math.max(16, Math.min(viewport.h - 236, rect.top - 36));
    const right = viewport.w - rect.left + 18;
    return { top, right: Math.max(16, right) };
  };

  return (
    <div className="tour-root" role="dialog" aria-modal="true" aria-label="جولة تعريفية">
      {rect ? (
        <div
          className="tour-spot"
          style={{ top: rect.top - 6, left: rect.left - 6, width: rect.width + 12, height: rect.height + 12 }}
        />
      ) : (
        <div className="tour-dim" onClick={index === 0 ? finish : undefined} />
      )}
      <div className="tour-card" style={cardStyle()}>
        <div className="tour-top">
          <div className="tour-brand">
            <Logo size={30} />
            {index === 0 && <span className="tour-welcome">{BRAND.name}</span>}
            {index > 0 && <span className="tour-step-count">{index} / {STEPS.length - 1}</span>}
          </div>
          <button type="button" className="tour-close" onClick={finish} aria-label="إغلاق الجولة"><X size={15} /></button>
        </div>
        <h3>{step.title}</h3>
        <p>{step.text}</p>
        <div className="tour-dots" aria-hidden="true">
          {STEPS.map((item, stepIndex) => <i key={item.title} className={stepIndex === index ? 'on' : stepIndex < index ? 'past' : ''} />)}
        </div>
        <div className="tour-actions">
          <Button variant="ghost" size="sm" onClick={finish}>تخطي</Button>
          <span className="spacer" />
          {index > 0 && (
            <Button size="sm" icon={ArrowRight} onClick={() => setIndex((value) => value - 1)}>السابق</Button>
          )}
          <Button size="sm" variant="primary" iconEnd={last ? undefined : ArrowLeft} onClick={() => (last ? finish() : setIndex((value) => value + 1))}>
            {last ? 'ابدأ الآن' : index === 0 ? 'ابدأ الجولة' : 'التالي'}
          </Button>
        </div>
      </div>
    </div>
  );
}
