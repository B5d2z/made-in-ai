import { useEffect, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import {
  Check, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, CircleHelp, Info, LoaderCircle, TriangleAlert, X, type LucideIcon,
} from 'lucide-react';
import { METHOD_LABEL, STATUS_LABEL, STATUS_TONE } from '../shared/catalog';
import type { ProjectStatus } from '../shared/types';
import { cx } from '../shared/utils';
import { useUiStore } from '../store/useUiStore';

type ButtonVariant = 'default' | 'primary' | 'ghost' | 'danger' | 'soft';
type ButtonSize = 'sm' | 'md' | 'lg' | 'icon';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: LucideIcon;
  iconEnd?: LucideIcon;
  loading?: boolean;
};

export function Button({
  variant = 'default', size = 'md', icon: Icon, iconEnd: IconEnd, loading, children, className, disabled, type = 'button', ...rest
}: ButtonProps) {
  const iconSize = size === 'sm' ? 14 : size === 'lg' ? 17 : 15;
  return (
    <button
      type={type}
      className={cx('btn', variant !== 'default' && `btn-${variant}`, size !== 'md' && `btn-${size}`, !children && 'btn-icon', className)}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? <LoaderCircle size={iconSize} className="spin" /> : Icon ? <Icon size={iconSize} /> : null}
      {children}
      {IconEnd && !loading ? <IconEnd size={iconSize} /> : null}
    </button>
  );
}

export function Card({ children, className, pad = true }: { children: ReactNode; className?: string; pad?: boolean }) {
  return <section className={cx('card', !pad && 'no-pad', className)}>{children}</section>;
}

export function CardHead({ title, icon: Icon, hint, actions }: { title: ReactNode; icon?: LucideIcon; hint?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="card-head">
      <div className="card-head-title">
        {Icon && <span className="card-head-icon"><Icon size={15} /></span>}
        <h3>{title}</h3>
        {hint && <span className="card-head-hint">{hint}</span>}
      </div>
      {actions && <div className="card-head-actions">{actions}</div>}
    </div>
  );
}

type FieldProps = {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
};

export function Field({ label, hint, error, aside, children, className }: FieldProps) {
  return (
    <div className={cx('field', className)}>
      {(label || aside) && (
        <div className="label-row">
          {label && <label className="label">{label}</label>}
          {aside && <span className="label-aside">{aside}</span>}
        </div>
      )}
      {children}
      {error ? <div className="field-error"><CircleAlert size={12} /> {error}</div> : hint ? <div className="hint">{hint}</div> : null}
    </div>
  );
}

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx('input', className)} {...rest} />;
}

export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cx('textarea', className)} {...rest} />;
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cx('select', className)} {...rest}>{children}</select>;
}

export function Switch({ checked, onChange, disabled, label }: { checked: boolean; onChange: (value: boolean) => void; disabled?: boolean; label?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={cx('switch', checked && 'on')}
      onClick={() => onChange(!checked)}
    />
  );
}

type SliderProps = {
  label: ReactNode;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (value: number) => void;
  format?: (value: number) => string;
  hint?: ReactNode;
  disabled?: boolean;
};

