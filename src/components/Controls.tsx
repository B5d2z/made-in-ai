import { Children, isValidElement, useEffect, useRef, useState, useId, type ReactNode, type ButtonHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, LoaderCircle, type LucideIcon } from 'lucide-react';
import { cx } from '../shared/utils';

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

type Option = { value: string | number; children: ReactNode; disabled?: boolean };

export function Select({ children, value, onChange, disabled, className, 'aria-label': label }: {
  children: ReactNode;
  value: string | number;
  onChange: (event: { target: { value: string } }) => void;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}) {
  const options = Children.toArray(children).filter(isValidElement<Option>).map(item => item.props);
  const selected = options.findIndex(o => String(o.value) === String(value));
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [index, setIndex] = useState(0);
  const anchor = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const close = () => setRect(null);
  useEffect(() => {
    if (!rect) return;
    const outside = (event: Event) => {
      if (!list.current?.contains(event.target as Node) && !anchor.current?.contains(event.target as Node)) close();
    };
    window.addEventListener('pointerdown', outside, true);
    document.addEventListener('scroll', outside, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('scroll', outside, true);
      window.removeEventListener('resize', close);
    };
  }, [rect]);
  useEffect(() => { list.current?.children[index]?.scrollIntoView({ block: 'nearest' }); }, [index, rect]);
  const choose = (i: number) => {
    if (!options[i] || options[i].disabled) return;
    close();
    onChange({ target: { value: String(options[i].value) } });
    anchor.current?.focus();
  };
  const toggle = () => {
    setIndex(Math.max(0, selected));
    setRect(rect ? null : anchor.current?.getBoundingClientRect() ?? null);
  };
  const above = rect && innerHeight - rect.bottom < 255 && rect.top > innerHeight / 2;
  return <>
    <button ref={anchor} type="button" className={cx('select mia-select',className)} disabled={disabled}
      aria-label={label} aria-expanded={!!rect} aria-haspopup="listbox" aria-controls={rect ? id : undefined}
      onClick={toggle} onKeyDown={e => {
        if (e.key === 'Escape' && rect) { e.stopPropagation(); close(); }
        if (e.key === 'Tab') close();
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (!rect) toggle();
          else setIndex((index + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % Math.max(options.length, 1));
        }
        if (rect && e.key === 'Enter') { e.preventDefault(); choose(index); }
      }}>
      <span dir="auto">{options[selected]?.children ?? options[0]?.children ?? '—'}</span><ChevronDown size={15}/>
    </button>
    {rect && createPortal(<div ref={list} role="listbox" id={id} className="mia-menu" style={{
      width: Math.min(innerWidth - 16, Math.max(190, rect.width)), left: Math.max(8, Math.min(rect.left, innerWidth - Math.max(190,rect.width) - 8)),
      top: above ? undefined : rect.bottom + 5, bottom: above ? innerHeight - rect.top + 5 : undefined,
      maxHeight: Math.min(310, (above ? rect.top : innerHeight - rect.bottom) - 12),
    }}>
      {options.map((item,i) => <button key={i} type="button" role="option" aria-selected={i === selected}
        className={i === index ? 'highlight' : ''} disabled={item.disabled} onClick={() => choose(i)}>
        <span dir="auto">{item.children}</span>{i === selected && <Check size={15}/>}
      </button>)}
    </div>,document.body)}
  </>;
}
