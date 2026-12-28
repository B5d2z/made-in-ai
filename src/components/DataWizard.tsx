import { useEffect, useRef, useState } from 'react';
import { BookOpen, Bot, Database, Download, FileUp, FlaskConical, Globe, PenLine, Pause, Play, Type, X, type LucideIcon } from 'lucide-react';
import { api } from '../services/bridge';
import { EXAMPLES, formatBytes, formatDuration, newJob, parseGenerated, runJob, useLibrary, problem } from '../services/datasets';
import type { DatasetMeta, DatasetProgress, HfDatasetInfo, ImportResult, Template } from '../shared/types';
import { formatNumber } from '../shared/utils';
import { useAppStore } from '../store/useAppStore';
import { toast } from '../store/useUiStore';
import { CleanReportView } from './CleanReport';
import { ProviderModelFields } from './ModelMenu';
import { Button, Field, Input, Modal, Progress, Segmented, Select, Stepper, Switch, Textarea } from './ui';

type Kind = DatasetMeta['kind'];
type Source = 'hf' | 'file' | 'text' | 'ai' | 'manual';
type Sample = { columns?: string[]; sample: Array<Record<string, string>> };

export type WizardProps = {
  onClose: () => void;
  onDone?: (dataset: DatasetMeta) => void;
  kind?: Kind;
  converter?: boolean;
  proposal?: {topic?:string;repo?:string;count:number};
};

function Choice({ icon: Icon, title, text, onClick }: { icon: LucideIcon; title: string; text: string; onClick: () => void }) {
  return (
    <button type="button" className="wz-choice" onClick={onClick}>
      <Icon size={18} />
      <b>{title}</b>
      <span>{text}</span>
    </button>
  );
}