export function Slider({ label, value, min, max, step = 1, unit, onChange, format, hint, disabled }: SliderProps) {
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <div className={cx('slider-field', disabled && 'disabled')}>
      <div className="label-row">
        <span className="label">{label}</span>
        <span className="slider-value" dir="ltr">{format ? format(value) : `${value}${unit ? ` ${unit}` : ''}`}</span>
      </div>
      <input
        type="range"
        className="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        style={{ ['--pct' as string]: `${pct}%` }}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

export function Progress({ value, tone = 'silver' }: { value: number; tone?: 'silver' | 'success' | 'info' | 'danger' | 'warning' }) {
  return (
    <div className="progress" role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}>
      <i className={tone !== 'silver' ? `tone-${tone}` : undefined} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  return <LoaderCircle size={size} className="spin" />;
}

export function EmptyState({ icon: Icon, title, text, action }: { icon?: LucideIcon; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      {Icon && <span className="empty-icon"><Icon size={22} /></span>}
      <h4>{title}</h4>
      {text && <p>{text}</p>}
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}

export function HelpTip({ text }: { text: string }) {
  return (
    <span className="tip" tabIndex={0} role="note" aria-label={text}>
      <CircleHelp size={13} />
      <span className="tip-bubble">{text}</span>
    </span>
  );
}

export function Tag({ children, tone = 'neutral', className }: { children: ReactNode; tone?: 'neutral' | 'success' | 'info' | 'warning' | 'danger' | 'silver'; className?: string }) {
  return <span className={cx('tag', tone !== 'neutral' && `tag-${tone}`, className)}>{children}</span>;
}

export function StatusBadge({ status }: { status: ProjectStatus }) {
  return <Tag tone={STATUS_TONE[status]} className={status === 'training' ? 'pulse-tag' : undefined}>{STATUS_LABEL[status] || status}</Tag>;
}

export function MethodBadge({ method }: { method: string }) {
  return <Tag>{METHOD_LABEL[method] || method}</Tag>;
}

export function Segmented<T extends string>({ value, options, onChange, full }: {
  value: T;
  options: Array<{ value: T; label: ReactNode; icon?: LucideIcon; disabled?: boolean }>;
  onChange: (value: T) => void;
  full?: boolean;
}) {
  return (
    <div className={cx('seg', full && 'seg-full')} role="tablist">
      {options.map((option) => {
        const Icon = option.icon;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={value === option.value}
            disabled={option.disabled}
            className={cx(value === option.value && 'on')}
            onClick={() => onChange(option.value)}
          >
            {Icon && <Icon size={14} />}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="stepper">
      {steps.map((label, index) => {
        const state = index < current ? 'done' : index === current ? 'now' : 'next';
        return (
          <li key={label} className={`step step-${state}`}>
            <span className="step-dot">{index < current ? <Check size={13} /> : index + 1}</span>
            <span className="step-label">{label}</span>
            {index < steps.length - 1 && <span className="step-line" />}
          </li>
        );
      })}
    </ol>
  );
}

export function Modal({ open, onClose, title, icon: Icon, children, footer, width = 620 }: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  icon?: LucideIcon;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}) {
  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="modal" style={{ width: `min(${width}px, 100%)` }} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h3>{Icon && <Icon size={17} />}{title}</h3>
          <Button variant="ghost" size="icon" icon={X} onClick={onClose} aria-label="إغلاق" />
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function ConfirmHost() {
  const request = useUiStore((state) => state.confirmRequest);
  const close = useUiStore((state) => state.closeConfirm);
  if (!request) return null;
  const run = () => {
    const callback = request.onConfirm;
    close();
    void callback();
  };
  return (
    <Modal
      open
      onClose={close}
      title={request.title}
      icon={request.danger ? TriangleAlert : Info}
      width={440}
      footer={(
        <>
          <Button variant="ghost" onClick={close}>{request.cancelLabel || 'إلغاء'}</Button>
          <Button variant={request.danger ? 'danger' : 'primary'} onClick={run}>{request.confirmLabel || 'تأكيد'}</Button>
        </>
      )}
    >
      {request.body && <p className="confirm-text">{request.body}</p>}
    </Modal>
  );
}

export function Toasts() {
  const toasts = useUiStore((state) => state.toasts);
  const dismiss = useUiStore((state) => state.dismissToast);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((item) => {
        const Icon = item.kind === 'success' ? CircleCheck : item.kind === 'error' ? CircleAlert : Info;
        return (
          <div key={item.id} className={`toast toast-${item.kind}`}>
            <Icon size={16} />
            <span>{item.message}</span>
            <button type="button" onClick={() => dismiss(item.id)} aria-label="إغلاق"><X size={13} /></button>
          </div>
        );
      })}
    </div>
  );
}

export function LossChart({ values, height = 120, color = '#e6e9f0' }: { values: number[]; height?: number; color?: string }) {
  const W = 320;
  const H = height;
  const pad = 6;
  const base = H >= 60 ? H - (H >= 100 ? 25 : 21) : H - pad;
  if (values.length < 2) {
    return (
      <div className="chart chart-empty" style={{ height }}>
        <span>سيظهر منحنى الخسارة (Loss) هنا بعد بدء التدريب.</span>
      </div>
    );
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values.map((value, index) => {
    const x = pad + (index / (values.length - 1)) * (W - pad * 2);
    const y = pad + (1 - (value - min) / span) * (base - pad);
    return [x, y] as const;
  });
  const line = points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `${pad},${base} ${line} ${W - pad},${base}`;
  return (
    <div className="chart" style={{ height }}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="loss-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity="0.24" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <polygon points={area} fill="url(#loss-area)" />
        <polyline points={line} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={points[points.length - 1][0]} cy={points[points.length - 1][1]} r="3" fill={color} />
      </svg>
      <div className="chart-meta">
        <span>أول قيمة: {values[0].toFixed(3)}</span>
        <span>آخر قيمة: {values[values.length - 1].toFixed(3)}</span>
      </div>
    </div>
  );
}

export function KeyValue({ label, children, mono }: { label: ReactNode; children: ReactNode; mono?: boolean }) {
  return (
    <div className="kv">
      <span>{label}</span>
      <b className={mono ? 'ltr mono' : undefined}>{children}</b>
    </div>
  );
}

export function BackLink({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="back-link" onClick={onClick}>
      <ChevronRight size={15} />
      {children}
    </button>
  );
}

export { ChevronLeft, ChevronRight };
