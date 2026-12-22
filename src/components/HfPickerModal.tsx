import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Cpu, Download, HardDrive, Heart, Search, X } from 'lucide-react';
import { api } from '../services/bridge';
import { BRAND } from '../shared/catalog';
import type { HfModel } from '../shared/types';
import { cx, errorMessage, formatNumber, formatParams, formatBytes, guessParamsFromId } from '../shared/utils';
import { useAppStore } from '../store/useAppStore';
import { toast, useUiStore } from '../store/useUiStore';
import { Button, Input, Modal, Select, Spinner, Tag } from './ui';

type SizeFilter = 'all' | '1' | '3' | '8' | '14' | '32' | '70' | '120' | 'large' | 'fit';

const FILTERS: Array<{ id: SizeFilter; label: string }> = [
  { id: 'all', label: 'الكل' },
  { id: 'fit', label: 'يناسب جهازي' },
  { id: '1', label: 'حتى 1B' },
  { id: '3', label: 'حتى 3B' },
  { id: '8', label: 'حتى 8B' },
  { id: '14', label: 'حتى 14B' },
  { id: '32', label: 'حتى 32B' },
  { id: '70', label: 'حتى 70B' },
  { id: '120', label: 'حتى 120B' },
  { id: 'large', label: 'أكبر من 120B' },
];

const paramCount = (model: HfModel) => model.params || guessParamsFromId(model.id);