function SampleTable({ data }: { data: Sample }) {
  const columns = data.columns || [...new Set(data.sample.flatMap((row) => Object.keys(row)))];
  return (
    <div className="wz-table">
      <table>
        <thead><tr>{columns.map((c) => <th key={c} dir="auto">{c}</th>)}</tr></thead>
        <tbody>{data.sample.map((row, i) => <tr key={i}>{columns.map((c) => <td key={c}><div dir="auto">{row[c]}</div></td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

function FormatHelp({ kind }: { kind: Kind }) {
  const examples = EXAMPLES[kind === 'train' ? 'train' : 'bank'];
  const [format, setFormat] = useState<keyof typeof examples>('jsonl');
  const copy = async () => {
    try { await navigator.clipboard.writeText(examples[format]); toast('تم نسخ المثال.', 'success'); }
    catch { toast('تعذّر النسخ إلى الحافظة.', 'error'); }
  };
  return (
    <details className="log-details">
      <summary>الصيغ المدعومة: JSON · JSONL · CSV · TXT · Parquet</summary>
      <Segmented value={format} onChange={setFormat} options={[{ value: 'jsonl', label: 'JSONL' }, { value: 'csv', label: 'CSV' }, { value: 'txt', label: 'TXT' }]} />
      <pre className="train-log" dir="auto">{examples[format]}</pre>
      <div className="row-actions">
        <Button size="sm" onClick={() => void copy()}>نسخ المثال</Button>
        <Button size="sm" icon={Download} onClick={() => void api.datasets('saveAs', { name: `example-${kind}.${format}`, content: examples[format] })}>تنزيل ملف نموذجي</Button>
      </div>
      <p className="hint">ملفات JSON هي مصفوفة من نفس الكائنات، وملفات Parquet تحمل نفس أسماء الأعمدة.</p>
    </details>
  );
}

function TemplateEditor({ kind, columns, value, onChange, paths }: { kind: Kind; columns: string[]; value: Template; onChange: (t: Template) => void; paths: string[] }) {
  const [saved, setSaved] = useState<Template[]>([]);
  const [preview, setPreview] = useState<Sample | null>(null);
  useEffect(() => { void api.datasets<Template[]>('templates').then(setSaved).catch(() => {}); }, []);
  const save = async () => {
    const name = value.name?.trim();
    if (!name) { toast('أدخل اسماً للقالب.', 'info'); return; }
    setSaved(await api.datasets<Template[]>('templates', { save: [...saved.filter((t) => t.name !== name), { ...value, name }] }));
    toast('تم حفظ القالب.', 'success');
  };
  const show = async () => {
    try { setPreview(await runJob<Sample>('preview', { paths, kind, template: value })); }
    catch (error) { toast(problem(error), 'error'); }
  };
  return (
    <>
      {saved.length > 0 && (
        <Field label="قوالب محفوظة">
          <Select value="" onChange={(e) => { const t = saved.find((x) => x.name === e.target.value); if (t) onChange(t); }}>
            <option value="">—</option>
            {saved.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
          </Select>
        </Field>
      )}
      {columns.length > 0 && (
        <Field label="الأعمدة المكتشفة" hint="اضغط على عمود لإضافته إلى القالب.">
          <div className="row-actions wz-wrap">
            {columns.map((column) => (
              <Button key={column} size="sm" onClick={() => onChange(value.prompt ? { ...value, response: value.response + `{${column}}` } : { ...value, prompt: `{${column}}` })}>{column}</Button>
            ))}
          </div>
        </Field>
      )}
      <Field label="قالب السؤال"><Textarea rows={2} dir="auto" value={value.prompt} onChange={(e) => onChange({ ...value, prompt: e.target.value })} placeholder="ما معنى كلمة {word}؟" /></Field>
      <Field label="قالب الإجابة"><Textarea rows={2} dir="auto" value={value.response} onChange={(e) => onChange({ ...value, response: e.target.value })} placeholder="{definition}" /></Field>
      <Field label="قيم بديلة عند غياب عمود" hint="سطر لكل عمود بالشكل: column=value">
        <Textarea rows={2} dir="auto" value={Object.entries(value.defaults || {}).map(([k, v]) => `${k}=${v}`).join('\n')}
          onChange={(e) => onChange({ ...value, defaults: Object.fromEntries(e.target.value.split('\n').map((line) => { const at = line.indexOf('='); return at < 0 ? [line, ''] : [line.slice(0, at), line.slice(at + 1)]; })) })} />
      </Field>
      <div className="row-actions">
        <Button size="sm" disabled={!value.prompt || !paths.length} onClick={() => void show()}>معاينة قبل التحويل</Button>
        <Input value={value.name || ''} onChange={(e) => onChange({ ...value, name: e.target.value })} placeholder="اسم القالب" aria-label="اسم القالب" />
        <Button size="sm" disabled={!value.prompt} onClick={() => void save()}>حفظ القالب</Button>
      </div>
      {preview && <SampleTable data={preview} />}
    </>
  );
}

export function DataWizard({ onClose, onDone, kind: preset, converter, proposal }: WizardProps) {
  const providers = useAppStore((state) => state.providers);
  const [kind, setKind] = useState<Kind | null>(preset || (converter ? 'train' : null));
  const [source, setSource] = useState<Source | null>(proposal ? proposal.repo ? 'hf' : 'ai' : converter ? 'file' : null);
  const [name, setName] = useState('');
  const [paths, setPaths] = useState<string[]>([]);
  const [columns, setColumns] = useState<string[]>([]);
  const [sample, setSample] = useState<Sample | null>(null);
  const [useTemplate, setUseTemplate] = useState(!!converter);
  const [template, setTemplate] = useState<Template>({ prompt: '', response: '', defaults: {} });
  const [limit, setLimit] = useState(proposal?.repo ? String(proposal.count) : '');
  const [added, setAdded] = useState<DatasetMeta | null>(null);
  const [text, setText] = useState('');
  const [format, setFormat] = useState('jsonl');
  const [repo, setRepo] = useState(proposal?.repo || '');
  const [info, setInfo] = useState<HfDatasetInfo | null>(null);
  const [config, setConfig] = useState('');
  const [split, setSplit] = useState('');
  const [ai, setAi] = useState({ providerId: '', model: '', topic: proposal?.topic || '', count: proposal?.count ?? 30 });
  const [draft, setDraft] = useState({ q: '', a: '', category: '' });
  const [manual, setManual] = useState<Array<Record<string, string>>>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<DatasetProgress | null>(null);
  const [paused, setPaused] = useState(false);
  const [report, setReport] = useState<ImportResult | null>(null);
  const job = useRef('');
  const stop = useRef(false);

  const step = !kind ? 0 : !source ? 1 : 2;
  const base = () => ({ kind, name: name.trim() || info?.repo || paths[0]?.split(/[\\/]/).pop() || 'dataset', limit: Number(limit) || 0, ...(useTemplate ? { template } : {}) });

  const finish = async (dataset: DatasetMeta) => {
    await useLibrary.getState().refresh();
    toast('أُضيفت البيانات إلى المكتبة.', 'success');
    onDone?.(dataset);
    onClose();
  };
  const work = async (task: () => Promise<void>) => {
    setBusy(true); setAdded(null); setReport(null); setPaused(false); setProgress(null);
    try { await task(); }
    catch (error) { toast(problem(error), 'error'); }
    finally { setBusy(false); }
  };
  const runImport = (command: 'import' | 'hf-import', extra: Record<string, unknown>) => work(async () => {
    job.current = newJob();
    const result = await runJob<ImportResult>(command, { ...base(), ...extra }, setProgress, job.current);
    if (result.cancelled) return;
    setProgress(null);
    setReport(result);
    if (result.ok && result.dataset) {
      await useLibrary.getState().refresh();
      setAdded(result.dataset);
      onDone?.(result.dataset);
    }
  });
  const hfArgs = { repo: info?.repo, config, split };
  const submit = () => {
    if (source === 'file') return runImport('import', { paths, source: 'file', origin: paths.join(' | ') });
    if (source === 'text') return runImport('import', { text, format });
    if (source === 'hf') return runImport('hf-import', { ...hfArgs });
  };
  const halt = async (discard: boolean) => {
    stop.current = true;
    await api.datasets('cancel', { job: job.current, discard, repo: info?.repo });
    setPaused(!discard);
    if (discard) setProgress(null);
  };

  const pickFiles = () => work(async () => {
    const picked = await api.pickFiles(['jsonl', 'json', 'csv', 'txt', 'parquet']);
    if (!picked.length) return;
    setPaths(picked);
    const found = await runJob<Sample>('inspect', { paths: picked, kind });
    setColumns(found.columns || []); setSample(found);
    if (!name) setName(picked[0].split(/[\\/]/).pop()!.replace(/\.[^.]+$/, ''));
  });
  const fetchInfo = () => work(async () => {
    setInfo(null); setSample(null);
    const found = await runJob<HfDatasetInfo>('hf-info', { repo });
    setInfo(found);
    setConfig(found.configs[0]?.name || '');
    setSplit(found.configs[0]?.splits[0]?.name || '');
    if (!found.configs.length) toast('لا توجد ملفات بيانات بصيغة مدعومة في هذا المستودع.', 'info');
  });
  const preview = () => work(async () => {
    const found = await runJob<Sample>('hf-preview', hfArgs);
    setSample(found); setColumns(found.columns || []);
  });

  const generate = () => work(async () => {
    stop.current = false;
    const rows: Array<Record<string, unknown>> = [];
    const shape = kind === 'train' ? '{"prompt":"...","response":"..."}' : '{"question":"...","answer":"..."}';
    const total = Math.max(1, Math.min(2000, ai.count));
    for (let empty = 0; rows.length < total && empty < 3 && !stop.current;) {
      try {
        const reply = await api.llmChat({
          provider: ai.providerId, model: ai.model, url: providers[ai.providerId]?.baseUrl, max: 3000, temperature: 0.8,
          system: 'Reply with JSON Lines only, one object per line, shaped exactly as ' + shape,
          messages: [{ role: 'user', content: `Topic: ${ai.topic}\nWrite ${Math.min(10, total - rows.length)} new distinct items in the language of the topic.\nAlready written: ${rows.slice(-15).map((r) => r.prompt || r.question).join(' | ')}` }],
        });
        const fresh = parseGenerated(reply).filter((r) => (kind === 'train' ? r.prompt && r.response : r.question));
        empty = fresh.length ? 0 : empty + 1;
        rows.push(...fresh.slice(0, total - rows.length));
        setProgress({ job: '', percent: (100 * rows.length) / total, rows: rows.length });
      } catch (error) {
        if (!rows.length) throw error;
        toast(problem(error), 'error');
        break;
      }
    }
    if (!rows.length) throw new Error('لم يُرجع النموذج بيانات صالحة.');
    const result = await runJob<ImportResult>('create', { kind, name: name.trim() || ai.topic.slice(0, 60), records: rows, source: 'ai', origin: ai.model });
    if (result.dataset) await finish(result.dataset);
  });

  const addManual = () => {
    if (!draft.q.trim() || (kind === 'train' && !draft.a.trim())) return;
    setManual([...manual, kind === 'train' ? { prompt: draft.q, response: draft.a } : { question: draft.q, answer: draft.a, category: draft.category }]);
    setDraft({ q: '', a: '', category: draft.category });
  };
  const saveManual = () => work(async () => {
    const result = await runJob<ImportResult>('create', { kind, name: name.trim() || 'بيانات يدوية', records: manual });
    if (result.dataset) await finish(result.dataset);
  });

  const close = () => { if (busy) void halt(true); onClose(); };
  const back = () => {
    setReport(null); setProgress(null); setPaused(false); setSample(null);
    if (source) setSource(null); else setKind(null);
  };
  const running = paused || (busy && !!progress);
  const ready = source === 'file' ? paths.length > 0 : source === 'text' ? !!text.trim() : source === 'hf' ? !!(info && config && split) : false;
  const splitInfo = info?.configs.find((c) => c.name === config)?.splits.find((s) => s.name === split);

  return (
    <Modal open title="إضافة بيانات" icon={Database} width={720} onClose={close} footer={<>
      {added && <Button variant="primary" onClick={onClose}>تم</Button>}
      {step > 0 && !busy && !added && <Button variant="ghost" onClick={back}>السابق</Button>}
      {busy && source === 'hf' && progress?.phase === 'download' && <Button icon={Pause} onClick={() => void halt(false)}>إيقاف مؤقت</Button>}
      {busy && <Button icon={X} onClick={() => void halt(true)}>إلغاء العملية</Button>}
      {paused && !busy && <Button variant="primary" icon={Play} onClick={() => void submit()}>استئناف التحميل</Button>}
      {step === 2 && !paused && source === 'ai' && <Button variant="primary" loading={busy} disabled={!ai.providerId || !ai.model || !ai.topic.trim()} onClick={() => void generate()}>توليد وحفظ</Button>}
      {step === 2 && source === 'manual' && <Button variant="primary" loading={busy} disabled={!manual.length} onClick={() => void saveManual()}>حفظ في المكتبة</Button>}
      {step === 2 && !added && !paused && (source === 'file' || source === 'text' || source === 'hf') && <Button variant="primary" loading={busy} disabled={!ready || (useTemplate && !template.prompt)} onClick={() => void submit()}>استيراد إلى المكتبة</Button>}
    </>}>
      <Stepper steps={['نوع البيانات', 'المصدر', 'التفاصيل']} current={step} />
      {step === 0 && (
        <div className="wz-grid">
          <Choice icon={Database} title="مجموعة بيانات تدريب" text="أزواج سؤال وإجابة أو نصوص" onClick={() => setKind('train')} />
          <Choice icon={BookOpen} title="بنك أسئلة" text="أسئلة لتوليد بيانات التدريب" onClick={() => setKind('bank')} />
          <Choice icon={FlaskConical} title="بنك اختبار" text="أسئلة للتقييم، لا تدخل التدريب أبداً" onClick={() => setKind('test')} />
          <Choice icon={PenLine} title="إنشاء بيانات يدوياً" text="اكتب السجلات بنفسك" onClick={() => { setKind('train'); setSource('manual'); }} />
        </div>
      )}
      {step === 1 && (
        <div className="wz-grid">
          <Choice icon={Globe} title="Hugging Face" text="برابط أو معرّف مجموعة البيانات" onClick={() => setSource('hf')} />
          <Choice icon={FileUp} title="ملف من الجهاز" text="JSON · JSONL · CSV · TXT · Parquet" onClick={() => setSource('file')} />
          <Choice icon={Type} title="إدخال نص مباشر" text="الصق البيانات هنا" onClick={() => setSource('text')} />
          <Choice icon={Bot} title="التوليد بالذكاء الاصطناعي" text="باستخدام مزود متصل" onClick={() => setSource('ai')} />
          <Choice icon={PenLine} title="إدخال يدوي" text="سجلاً بعد سجل" onClick={() => setSource('manual')} />
        </div>
      )}
      {step === 2 && (
        <div className="wz-body">
          <div className="wz-body" hidden={running || !!added}>
          {source === 'manual' && <Segmented value={kind!} onChange={(v) => { setKind(v); setManual([]); }} options={[{ value: 'train', label: 'تدريب' }, { value: 'bank', label: 'بنك أسئلة' }, { value: 'test', label: 'بنك اختبار' }]} />}
          <Field label="الاسم"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="بنك أسئلة النحو والصرف" /></Field>
          {source === 'file' && <>
            <FormatHelp kind={kind!} />
            <div className="row-actions">
              <Button icon={FileUp} disabled={busy} onClick={() => void pickFiles()}>اختيار ملفات</Button>
              <span className="hint ltr">{paths.map((p) => p.split(/[\\/]/).pop()).join(', ')}</span>
            </div>
          </>}
          {source === 'text' && <>
            <FormatHelp kind={kind!} />
            <Segmented value={format} onChange={setFormat} options={[{ value: 'jsonl', label: 'JSONL' }, { value: 'csv', label: 'CSV' }, { value: 'txt', label: 'TXT' }]} />
            <Textarea rows={8} dir="auto" value={text} onChange={(e) => setText(e.target.value)} />
          </>}
          {source === 'hf' && <>
            <Field label="رابط مجموعة البيانات أو معرّفها" hint="يُستخدم HF Token المحفوظ في صفحة المزودين للبيانات المقيّدة.">
              <div className="row-actions">
                <Input dir="ltr" value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="owner/dataset" />
                <Button disabled={!repo.trim() || busy} onClick={() => void fetchInfo()}>جلب المعلومات</Button>
              </div>
            </Field>
            {info && <>
              <div className="metric-strip">
                <div><small>الترخيص</small><b dir="ltr">{info.license || '—'}</b></div>
                <div><small>حجم التنزيل</small><b dir="ltr">{splitInfo?.size ? formatBytes(splitInfo.size) : '—'}</b></div>
                <div><small>عدد السجلات</small><b dir="ltr">{splitInfo?.rows != null ? formatNumber(splitInfo.rows) : '—'}</b></div>
                <div><small>الملفات</small><b dir="ltr">{splitInfo?.files ?? '—'}</b></div>
              </div>
              {info.description && <p className="hint" dir="auto">{info.description}</p>}
              <div className="two-col">
                <Field label="الإعداد (Config)"><Select value={config} onChange={(e) => { setConfig(e.target.value); setSplit(info.configs.find((c) => c.name === e.target.value)?.splits[0]?.name || ''); setSample(null); }}>{info.configs.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}</Select></Field>
                <Field label="القسم (Split)"><Select value={split} onChange={(e) => { setSplit(e.target.value); setSample(null); }}>{(info.configs.find((c) => c.name === config)?.splits || []).map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}</Select></Field>
              </div>
              <Button size="sm" disabled={busy || !split} onClick={() => void preview()}>معاينة البيانات والأعمدة</Button>
            </>}
          </>}
          {(source === 'file' || source === 'hf') && sample && <SampleTable data={sample} />}
          {(source === 'file' || source === 'hf' || source === 'text') && <>
            {source !== 'text' && <Field label="حد أقصى للسجلات (اختياري)" hint="مفيد للمجموعات الضخمة: يُنزَّل ويُستورد ما يكفي فقط. اتركه فارغاً لكل البيانات.">
              <Input type="number" min={1} value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="500000" />
            </Field>}
            <div className="wz-toggle"><Switch checked={useTemplate} onChange={setUseTemplate} label="تحويل بالقوالب" /><span>تحويل الأعمدة بقالب (Dataset Converter)</span></div>
            <p className="hint">يُنظَّف كل ملف تلقائياً: تُحذف السجلات المكررة والفارغة والتالفة في نسخة جديدة، ويبقى ملفك الأصلي كما هو.</p>
            {useTemplate && <TemplateEditor kind={kind!} columns={columns} value={template} onChange={setTemplate} paths={source === 'file' ? paths : []} />}
          </>}
          {source === 'ai' && <>
            <ProviderModelFields providers={providers} providerId={ai.providerId} model={ai.model} onChange={(providerId, model) => setAi({ ...ai, providerId, model })} />
            <Field label="الموضوع"><Textarea rows={3} dir="auto" value={ai.topic} onChange={(e) => setAi({ ...ai, topic: e.target.value })} /></Field>
            <Field label="عدد السجلات"><Input type="number" min={1} max={2000} value={ai.count} onChange={(e) => setAi({ ...ai, count: Number(e.target.value) })} /></Field>
          </>}
          {source === 'manual' && <>
            <Field label="السؤال"><Textarea rows={2} dir="auto" value={draft.q} onChange={(e) => setDraft({ ...draft, q: e.target.value })} /></Field>
            <Field label={kind === 'train' ? 'الإجابة' : 'الإجابة (اختيارية)'}><Textarea rows={2} dir="auto" value={draft.a} onChange={(e) => setDraft({ ...draft, a: e.target.value })} /></Field>
            {kind !== 'train' && <Field label="التصنيف"><Input value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })} /></Field>}
            <div className="row-actions"><Button size="sm" onClick={addManual}>إضافة السجل</Button><span className="hint">{`${manual.length} سجل`}</span></div>
          </>}
          </div>
          {running && (
            <div className="wz-progress">
              <b dir="auto">{name || info?.repo || ai.topic}</b>
              <Progress value={progress?.percent || 0} />
              <span className="hint">
                {!progress ? 'جارٍ التجهيز…' : progress.phase === 'download'
                  ? <bdi>{`${formatBytes(progress.bytes || 0)} / ${formatBytes(progress.total || 0)} · ${formatBytes(progress.speed || 0)}/s · المتبقي ${formatDuration(progress.eta)}`}</bdi>
                  : `${Math.round(progress.percent || 0)}% · ${formatNumber(progress.rows || 0)} سجل`}
              </span>
            </div>
          )}
          {report?.report && <CleanReportView report={report.report} />}
        </div>
      )}
    </Modal>
  );
}
