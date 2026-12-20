import { useEffect, useMemo, useState } from 'react';
import {
  Check, CircleAlert, Eye, EyeOff, KeyRound, Plus, RefreshCw, Search, ServerCog, ShieldCheck, Trash2, Unplug, X,
} from 'lucide-react';
import {
  Button, Card, Field, Input, Modal, Tag, HelpTip,
} from '../components/ui';
import {
  PROVIDER_BY_ID, PROVIDER_CATEGORY_LABEL, PROVIDER_CATALOG, type ProviderCatalogItem,
} from '../shared/catalog';
import type { ModelInfo, ProviderCategory, ProviderState } from '../shared/types';
import { cx, formatNumber, relativeTime } from '../shared/utils';
import { effectiveModels, orderedProviderStates, selectedModelsOf } from '../services/providers';
import { validProviderModelId } from '../services/modelIds';
import { flushConfig, useAppStore } from '../store/useAppStore';
import { askConfirm, toast } from '../store/useUiStore';
import { ProviderLogo } from '../components/ProviderLogo';

const CATEGORY_ORDER: ProviderCategory[] = ['commercial', 'cloud', 'local', 'custom'];

function metaOf(provider: ProviderState): ProviderCatalogItem | undefined {
  return PROVIDER_BY_ID[provider.id];
}

function needsKey(provider: ProviderState): boolean {
  const meta = metaOf(provider);
  return meta ? meta.needsKey : false;
}

function canEditBase(provider: ProviderState): boolean {
  const meta = metaOf(provider);
  return provider.custom || !!meta?.baseEditable;
}

