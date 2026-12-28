import { getLocale } from '../i18n';
import { useMemo, useState } from 'react';
import { SlidersHorizontal, Download, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import type { Project, TrainPoint } from '../shared/types';
import { formatBytes } from '../services/datasets';
import { buildSeriesFromProject, seriesToCsv, sliceSeries, type WindowPreset } from '../services/metrics';
import { cx } from '../shared/utils';
import { Button, Input, Switch } from './ui';

export type ChartView = 'loss' | 'lr' | 'speed' | 'resources' | 'rl';

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function formatVal(value: number, mode: ChartView, secondary = false): string {
  if (mode === 'lr') return value < 0.001 ? value.toExponential(2) : value.toFixed(5);
  if (mode === 'resources') return formatBytes(value);
  if (mode === 'speed' && secondary) return `${(value * 100).toFixed(1)}%`;
  if (mode === 'speed') return value >= 100 ? Math.round(value).toString() : value.toFixed(2);
  if (mode === 'rl') return value.toFixed(3);
  return value.toFixed(4);
}

export function MetricsChart({ project }: { project: Project }) {
  const [options,showOptions]=useState(false);
  const fullSeries = useMemo(() => buildSeriesFromProject(project), [project]);
  const [preset, setPreset] = useState<WindowPreset>('all');
  const [customStart, setCustomStart] = useState<string>('');
  const [customEnd, setCustomEnd] = useState<string>('');
  const [overlayVal, setOverlayVal] = useState<boolean>(true);
  const [view, setView] = useState<ChartView>('loss');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const hasVal = useMemo(() => fullSeries.some((p) => p.val_loss != null), [fullSeries]);
  const hasLr = useMemo(() => fullSeries.some((p) => p.lr != null), [fullSeries]);
  const hasSpeed = useMemo(() => fullSeries.some((p) => p.tps != null || p.sps != null || p.val_acc != null), [fullSeries]);
  const hasResources = useMemo(() => fullSeries.some((p) => p.ram != null || p.vram != null), [fullSeries]);
  const hasRl = useMemo(() => fullSeries.some((p) => p.reward != null || p.kl != null), [fullSeries]);

  const parsedStart = customStart.trim() ? Number(customStart) : null;
  const parsedEnd = customEnd.trim() ? Number(customEnd) : null;

  const visible = useMemo(
    () => sliceSeries(fullSeries, preset, Number.isFinite(parsedStart) ? parsedStart : null, Number.isFinite(parsedEnd) ? parsedEnd : null),
    [fullSeries, preset, parsedStart, parsedEnd],
  );

  const zoom = (direction: 'in' | 'out') => {
    if (visible.length < 4) return;
    const first = visible[0].step;
    const last = visible[visible.length - 1].step;
    const span = Math.max(2, last - first);
    if (direction === 'in') {
      const nextSpan = Math.max(4, Math.floor(span * 0.6));
      const nextStart = Math.max(fullSeries[0].step, last - nextSpan);
      setPreset('custom');
      setCustomStart(String(nextStart));
      setCustomEnd(String(last));
    } else {
      const nextSpan = Math.ceil(span * 1.6);
      const nextStart = Math.max(fullSeries[0].step, last - nextSpan);
      const nextEnd = Math.min(fullSeries[fullSeries.length - 1].step, nextStart + nextSpan);
      if (nextStart <= fullSeries[0].step && nextEnd >= fullSeries[fullSeries.length - 1].step) {
        setPreset('all');
        setCustomStart('');
        setCustomEnd('');
      } else {
        setPreset('custom');
        setCustomStart(String(nextStart));
        setCustomEnd(String(nextEnd));
      }
    }
  };

  const resetZoom = () => {
    setPreset('all');
    setCustomStart('');
    setCustomEnd('');
  };

  if (fullSeries.length < 2) {
    return (
      <div className="chart chart-empty" style={{ height: 180 }}>
        <span>سيظهر الرسم البياني التفاعلي هنا بعد تسجيل خطوتين على الأقل من التدريب.</span>
      </div>
    );
  }

  const primaryLabel =
    view === 'loss' ? 'خسارة التدريب'
    : view === 'lr' ? 'معدل التعلم'
    : view === 'speed' ? (fullSeries.some((p) => p.tps != null) ? 'السرعة (توكن/ث)' : 'السرعة (عينة/ث)')
    : view === 'rl' ? 'متوسط المكافأة'
    : (fullSeries.some((p) => p.vram != null) ? 'VRAM' : 'RAM');

  const secondaryLabel =
    view === 'loss' && overlayVal && hasVal ? 'خسارة التحقق'
    : view === 'speed' && fullSeries.some((p) => p.val_acc != null) ? 'دقة التحقق'
    : view === 'resources' && fullSeries.some((p) => p.vram != null) && fullSeries.some((p) => p.ram != null) ? 'RAM'
    : view === 'rl' && fullSeries.some((p) => p.kl != null) ? 'KL'
    : null;

  const getPrimary = (p: TrainPoint): number | null => {
    if (view === 'loss') return p.loss;
    if (view === 'lr') return p.lr ?? null;
    if (view === 'speed') return p.tps ?? p.sps ?? null;
    if (view === 'rl') return p.reward ?? null;
    return p.vram ?? p.ram ?? null;
  };

  const getSecondary = (p: TrainPoint): number | null => {
    if (view === 'loss' && overlayVal) return p.val_loss ?? null;
    if (view === 'speed') return p.val_acc ?? null;
    if (view === 'resources' && p.vram != null) return p.ram ?? null;
    if (view === 'rl') return p.kl ?? null;
    return null;
  };

  const W = 640;
  const H = 200;
  const padL = 58;
  const padR = 14;
  const padT = 12;
  const padB = 26;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const primaryVals = visible.map(getPrimary).filter((v): v is number => v != null && Number.isFinite(v));
  const secondaryVals = view === 'loss' && overlayVal
    ? visible.map(getSecondary).filter((v): v is number => v != null && Number.isFinite(v))
    : [];
  const combined = view === 'loss' && overlayVal ? [...primaryVals, ...secondaryVals] : primaryVals;
  const rawMin = combined.length ? Math.min(...combined) : 0;
  const rawMax = combined.length ? Math.max(...combined) : 1;
  const padY = (rawMax - rawMin) * 0.06 || Math.max(Math.abs(rawMax) * 0.05, 0.01);
  const yMin = Math.max(view === 'loss' || view === 'lr' || view === 'resources' ? 0 : -Infinity, rawMin - padY);
  const yMax = rawMax + padY;
  const ySpan = yMax - yMin || 1;

  const secOnly = visible.map(getSecondary).filter((v): v is number => v != null && Number.isFinite(v));
  const secMin = secOnly.length ? Math.min(...secOnly) : 0;
  const secMax = secOnly.length ? Math.max(...secOnly) : 1;
  const secSpan = secMax - secMin || 1;

  const xOf = (idx: number) => padL + (visible.length > 1 ? (idx / (visible.length - 1)) * innerW : 0);
  const yOf = (val: number) => padT + (1 - (val - yMin) / ySpan) * innerH;
  const ySecOf = (val: number) => view === 'loss' ? yOf(val) : padT + (1 - (val - secMin) / secSpan) * innerH;

  const primaryPts = visible
    .map((pt, idx) => {
      const v = getPrimary(pt);
      return v == null ? null : { x: xOf(idx), y: yOf(v), idx, pt, v };
    })
    .filter((item): item is { x: number; y: number; idx: number; pt: TrainPoint; v: number } => item !== null);

  const secondaryPts = visible
    .map((pt, idx) => {
      const v = getSecondary(pt);
      return v == null ? null : { x: xOf(idx), y: ySecOf(v), idx, pt, v };
    })
    .filter((item): item is { x: number; y: number; idx: number; pt: TrainPoint; v: number } => item !== null);

  const primaryLine = primaryPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const secondaryLine = secondaryPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPoints = primaryPts.length >= 2
    ? `${primaryPts[0].x.toFixed(1)},${(padT + innerH).toFixed(1)} ${primaryLine} ${primaryPts[primaryPts.length - 1].x.toFixed(1)},${(padT + innerH).toFixed(1)}`
    : '';

  const hovered = hoverIdx != null && hoverIdx >= 0 && hoverIdx < visible.length ? visible[hoverIdx] : null;
  const hoverX = hoverIdx != null && hovered ? xOf(hoverIdx) : null;
  const hoverPrimary = hovered ? getPrimary(hovered) : null;
  const hoverSecondary = hovered ? getSecondary(hovered) : null;

  const ticks = [yMax, (yMax + yMin) / 2, yMin];

  return (
    <div className="mc-wrap">
      <div className="mc-toolbar">
        <div className="mc-tabs" role="tablist">
          <button type="button" className={cx('mc-tab', view === 'loss' && 'on')} onClick={() => setView('loss')}>الخسارة</button>
          {hasLr && <button type="button" className={cx('mc-tab', view === 'lr' && 'on')} onClick={() => setView('lr')}>معدل التعلم</button>}
          {hasSpeed && <button type="button" className={cx('mc-tab', view === 'speed' && 'on')} onClick={() => setView('speed')}>السرعة والدقة</button>}
          {hasResources && <button type="button" className={cx('mc-tab', view === 'resources' && 'on')} onClick={() => setView('resources')}>الموارد</button>}
          {hasRl && <button type="button" className={cx('mc-tab', view === 'rl' && 'on')} onClick={() => setView('rl')}>المكافأة وKL</button>}
        </div>

        <Button size="sm" variant={options?'soft':'ghost'} icon={SlidersHorizontal} aria-expanded={options} onClick={()=>showOptions(!options)}>
          {getLocale()==='en'?'Options & export':'الخيارات والتصدير'}
        </Button>
      </div>
      {options&&<div className="mc-settings">
        <div className="mc-controls">
          <div className="mc-presets">
            {([['100', 'آخر 100'], ['500', 'آخر 500'], ['1000', 'آخر 1000'], ['all', 'الكل']] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={cx('mc-pill', preset === key && 'on')}
                onClick={() => { setPreset(key); setCustomStart(''); setCustomEnd(''); }}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="mc-zoom">
            <Button size="sm" variant="ghost" icon={ZoomIn} onClick={() => zoom('in')} title="تكبير" aria-label="تكبير" />
            <Button size="sm" variant="ghost" icon={ZoomOut} onClick={() => zoom('out')} title="تصغير" aria-label="تصغير" />
            <Button size="sm" variant="ghost" icon={RotateCcw} onClick={resetZoom} title="إعادة ضبط النطاق" aria-label="إعادة ضبط النطاق" />
          </div>
        </div>
      <div className="mc-subbar">
        <div className="mc-range" dir="ltr">
          <span className="tm-label">نطاق الخطوات</span>
          <span className="tm-label">من</span>
          <Input
            type="number"
            dir="ltr"
            placeholder={String(fullSeries[0].step)}
            value={customStart}
            onChange={(e) => { setCustomStart(e.target.value); setPreset('custom'); }}
            aria-label="من خطوة"
          />
          <span className="tm-label">إلى</span>
          <Input
            type="number"
            dir="ltr"
            placeholder={String(fullSeries[fullSeries.length - 1].step)}
            value={customEnd}
            onChange={(e) => { setCustomEnd(e.target.value); setPreset('custom'); }}
            aria-label="إلى خطوة"
          />
        </div>
        <div className="mc-actions">
          {view === 'loss' && hasVal && (
            <label className="mc-toggle">
              <Switch checked={overlayVal} onChange={setOverlayVal} label="دمج خسارة التحقق" />
              <span>دمج خسارة التحقق</span>
            </label>
          )}
          <Button
            size="sm"
            variant="ghost"
            icon={Download}
            onClick={() => downloadFile(`${project.modelId || project.id}-metrics.csv`, seriesToCsv(fullSeries), 'text/csv;charset=utf-8')}
          >
            CSV
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon={Download}
            onClick={() => downloadFile(`${project.modelId || project.id}-metrics.json`, JSON.stringify(fullSeries, null, 2), 'application/json;charset=utf-8')}
          >
            JSON
          </Button>
        </div>
      </div>

      </div>}
      <div
        className="mc-canvas"
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = ((e.clientX - rect.left) / rect.width) * W;
          const clamped = Math.max(0, Math.min(1, (relX - padL) / innerW));
          setHoverIdx(Math.round(clamped * (visible.length - 1)));
        }}
      >
        <svg viewBox={`0 0 ${W} ${H}`} className="mc-svg" role="img" aria-label={primaryLabel}>
          <defs>
            <linearGradient id="mc-fill-primary" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#b19cff" stopOpacity="0.26" />
              <stop offset="100%" stopColor="#b19cff" stopOpacity="0" />
            </linearGradient>
          </defs>
          {ticks.map((tick, i) => {
            const y = padT + (i / 2) * innerH;
            return (
              <g key={i}>
                <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="rgba(255,255,255,0.08)" strokeDasharray="3 4" />
                <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="10" fill="rgba(232,234,243,0.55)" fontFamily="monospace">
                  {formatVal(tick, view)}
                </text>
              </g>
            );
          })}
          {areaPoints && <polygon points={areaPoints} fill="url(#mc-fill-primary)" />}
          {primaryLine && (
            <polyline points={primaryLine} fill="none" stroke="#b19cff" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          )}
          {secondaryLine && (
            <polyline points={secondaryLine} fill="none" stroke="#8ce0c0" strokeWidth="2" strokeDasharray="4 3" strokeLinejoin="round" strokeLinecap="round" />
          )}
          {hoverX != null && (
            <line x1={hoverX} y1={padT} x2={hoverX} y2={padT + innerH} stroke="rgba(255,255,255,0.28)" strokeWidth="1" />
          )}
          {hoverX != null && hoverPrimary != null && (
            <circle cx={hoverX} cy={yOf(hoverPrimary)} r="4" fill="#b19cff" stroke="#0b0d14" strokeWidth="1.5" />
          )}
          {hoverX != null && hoverSecondary != null && (
            <circle cx={hoverX} cy={ySecOf(hoverSecondary)} r="4" fill="#8ce0c0" stroke="#0b0d14" strokeWidth="1.5" />
          )}
          <text x={padL} y={H - 6} fontSize="10" fill="rgba(232,234,243,0.5)" fontFamily="monospace">
            #{visible[0].step}
          </text>
          <text x={W - padR} y={H - 6} textAnchor="end" fontSize="10" fill="rgba(232,234,243,0.5)" fontFamily="monospace">
            #{visible[visible.length - 1].step}
          </text>
        </svg>

        {hovered && (
          <div className="mc-tooltip" dir="ltr">
            <strong>Step {hovered.step}</strong>
            <small dir="auto">{(getLocale()==='en'?{
              loss:'Lower loss means a closer fit. Compare with validation loss.',lr:'Optimizer step size',speed:'Throughput and validation accuracy',resources:'Device use at this step',rl:'Reward and divergence from the reference'
            }:{loss:'انخفاض الخسارة يعني ملاءمة أفضل للبيانات. قارنها بخسارة التحقق.',lr:'حجم خطوة تحديث الأوزان',speed:'سرعة المعالجة ودقة التحقق',resources:'استهلاك الجهاز عند هذه الخطوة',rl:'المكافأة ومدى الاختلاف عن النموذج المرجعي'})[view]}</small>
            {hoverPrimary != null && (
              <span className="mc-tip-row"><i style={{ background: '#b19cff' }} />{primaryLabel}: <b>{formatVal(hoverPrimary, view)}</b></span>
            )}
            {secondaryLabel && hoverSecondary != null && (
              <span className="mc-tip-row"><i style={{ background: '#8ce0c0' }} />{secondaryLabel}: <b>{formatVal(hoverSecondary, view, true)}</b></span>
            )}
          </div>
        )}
      </div>

      <div className="mc-legend">
        <span><i style={{ background: '#b19cff' }} />{primaryLabel}</span>
        {secondaryLabel && <span><i style={{ background: '#8ce0c0' }} />{secondaryLabel}</span>}
        <span className="mc-count" dir="ltr">{visible.length} / {fullSeries.length} pts</span>
      </div>
    </div>
  );
}