export function HfPickerModal() {
  const request = useUiStore((state) => state.hfRequest);
  const close = useUiStore((state) => state.closeHfPicker);
  const hwInfo = useAppStore((state) => state.hwInfo);
  const loadHwInfo = useAppStore((state) => state.loadHwInfo);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<HfModel[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<SizeFilter>('all');
  const [downloading, setDownloading] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ bytes: number; expected: number } | null>(null);
  const searchSeq = useRef(0);
  const open = !!request;
  const mode = request?.mode;
  const gguf = mode === 'gguf';
  const chat = mode === 'chat' || gguf || mode === 'vision';
  const [selections, setSelections] = useState<Record<string, string>>({});

  const memory = useMemo(() => {
    const vram = hwInfo?.device === 'cuda' && hwInfo.gpu ? hwInfo.gpu.vram / 1024 ** 3 : 0;
    const ram = hwInfo ? hwInfo.ram / 1024 ** 3 : 0;
    return { vramGB: vram, ramGB: ram, source: vram > 0 ? 'vram' : 'ram' };
  }, [hwInfo]);

  const needGB = useCallback((model: HfModel) => {
    const params = paramCount(model);
    if (gguf && params) return (params * .65) / 1024 ** 3 + 1.4;
    if (!params) return 0;
    return (params * (memory.vramGB ? 2 : 4)) / 1024 ** 3 + 1.4;
  }, [memory.vramGB, gguf]);

  const fits = useCallback((model: HfModel) => {
    const need = needGB(model);
    if (!need || !hwInfo) return false;
    if (memory.source === 'vram') return need <= memory.vramGB;
    return need <= Math.min(hwInfo.free / 1024 ** 3 * 0.85, memory.ramGB * 0.7);
  }, [hwInfo, memory, needGB]);

  const runSearch = useCallback(async (text: string) => {
    const seq = ++searchSeq.current;
    setLoading(true);
    setError(null);
    try {
      const list = await api.hfSearch(text, mode);
      if (seq !== searchSeq.current) return;
      setResults(Array.isArray(list) ? list : []);
    } catch (err) {
      if (seq !== searchSeq.current) return;
      setResults([]);
      setError('تعذّر الوصول إلى Hugging Face. تحقق من اتصالك بالإنترنت ثم أعد المحاولة.');
      void err;
    } finally {
      if (seq === searchSeq.current) setLoading(false);
    }
  }, [mode]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setFilter('all');
    setError(null);
    setResults([]);
    setDownloading(null);
    setProgress(null);

    void loadHwInfo();
  }, [open, runSearch, loadHwInfo]);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => { void runSearch(query.trim()); }, 420);
    return () => clearTimeout(timer);
  }, [query, open, runSearch]);

  useEffect(() => {
    if (!open) return;
    const off = api.onHf((event) => {
      setProgress((current) => {
        if (!current && !event.bytes) return current;
        return { bytes: event.bytes || 0, expected: event.expected || current?.expected || 0 };
      });
    });
    return () => { if (typeof off === 'function') off(); };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !downloading) close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close, downloading]);

  const filtered = useMemo(() => {
    return results.filter((model) => {
      if (gguf && !model.files?.length) return false;
      if (chat && !gguf && /gguf|ggml|onnx|mlx-community/i.test(model.id)) return false;
      const params = paramCount(model);
      if (filter === 'all') return true;
      if (filter === 'fit') return fits(model);
      if (filter === 'large') return params > 120e9;
      const limit = Number(filter) * 1e9;
      return params > 0 && params <= limit;
    });
  }, [results, filter, fits, chat, gguf]);

  const choose = (model: HfModel) => {
    request?.onPick(model.id);
    toast(`تم اختيار النموذج: ${model.id}`, 'success');
    close();
  };

  const download = async (model: HfModel) => {
    if (downloading) return;
    const filename = gguf ? selections[model.id] || model.files?.find(f => /Q4_K_M/i.test(f)) || model.files?.[0] : undefined;
    const expected = gguf ? 0 : model.bytes || paramCount(model) * 2;
    setDownloading(model.id);
    setProgress({ bytes: 0, expected });
    try {
      const result = await api.hfDownload({ repo: model.id, expected, filename });
      if (result && result.path) {
        request?.onPick(result.path);
        toast('تم تنزيل النموذج واختياره من المجلد المحلي.', 'success');
        close();
      } else {
        toast(result?.error || 'فشل التنزيل', 'error');
      }
    } catch (err) {
      toast('فشل التنزيل: ' + errorMessage(err), 'error');
    } finally {
      setDownloading(null);
      setProgress(null);
    }
  };

  const cancelDownload = () => { void api.hfCancel(); };

  const pct = progress && progress.expected > 0 ? Math.min(99, Math.round((progress.bytes / progress.expected) * 100)) : 0;

  return (
    <Modal
      open={open}
      onClose={() => { if (!downloading) close(); }}
      title={request?.title || 'اختيار نموذج من Hugging Face'}
      icon={Search}
      width={760}
      footer={(
        <div className="hf-foot">
          <span className="hint">
            {gguf ? 'اختر ملف GGUF منفرداً. يلزم تشغيل Ollama لاستيراده.' : chat ? 'نزّل نموذج Instruct أو Chat بصيغة Transformers لتشغيله محلياً. افتح ملفات GGUF من زر Ollama في الدردشة.' : '«اختيار» يستخدم معرّف المستودع مباشرة عند التدريب (يتطلب إنترنت). «تنزيل» يحفظ النموذج في مجلد Downloads داخل مساحة العمل.'}
          </span>
          <Button variant="ghost" onClick={close} disabled={!!downloading}>إغلاق</Button>
        </div>
      )}
    >
      <div className="hf-top">
        <div className="hf-search">
          <Search size={15} />
          <Input
            autoFocus
            placeholder="ابحث عن نموذج: qwen، llama، gemma، smollm..."
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="hf-search-input"
          />
          {query && (
            <button type="button" className="hf-clear" onClick={() => setQuery('')} aria-label="مسح البحث"><X size={14} /></button>
          )}
        </div>
        <div className="hf-chips">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={cx('chip', filter === item.id && 'on')}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="hf-hw">
        {hwInfo ? (
          <>
            {hwInfo.gpu ? <Tag tone="info"><Cpu size={12} /> {hwInfo.gpu.name} · {formatBytes(hwInfo.gpu.vram)} VRAM</Tag> : <Tag><Cpu size={12} /> تشغيل على المعالج</Tag>}
            <Tag><HardDrive size={12} /> {formatBytes(hwInfo.ram)} RAM</Tag>
            <span className="hint">{gguf ? 'تقدير تقريبي لضغط Q4. يعتمد الاستهلاك على الملف والسياق.' : 'تقدير لتحميل الأوزان فقط. التدريب والسياق يحتاجان ذاكرة إضافية.'}</span>
          </>
        ) : <span className="hint">جارٍ قراءة مواصفات الجهاز…</span>}
      </div>

      {downloading && (
        <div className="hf-progress">
          <div className="hf-progress-row">
            <span className="ltr mono">{downloading}</span>
            <div className="hf-progress-actions">
              <span>{progress && progress.bytes ? formatBytes(progress.bytes) : 'جارٍ البدء…'}{progress?.expected ? ` / ${formatBytes(progress.expected)}` : ''}</span>
              <Button size="sm" variant="ghost" icon={X} onClick={cancelDownload}>إلغاء</Button>
            </div>
          </div>
          <div className="progress"><i style={{ width: `${pct}%` }} /></div>
        </div>
      )}

      <div className="hf-list">
        {loading && !results.length && (
          <div className="hf-state"><Spinner size={20} /><span>جارٍ البحث في Hugging Face…</span></div>
        )}
        {error && <div className="hf-state error"><span>{error}</span><Button size="sm" onClick={() => void runSearch(query.trim())}>إعادة المحاولة</Button></div>}
        {!loading && !error && filtered.length === 0 && (
          <div className="hf-state"><span>لا توجد نتائج مطابقة. جرّب كلمة بحث أخرى أو غيّر الفلتر.</span></div>
        )}
        {filtered.map((model) => {
          const params = paramCount(model);
          const need = needGB(model);
          const fit = fits(model);
          return (
            <div className="hf-row" key={model.id}>
              <div className="hf-row-main">
                <div className="hf-row-id ltr">{model.id}</div>
                <div className="hf-row-meta">
                  <span>{formatParams(params)}</span>
                  {!!model.bytes && <span>{formatBytes(model.bytes)}</span>}
                  {need > 0 && <span>يحتاج ~{need.toFixed(1)} GB</span>}
                  <span><Download size={11} /> {formatNumber(model.downloads)}</span>
                  <span><Heart size={11} /> {formatNumber(model.likes)}</span>
                  {model.gated && <Tag tone="warning">يتطلب موافقة</Tag>}
                  {hwInfo && params > 0 && (fit ? <Tag tone="success">يناسب جهازك</Tag> : <Tag tone="danger">ذاكرة أكبر</Tag>)}
                </div>
              </div>
              <div className="hf-row-actions">
                {gguf && <Select className="gguf-file" value={selections[model.id] || model.files?.find(f => /Q4_K_M/i.test(f)) || model.files?.[0] || ''}
                  onChange={e => setSelections(current => ({ ...current, [model.id]: e.target.value }))} disabled={!!downloading}>
                  {model.files?.map(f => <option key={f} value={f}>{f}</option>)}
                </Select>}
                {!chat && <Button size="sm" variant="primary" onClick={() => choose(model)} disabled={!!downloading}>اختيار</Button>}
                <Button size="sm" variant={chat ? "primary" : "default"} icon={Download} onClick={() => void download(model)} disabled={!!downloading}>{chat ? 'تثبيت وتشغيل' : 'تنزيل'}</Button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="hf-source hint">
        النتائج من huggingface.co — نماذج <span className="ltr">{gguf ? 'GGUF' : mode === 'vision' ? 'image-text-to-text' : 'text-generation'}</span> مرتبة حسب التنزيلات. {BRAND.name}
      </div>
    </Modal>
  );
}
