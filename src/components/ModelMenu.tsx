import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronDown, LibraryBig, Search } from 'lucide-react';
import type { ProviderState } from '../shared/types';
import { cx } from '../shared/utils';
import { effectiveModels, orderedProviderStates } from '../services/providers';
import { Field, Select } from './ui';
import { ProviderLogo } from './ProviderLogo';

const LOCAL_LABEL = 'بنك الأسئلة المحلي';
const LOCAL_SUB = 'أسئلة جاهزة دون مزود خارجي';

export function usableForMenu(providers: Record<string, ProviderState>): ProviderState[] {
  return orderedProviderStates(providers).filter((provider) => provider.connected && effectiveModels(provider).length > 0);
}

export function describeSelection(providers: Record<string, ProviderState>, providerId: string, model: string): { label: string; sub: string; empty: boolean } {
  if (!providerId) return { label: LOCAL_LABEL, sub: LOCAL_SUB, empty: false };
  const provider = providers[providerId];
  if (!provider) return { label: 'اختر النموذج', sub: 'لا يوجد مزود محدد', empty: true };
  if (!model) return { label: provider.name, sub: 'لم يُختر نموذج بعد', empty: true };
  return { label: provider.name, sub: model, empty: false };
}

export function ModelMenu({ providers, providerId, model, allowLocal = true, onChange }: {
  providers: Record<string, ProviderState>;
  providerId: string;
  model: string;
  allowLocal?: boolean;
  onChange: (providerId: string, model: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const usable = useMemo(() => usableForMenu(providers), [providers]);
  const selection = describeSelection(providers, providerId, model);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => { if (!open) setQuery(''); }, [open]);

  const q = query.trim().toLowerCase();
  const groups = usable.map((provider) => ({
    provider,
    models: effectiveModels(provider).filter((item) => !q || item.id.toLowerCase().includes(q) || provider.name.toLowerCase().includes(q)),
  })).filter((group) => group.models.length > 0);

  const pick = (nextProvider: string, nextModel: string) => {
    onChange(nextProvider, nextModel);
    setOpen(false);
  };

  return (
    <div className="model-menu" ref={rootRef}>
      <button type="button" className={cx('model-trigger', open && 'open', selection.empty && 'warn')} onClick={() => setOpen((value) => !value)} title="اختيار المزود والنموذج">
        {providerId ? <ProviderLogo id={providerId} size={16} /> : <LibraryBig size={15} />}
        <span className="model-trigger-text">
          <b>{selection.label}</b>
          <i className="ltr">{selection.sub}</i>
        </span>
        <ChevronDown size={14} className="model-trigger-chevron" />
      </button>
      {open && (
        <div className="model-pop" role="listbox" aria-label="اختيار المزود والنموذج">
          <div className="model-pop-search">
            <Search size={14} />
            <input autoFocus placeholder="ابحث عن مزود أو نموذج..." value={query} onChange={(event) => setQuery(event.target.value)} />
          </div>
          <div className="model-pop-list">
            {allowLocal && !q && (
              <button type="button" className={cx('model-opt local', !providerId && 'on')} onClick={() => pick('', '')}>
                <span className="model-opt-ico"><LibraryBig size={15} /></span>
                <span className="model-opt-text"><b>{LOCAL_LABEL}</b><i>{LOCAL_SUB}</i></span>
                {!providerId && <Check size={15} />}
              </button>
            )}
            {groups.map(({ provider, models }) => (
              <div className="model-group" key={provider.id}>
                <div className="model-group-head">
                  <ProviderLogo id={provider.id} size={15} />
                  <span>{provider.name}</span>
                  <em>{models.length}</em>
                </div>
                {models.map((item) => {
                  const active = providerId === provider.id && model === item.id;
                  return (
                    <button
                      type="button"
                      key={item.id}
                      className={cx('model-opt', active && 'on')}
                      onClick={() => pick(provider.id, item.id)}
                    >
                      <span className="model-opt-text">
                        <b className="ltr">{item.id}</b>
                        {(item.name || item.contextLength) && (
                          <i>{item.name || ''}{item.contextLength ? `${item.name ? ' · ' : ''}سياق ${Math.round(item.contextLength / 1000)}K` : ''}</i>
                        )}
                      </span>
                      {active && <Check size={15} />}
                    </button>
                  );
                })}
              </div>
            ))}
            {q && groups.length === 0 && <div className="model-pop-empty">لا توجد نماذج مطابقة لـ «{query}».</div>}
            {!usable.length && (
              <div className="model-pop-empty">
                <p>لا يوجد مزود جاهز بنماذج محددة بعد.</p>
                <Link to="/providers" onClick={() => setOpen(false)} className="btn btn-sm">فتح صفحة المزودين</Link>
              </div>
            )}
            {usable.length > 0 && (
              <div className="model-pop-foot">
                <Link to="/providers" onClick={() => setOpen(false)}>إدارة المزودين والنماذج</Link>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function ProviderModelFields({ providers, providerId, model, allowLocal = true, onChange, providerLabel = 'المزود', modelLabel = 'النموذج', hint }: {
  providers: Record<string, ProviderState>;
  providerId: string;
  model: string;
  allowLocal?: boolean;
  onChange: (providerId: string, model: string) => void;
  providerLabel?: string;
  modelLabel?: string;
  hint?: string;
}) {
  const usable = useMemo(() => usableForMenu(providers), [providers]);
  const current = providerId ? providers[providerId] : undefined;
  const models = current ? effectiveModels(current) : [];
  const known = models.some((item) => item.id === model);
  const handleProvider = (next: string) => {
    onChange(next, '');
  };

  return (
    <div className="pm-fields">
      <Field label={providerLabel}>
        <Select value={providerId} onChange={(event) => handleProvider(event.target.value)}>
          {allowLocal && <option value="">{LOCAL_LABEL} — {LOCAL_SUB}</option>}
          {usable.map((provider) => (
            <option key={provider.id} value={provider.id}>{provider.name}</option>
          ))}
        </Select>
      </Field>
      {providerId && (
        <Field label={modelLabel} hint={!models.length ? 'لا توجد نماذج محفوظة لهذا المزود. أضف نموذجاً من صفحة المزودين أو أعد جلب القائمة.' : undefined}>
          <Select value={model} onChange={(event) => onChange(providerId, event.target.value)}>
            <option value="">— اختر النموذج —</option>
            {!known && model && <option value={model}>{model}</option>}
            {models.map((item) => <option key={item.id} value={item.id}>{item.id}</option>)}
          </Select>
        </Field>
      )}
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}