export function Providers() {
  const providers = useAppStore((state) => state.providers);
  const connectProvider = useAppStore((state) => state.connectProvider);
  const refreshProviderModels = useAppStore((state) => state.refreshProviderModels);
  const toggleProviderModel = useAppStore((state) => state.toggleProviderModel);
  const addManualModel = useAppStore((state) => state.addManualModel);
  const removeManualModel = useAppStore((state) => state.removeManualModel);
  const disconnectProvider = useAppStore((state) => state.disconnectProvider);
  const deleteCustomProvider = useAppStore((state) => state.deleteCustomProvider);
  const disconnectAllProviders = useAppStore((state) => state.disconnectAllProviders);
  const addCustomProvider = useAppStore((state) => state.addCustomProvider);
  const encryptionAvailable = useAppStore((state) => state.encryptionAvailable);

  const ordered = useMemo(() => orderedProviderStates(providers), [providers]);
  const firstConnected = ordered.find((provider) => provider.connected);
  const [selectedId, setSelectedId] = useState(() => firstConnected?.id || PROVIDER_CATALOG[0].id);
  const selected = providers[selectedId] || ordered[0];

  const [keyInput, setKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [baseInput, setBaseInput] = useState('');
  const [busy, setBusy] = useState<'connect' | 'refresh' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [modelQuery, setModelQuery] = useState('');
  const [manualInput, setManualInput] = useState('');

  const [addOpen, setAddOpen] = useState(false);
  const [addName, setAddName] = useState('');
  const [addBase, setAddBase] = useState('');
  const [addKey, setAddKey] = useState('');
  const [addModels, setAddModels] = useState('');
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  useEffect(() => {
    if (!selected) return;
    setKeyInput('');
    setShowKey(false);
    setBaseInput(selected.baseUrl || metaOf(selected)?.baseUrl || '');
    setError(null);
    setModelQuery('');
    setManualInput('');
  }, [selected?.id]);

  const connectedCount = ordered.filter((provider) => provider.connected).length;
  const readyCount = ordered.filter((provider) => provider.connected && effectiveModels(provider).length > 0).length;

  const grouped = useMemo(() => {
    const map = new Map<ProviderCategory, ProviderState[]>();
    ordered.forEach((provider) => {
      const list = map.get(provider.category) || [];
      list.push(provider);
      map.set(provider.category, list);
    });
    return CATEGORY_ORDER.filter((category) => map.has(category)).map((category) => ({ category, items: map.get(category)! }));
  }, [ordered]);

  if (!selected) return null;

  const meta = metaOf(selected);
  const keyRequired = needsKey(selected);
  const baseEditable = canEditBase(selected);
  const models = effectiveModels(selected);
  const chosen = selectedModelsOf(selected);
  const chosenSet = new Set(chosen);
  const chosenKey = chosen.join('\u0000');
  const manualSet = new Set(selected.manualModels || []);
  const savedBase = selected.baseUrl || meta?.baseUrl || '';
  const dirtyKey = !!keyInput.trim();
  const dirtyBase = baseEditable && baseInput.trim().replace(/\/+$/, '') !== savedBase.replace(/\/+$/, '');
  const needsConnect = !selected.connected || dirtyKey || dirtyBase;

  const filteredModels = useMemo(() => {
    const q = modelQuery.trim().toLowerCase();
    const order = new Map(chosenKey ? chosenKey.split('\u0000').map((id, index) => [id, index] as const) : []);
    const list: Array<{ model: ModelInfo; manual: boolean }> = models.map((model) => ({ model, manual: manualSet.has(model.id) && !selected.models.some((item) => item.id === model.id) }));
    list.sort((a, b) => {
      const ai = order.has(a.model.id) ? order.get(a.model.id)! : Number.MAX_SAFE_INTEGER;
      const bi = order.has(b.model.id) ? order.get(b.model.id)! : Number.MAX_SAFE_INTEGER;
      return ai - bi;
    });
    if (!q) return list;
    return list.filter(({ model }) => model.id.toLowerCase().includes(q) || (model.name || '').toLowerCase().includes(q));
  }, [models, modelQuery, manualSet, selected.models, chosenKey]);

  const handleSave = async () => {
    if (busy) return;
    setError(null);
    if (keyRequired && !keyInput.trim() && !selected.hasKey) {
      setError('أدخل مفتاح API أولاً.');
      return;
    }
    if (baseEditable && !baseInput.trim()) {
      setError('أدخل عنوان الخدمة (Base URL).');
      return;
    }
    if (baseEditable && baseInput.trim() && !/^https?:\/\//i.test(baseInput.trim())) {
      setError('عنوان الخدمة يجب أن يبدأ بـ http:// أو https://');
      return;
    }
    setBusy(needsConnect ? 'connect' : 'refresh');
    try {
      const result = needsConnect
        ? await connectProvider(selected.id, { apiKey: keyInput, baseUrl: baseEditable ? baseInput : undefined })
        : await refreshProviderModels(selected.id);
      if (result.ok) {
        toast(
          needsConnect
            ? `تم ربط ${selected.name}${result.models ? ` وتحميل ${result.models} نموذجاً` : ''}. اختر نموذجاً أو أكثر من القائمة.`
            : `تم تحديث قائمة النماذج (${result.models || 0}).`,
          'success',
        );
        setKeyInput('');
        setShowKey(false);
      } else {
        setError(result.error || 'تعذّر الاتصال بالمزود.');
      }
    } finally {
      setBusy(null);
    }
  };

  const handleDisconnect = () => {
    if (selected.custom) {
      askConfirm({
        title: `حذف المزود «${selected.name}»؟`,
        body: 'سيُحذف المزود المخصص ومفتاحه المشفّر نهائياً. المشاريع المرتبطة به لن تتأثر.',
        confirmLabel: 'حذف المزود',
        danger: true,
        onConfirm: async () => {
          await deleteCustomProvider(selected.id);
          setSelectedId(PROVIDER_CATALOG[0].id);
        },
      });
      return;
    }
    askConfirm({
      title: `فصل ${selected.name}؟`,
      body: 'سيُحذف مفتاح API المشفّر وقائمة النماذج المحفوظة لهذا المزود. يمكنك إعادة الربط في أي وقت.',
      confirmLabel: 'فصل المزود',
      danger: true,
      onConfirm: async () => { await disconnectProvider(selected.id); },
    });
  };

  const handleDisconnectAll = () => {
    askConfirm({
      title: 'فصل جميع المزودين؟',
      body: 'سيتم حذف جميع مفاتيح API المشفّرة وقوائم النماذج المحددة لكل المزودين. لن تتأثر مشاريعك أو بياناتك.',
      confirmLabel: 'فصل الكل',
      danger: true,
      onConfirm: async () => { await disconnectAllProviders(); },
    });
  };

  const handleAddManual = async () => {
    const value = manualInput.trim();
    if (!value) return;
    if (!validProviderModelId(value)) {
      toast('معرّف النموذج غير صالح: اكتبه دون مسافات (مثال: gpt-4.1-mini).', 'error');
      return;
    }

    if (!addManualModel(selected.id, value)) {
      toast('هذا النموذج موجود ومختار بالفعل.', 'info');
      return;
    }
    setManualInput('');
    setModelQuery('');
    if (!await flushConfig()) return;
    toast(`أُضيف معرّف النموذج «${value}» وتم اعتماده.`, 'success');
  };

  const submitCustom = async () => {
    if (addBusy) return;
    setAddError(null);
    const manualIds = [...new Set(
      addModels.split(/[\n,،;]+/).map((item) => item.trim()).filter(Boolean),
    )];
    if (manualIds.some(item => !validProviderModelId(item))) {
      setAddError('معرّفات النماذج يجب أن تكون دون مسافات (مثال: my-model).');
      return;
    }
    setAddBusy(true);
    try {
      const result = await addCustomProvider({ name: addName, baseUrl: addBase, apiKey: addKey, models: manualIds });
      if (result.id && result.ok) {
        toast(`تمت إضافة المزود «${addName.trim()}»${result.models ? ` وتحميل ${result.models} نموذجاً` : ''}.`, 'success');
        setSelectedId(result.id);
        setAddOpen(false);
        setAddName(''); setAddBase(''); setAddKey(''); setAddModels('');
      } else if (result.id && !result.ok) {
        setSelectedId(result.id);
        setAddOpen(false);
        setAddName(''); setAddBase(''); setAddKey(''); setAddModels('');
        toast('أُضيف المزود لكن تعذّر جلب النماذج: ' + (result.error || 'خطأ غير معروف') + (manualIds.length ? ' — تم اعتماد معرّفات النماذج اليدوية.' : ''), 'error');
      } else {
        setAddError(result.error || 'تعذّر إضافة المزود.');
      }
    } finally {
      setAddBusy(false);
    }
  };

  return (
    <div className="page-inner">
      <div className="page-head">
        <div>
          <h1>المزودون والنماذج</h1>
          <p className="sub">اربط حساباتك لدى مزودي الذكاء الاصطناعي، اجلب النماذج المتاحة، واختر نموذجاً أو أكثر لكل مزود بنفسك.</p>
        </div>
        <div className="head-actions">
          <Tag tone={connectedCount ? 'success' : 'neutral'}>{connectedCount} متصل · {readyCount} جاهز</Tag>
          {ordered.some((provider) => provider.connected || provider.hasKey) && (
            <Button variant="ghost" icon={Unplug} onClick={handleDisconnectAll}>فصل الكل</Button>
          )}
          <Button variant="primary" icon={Plus} onClick={() => { setAddError(null); setAddOpen(true); }}>مزود مخصص</Button>
        </div>
      </div>

      <div className="providers-layout">
        <Card className="providers-list-card" pad={false}>
          <div className="providers-list-head">
            <span>{ordered.length} مزوداً</span>
            <span className="hint">اختر مزوداً لعرض إعداداته</span>
          </div>
          <div className="providers-list">
            {grouped.map((group) => (
              <div key={group.category} className="provider-group">
                <div className="provider-group-label">{PROVIDER_CATEGORY_LABEL[group.category]}</div>
                {group.items.map((provider) => {
                  const active = provider.id === selected.id;
                  const count = effectiveModels(provider).length;
                  const picked = selectedModelsOf(provider);
                  return (
                    <button
                      type="button"
                      key={provider.id}
                      className={cx('provider-row', active && 'active')}
                      onClick={() => setSelectedId(provider.id)}
                    >
                      <span className="provider-tile"><ProviderLogo id={provider.id} size={21} /></span>
                      <span className="provider-row-main">
                        <span className="provider-row-name">
                          <b>{provider.name}</b>
                          {provider.custom && <Tag>مخصص</Tag>}
                        </span>
                        <span className="provider-row-sub">
                          {provider.connected
                            ? picked.length > 1
                              ? <span className="ltr ellipsis" title={picked.join(', ')}>{`${picked[0]} +${picked.length - 1}`}</span>
                              : picked.length === 1
                                ? <span className="ltr ellipsis" title={picked[0]}>{picked[0]}</span>
                                : !provider.verified
                                  ? <em className="warn-text">{needsKey(provider) ? 'تعذّر جلب النماذج' : 'تعذّر الاتصال'}</em>
                                  : <em className="warn-text">لم يُختر نموذج</em>
                            : provider.hasKey ? 'المفتاح محفوظ — جلب النماذج' : keyRequired ? 'غير متصل' : 'محلي — جاهز للربط'}
                        </span>
                      </span>
                      <span className="provider-row-side">
                        <i className={cx('dot', provider.connected && 'on')} />
                        {picked.length > 1
                          ? <small>{`${picked.length} مختار`}</small>
                          : count > 0 && <small>{`${count} نموذج`}</small>}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </Card>

        <Card className="provider-detail" pad={false}>
          <div className="provider-detail-scroll">
            <div className="provider-head">
              <span className="provider-tile big"><ProviderLogo id={selected.id} size={28} /></span>
              <div className="provider-head-main">
                <div className="provider-head-name">
                  <h2>{selected.name}</h2>
                  {selected.connected && selected.verified
                    ? <Tag tone="success">متصل</Tag>
                    : selected.connected || selected.hasKey
                      ? <Tag tone="warning">{selected.connected && !keyRequired ? 'تعذّر الاتصال' : 'المفتاح محفوظ'}</Tag>
                      : <Tag>غير متصل</Tag>}
                  {selected.verified && <Tag tone="info">النماذج محدّثة</Tag>}
                </div>
                <p>{meta?.description || selected.description}</p>
                <div className="provider-meta">
                  <span>{PROVIDER_CATEGORY_LABEL[selected.category]}</span>
                  {selected.lastSync ? <span>آخر مزامنة {relativeTime(selected.lastSync)}</span> : null}
                  {chosen.length > 0 ? (
                    <span className="ltr" title={chosen.join(', ')}>
                      {`المفضل: ${chosen[0]}${chosen.length > 1 ? ` +${chosen.length - 1}` : ''}`}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>

            {encryptionAvailable === false && (
              <div className="alert alert-danger">
                <CircleAlert size={15} />
                <span>تشفير النظام (safeStorage) غير متاح حالياً، لذا لا يمكن حفظ مفاتيح API بشكل آمن على هذا الجهاز.</span>
              </div>
            )}
            {(error || (selected.lastError && !busy)) && (
              <div className="alert alert-danger provider-error" role="alert">
                <CircleAlert size={15} />
                <div className="provider-error-body">
                  <b>فشل التحقق من الاتصال بالمزود</b>
                  <span className="error-detail">{error || selected.lastError}</span>
                  {selected.lastError && !busy && (
                    <span className="hint">أصلح المفتاح أو العنوان ثم أعد المحاولة، أو أضف معرّف النموذج يدوياً بالأسفل ويمكنك المتابعة.</span>
                  )}
                </div>
              </div>
            )}

            <div className="form-block">
              <div className="block-title">
                <KeyRound size={14} /> الاتصال بالمزود
                {keyRequired && <HelpTip text="يُشفَّر المفتاح عبر safeStorage ويُخزَّن محلياً على جهازك فقط، ولا يُعاد عرضه للواجهة بعد الحفظ." />}
              </div>
              {keyRequired ? (
                <Field
                  label={meta?.keyLabel || 'مفتاح API'}
                  aside={selected.hasKey ? <span className="saved-key"><ShieldCheck size={12} /> محفوظ مشفر <span className="ltr">{selected.keyHint || '••••'}</span></span> : undefined}
                  hint={selected.hasKey ? 'اترك الحقل فارغاً للإبقاء على المفتاح الحالي، أو اكتب مفتاحاً جديداً لاستبداله.' : 'يُحفظ المفتاح مشفّراً على جهازك ولا يُرسل إلا إلى المزود نفسه.'}
                >
                  <div className="input-with-btn">
                    <Input
                      type={showKey ? 'text' : 'password'}
                      dir="ltr"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={selected.hasKey ? '••••••••••••  (اكتب مفتاحاً جديداً للتغيير)' : (meta?.keyPlaceholder || 'أدخل المفتاح')}
                      value={keyInput}
                      onChange={(event) => setKeyInput(event.target.value)}
                    />
                    <Button variant="ghost" size="icon" icon={showKey ? EyeOff : Eye} onClick={() => setShowKey((value) => !value)} aria-label={showKey ? 'إخفاء المفتاح' : 'إظهار المفتاح'} />
                  </div>
                </Field>
              ) : (
                <p className="hint block-hint">
                  {selected.category === 'local'
                    ? 'هذا المزود يعمل محلياً على جهازك ولا يحتاج إلى مفتاح API. شغّل الخادم أولاً ثم اضغط «ربط وجلب النماذج».'
                    : 'هذا المزود المخصص لا يتطلب مفتاحاً، أو أدخل المفتاح أدناه إذا كان خادمك يتطلبه.'}
                </p>
              )}

              {(!keyRequired || selected.custom) && (
                <Field
                  label="مفتاح API (اختياري)"
                  hint={selected.custom ? 'أضف مفتاحاً فقط إذا كان الخادم المخصص يتطلب مصادقة Bearer.' : 'لا يحتاج الخوادم المحلية عادةً إلى مفتاح.'}
                >
                  <Input
                    type={showKey ? 'text' : 'password'}
                    dir="ltr"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={selected.hasKey ? 'محفوظ مشفر — اكتب مفتاحاً جديداً للتغيير' : 'غير مطلوب عادةً'}
                    value={keyInput}
                    onChange={(event) => setKeyInput(event.target.value)}
                  />
                </Field>
              )}

              {baseEditable && (
                <Field
                  label="عنوان الخدمة (Base URL)"
                  hint={selected.category === 'local' ? 'عدّله فقط إذا كان الخادم يعمل على منفذ أو جهاز مختلف.' : 'يجب أن تكون الخدمة متوافقة مع OpenAI Chat Completions.'}
                >
                  <Input
                    dir="ltr"
                    className="mono"
                    placeholder="https://api.example.com/v1"
                    value={baseInput}
                    onChange={(event) => setBaseInput(event.target.value)}
                  />
                </Field>
              )}

              <div className="form-actions">
                <Button
                  variant="primary"
                  icon={needsConnect ? KeyRound : RefreshCw}
                  loading={busy !== null}
                  onClick={() => void handleSave()}
                >
                  {needsConnect
                    ? (selected.connected ? 'حفظ وتحديث النماذج' : 'ربط وجلب النماذج')
                    : 'تحديث قائمة النماذج'}
                </Button>
                {(selected.connected || selected.hasKey || selected.custom) && (
                  <Button variant={selected.custom ? 'danger' : 'ghost'} icon={selected.custom ? Trash2 : Unplug} onClick={handleDisconnect}>
                    {selected.custom ? 'حذف المزود' : 'فصل المزود'}
                  </Button>
                )}
              </div>
            </div>

            <div className="form-block models-block">
              <div className="block-title">
                <Search size={14} /> النماذج المعتمدة
                {chosen.length > 0
                  ? (
                    <Tag tone="silver" className="ltr">
                      {chosen.length === 1 ? chosen[0] : `${chosen[0]} +${chosen.length - 1}`}
                    </Tag>
                  )
                  : <Tag tone="warning">لم يُختر بعد</Tag>}
              </div>

              <p className="hint block-hint">
                {selected.connected
                  ? 'اختر نموذجاً أو أكثر من القائمة، أو أضف معرّفات نماذج يدوياً. كل اختياراتك تُحفظ تلقائياً.'
                  : 'لم يُربط المزود بعد — يمكنك مع ذلك إضافة معرّفات النماذج (Model IDs) يدوياً الآن، وستبقى محفوظة ومختارة بعد الربط.'}
              </p>

              <div className="manual-model">
                <div className="manual-model-field">
                  <label htmlFor="manual-model-input">معرّف النموذج (Model ID)</label>
                  <Input
                    id="manual-model-input"
                    dir="ltr"
                    className="mono" spellCheck={false} aria-label="معرّف النموذج"
                    placeholder="مثال: gpt-4.1-mini أو deepseek-chat"
                    value={manualInput}
                    onChange={(event) => setManualInput(event.target.value)}
                    onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) void handleAddManual(); }}
                  />
                </div>
                <Button variant="primary" icon={Plus} onClick={() => void handleAddManual()} disabled={!manualInput.trim()}>إضافة واعتماد</Button>
              </div>
              <p className="hint">
                اكتب أي معرّف نموذج يدوياً (كما يستقبله المزود بالضبط) ثم اضغط «إضافة واعتماد». يُضاف إلى قائمة النماذج ويُختار مباشرة، ويمكنك اعتماد أكثر من نموذج للمزود نفسه. النموذج المفضل (أول اختيار) يُستخدم كاختيار مفترض في صفحات التدريب والتوليد، ويمكنك تغييره من هناك.
              </p>

              {models.length > 0 && (
                <div className="search-box">
                  <Search size={14} />
                  <input
                    placeholder={`ابحث بين ${models.length} نموذجاً...`}
                    value={modelQuery}
                    onChange={(event) => setModelQuery(event.target.value)}
                  />
                  {modelQuery && <button type="button" onClick={() => setModelQuery('')} aria-label="مسح"><X size={13} /></button>}
                </div>
              )}
              {selected.connected && !selected.verified && (
                <div className="alert alert-warning" role="status">
                  <CircleAlert size={15} />
                  <span>
                    {selected.lastError
                      ? `تعذّر جلب قائمة النماذج: ${selected.lastError} `
                      : 'لم تُجلب قائمة النماذج بعد. '}
                    أضف معرّف النموذج يدوياً بالأعلى واعتمده للمتابعة.
                  </span>
                </div>
              )}
              {models.length > 0 && (
                <div className="model-list">
                  {filteredModels.length === 0 && (
                    <div className="model-list-empty">لا توجد نماذج مطابقة للبحث.</div>
                  )}
                  {filteredModels.map(({ model, manual }) => {
                    const active = chosenSet.has(model.id);
                    const primary = active && chosen[0] === model.id;
                    return (
                      <div key={model.id} className={cx('model-row', active && 'active')}>
                        <button
                          type="button"
                          className="model-row-main"
                          aria-pressed={active}
                          onClick={() => toggleProviderModel(selected.id, model.id)}
                        >
                          <span className="model-radio">{active && <Check size={12} />}</span>
                          <span className="model-row-text">
                            <b className="ltr">{model.id}</b>
                            <i>
                              {model.name && model.name !== model.id ? <span className="ltr">{model.name}</span> : null}
                              {model.contextLength ? ` · سياق ${formatNumber(model.contextLength)} رمز` : ''}
                              {manual ? ' · معرّف يدوي' : ''}
                            </i>
                          </span>
                          {primary ? <Tag tone="silver">المفضل</Tag> : active ? <Tag tone="success">مختار</Tag> : null}
                        </button>
                        {manual && (
                          <button type="button" className="model-row-remove" title="إزالة النموذج اليدوي" onClick={() => removeManualModel(selected.id, model.id)}>
                            <X size={14} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              {selected.connected && selected.verified && models.length === 0 && (
                <div className="model-list-empty">لم يُعد المزود أي نماذج محادثة. أضف معرّف النموذج يدوياً بالأعلى.</div>
              )}

            </div>
          </div>
        </Card>
      </div>

      <Modal
        open={addOpen}
        onClose={() => { if (!addBusy) setAddOpen(false); }}
        title="إضافة مزود مخصص"
        icon={ServerCog}
        width={500}
        footer={(
          <>
            <Button variant="ghost" onClick={() => setAddOpen(false)} disabled={addBusy}>إلغاء</Button>
            <Button variant="primary" loading={addBusy} onClick={() => void submitCustom()}>إضافة وربط</Button>
          </>
        )}
      >
        <p className="hint modal-lead">
          أضف أي خدمة متوافقة مع OpenAI Chat Completions API (مثل خادم بعيد، بوابة داخلية، أو خدمة سحابية أخرى).
        </p>
        {addError && <div className="alert alert-danger"><CircleAlert size={15} /><span>{addError}</span></div>}
        <Field label="اسم المزود">
          <Input placeholder="مثال: خادمي الداخلي" value={addName} onChange={(event) => setAddName(event.target.value)} />
        </Field>
        <Field label="عنوان الخدمة (Base URL)" hint="عادةً ينتهي بـ ‎/v1‎، وسيُستخدم ‎/chat/completions‎ و‎/models‎ تحت هذا العنوان.">
          <Input dir="ltr" className="mono" placeholder="https://api.example.com/v1" value={addBase} onChange={(event) => setAddBase(event.target.value)} />
        </Field>
        <Field label="مفتاح API (اختياري)" hint="يُحفظ مشفّراً على جهازك ولا يظهر مرة أخرى في الواجهة.">
          <Input dir="ltr" type="password" autoComplete="off" placeholder="sk-..." value={addKey} onChange={(event) => setAddKey(event.target.value)} />
        </Field>
        <Field
          label="معرّفات النماذج (اختياري)"
          hint="أضف معرّف نموذج أو أكثر (سطر لكل معرّف أو مفصولة بفاصلة) — تُعتمد مباشرة حتى لو فشل جلب قائمة النماذج من الخادم."
        >
          <textarea
            className="textarea mono"
            dir="ltr"
            rows={3}
            placeholder={'my-model-1\nmy-model-2'}
            value={addModels}
            onChange={(event) => setAddModels(event.target.value)}
          />
        </Field>
      </Modal>
    </div>
  );
}
