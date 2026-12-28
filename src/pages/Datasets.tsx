import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bot, ClipboardList, CopyMinus, Database, Download, Eye, Merge, Pencil, PlusCircle, Search, Shuffle, Trash2, Wand2 } from 'lucide-react';
import { DataWizard, type WizardProps } from '../components/DataWizard';
import { DatasetDetails } from '../components/DatasetDetails';
import { DatasetViewer } from '../components/DatasetViewer';
import { GenerateFromBank } from '../components/GenerateFromBank';
import { AnnotationStudio } from '../components/AnnotationStudio';
import { Button, Card, EmptyState, Field, Input, Modal, Progress, Segmented, Tag } from '../components/ui';
import { api } from '../services/bridge';
import { CATEGORY_LABEL, KIND_LABEL, LANGUAGE_LABEL, METHOD_LABEL, SOURCE_LABEL, trainingKinds, formatBytes, runJob, useLibrary, problem } from '../services/datasets';
import type { DatasetMeta, ImportResult } from '../shared/types';
import { formatDate, formatNumber } from '../shared/utils';
import { useAppStore } from '../store/useAppStore';
import { askConfirm, toast } from '../store/useUiStore';

const damaged=(name:string)=>/[?؟]{3,}|\uFFFD/.test(name);
const displayName=(item:DatasetMeta)=>damaged(item.name)?[KIND_LABEL[item.kind],formatNumber(item.rows),item.id.slice(-5)].join(' · '):item.name;
let adopting = false;
async function adoptLegacy() {
  if (adopting) return;
  adopting = true;
  try {
    for (const report of [...useAppStore.getState().datasets]) {
      try {
        const result = await runJob<ImportResult>('import', { paths: [report.path], kind: 'train', name: report.name, origin: report.path });
        const index = useAppStore.getState().datasets.findIndex((d) => d.path === report.path);
        if (result.ok && index >= 0) useAppStore.getState().removeDataset(index);
        await useLibrary.getState().refresh();
      } catch {}
    }
  } finally { adopting = false; }
}

export function Datasets() {
  const navigate = useNavigate();
  const { items, loaded, refresh } = useLibrary();
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [wizard, setWizard] = useState<Omit<WizardProps, 'onClose'> | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [viewing, setViewing] = useState<DatasetMeta | null>(null);
  const [generating, setGenerating] = useState<DatasetMeta | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [naming, setNaming] = useState<{ title: string; value: string; apply: (value: string) => Promise<unknown> } | null>(null);
  const [task, setTask] = useState<{ label: string; percent: number } | null>(null);
  const [annotate, setAnnotate] = useState(false);
  const [annotateFolder, setAnnotateFolder] = useState('');
  const [leak, setLeak] = useState<{ overlap: number; clean: boolean; leaks: Array<{ text: string }> } | null>(null);

  useEffect(() => { void refresh().then(adoptLegacy); }, [refresh]);

  const shown = useMemo(() => items.filter((item) => (filter === 'all' || (filter === 'bank' || filter === 'test' ? item.kind === filter : item.kind === 'train' && (item.category || 'unknown') === filter))
    && displayName(item).toLowerCase().includes(query.trim().toLowerCase())), [items, filter, query]);

  const act = async (label: string, work: (progress: (p: { percent?: number }) => void) => Promise<unknown>) => {
    setTask({ label, percent: 0 });
    try { await work((p) => setTask({ label, percent: p.percent || 0 })); await refresh(); }
    catch (error) { toast(problem(error), 'error'); }
    finally { setTask(null); }
  };
  const exportOne = async (item: DatasetMeta) => {
    const dest = await api.datasets<string | null>('saveAs', { name: `${item.name.replace(/[\\/:*?"<>|]/g, '_')}.jsonl` });
    if (dest) await act('تصدير', async (p) => { await runJob('export', { id: item.id, dest }, p); toast('تم التصدير.', 'success'); });
  };
  const remove = (item: DatasetMeta) => askConfirm({
    title: `حذف «${item.name}» من المكتبة؟`,
    body: 'ستُحذف نسخة المكتبة نهائياً ولن تتمكن المشاريع المرتبطة بها من التدريب عليها. ملفاتك الأصلية لا تتأثر.',
    confirmLabel: 'حذف', danger: true,
    onConfirm: () => act('حذف', () => api.datasets('remove', { id: item.id })),
  });
  const merge = () => setNaming({
    title: 'دمج المجموعات المحددة', value: '',
    apply: (name) => act('دمج', async (p) => { await runJob('merge', { ids: selected, name: name || 'مجموعة مدمجة' }, p); setSelected([]); }),
  });
  const pickSample = (item: DatasetMeta) => setNaming({
    title: 'اختيار عدد محدد من الأسئلة عشوائياً (أدخل العدد)', value: '20',
    apply: (count) => act('اختيار', () => runJob('sample', { id: item.id, count: Math.max(1, Number(count) || 1), name: `${item.name} (${count})` })),
  });

  if(viewing)return <DatasetViewer dataset={{...(items.find(d=>d.id===viewing.id)||viewing),name:displayName(viewing)}} onClose={()=>setViewing(null)}/>;
  return (
    <div className="page-inner datasets-page">
      <div className="page-head">
        <div>
          <h1>مجموعات البيانات</h1>
          <p className="sub">مكتبة مركزية لكل بياناتك وبنوك الأسئلة. ما تضيفه هنا متاح لجميع المشاريع دون نسخ أو إعادة استيراد.</p>
        </div>
        <div className="head-actions">
          <Button icon={Wand2} onClick={() => setWizard({ converter: true })}>محوّل البيانات</Button>
          <Button icon={Pencil} onClick={() => setAnnotate((v) => !v)}>محرر توصيف العناصر</Button>
          <Button variant="primary" icon={PlusCircle} onClick={() => setWizard({})}>إضافة بيانات</Button>
        </div>
      </div>

      <div className="row-actions wz-wrap ds-filters">
        <Segmented value={filter} onChange={setFilter} options={[
          { value: 'all', label: 'الكل' }, { value: 'raw', label: 'نص خام' }, { value: 'instruction', label: 'تعليمات' },
          { value: 'conversation', label: 'محادثات' }, { value: 'preference', label: 'تفضيلات' }, { value: 'unknown', label: 'غير معروف' },
          { value: 'bank', label: 'بنوك الأسئلة' }, { value: 'test', label: 'بنوك الاختبار' },
        ]} />
        <div className="search-box ds-search">
          <Search size={14} />
          <input placeholder="ابحث بالاسم…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        {filter === 'bank' && <Button size="sm" onClick={() => setWizard({ kind: 'bank' })}>بنك جديد</Button>}
        {selected.length > 1 && <Button size="sm" icon={Merge} onClick={merge}>{`دمج ${selected.length}`}</Button>}
        {selected.length === 2 && <Button size="sm" onClick={() => void act('فحص التسرب', async () => {
          const result = await runJob<{ overlap: number; clean: boolean; leaks: Array<{ text: string }> }>('leakage', { trainId: selected[0], testId: selected[1] });
          setLeak(result);
          toast(result.clean ? 'لا يوجد تسرب بين المجموعتين.' : `وُجد ${result.overlap} سجل متداخل.`, result.clean ? 'success' : 'error');
        })}>فحص تسرب الاختبار</Button>}
      </div>
      {task && <div className="wz-progress"><Progress value={task.percent} /><span className="hint">{`${task.label} · ${Math.round(task.percent)}%`}</span></div>}
      {leak && (
        <Card>
          <p className="hint">{leak.clean ? 'لا توجد سجلات متطابقة بين المجموعتين المحددتين.' : `سجلات متداخلة: ${leak.overlap}`}</p>
          {leak.leaks.slice(0, 8).map((item, i) => <p key={i} className="hint ltr">{item.text}</p>)}
        </Card>
      )}
      {annotate && (
        <Card>
          <AnnotationStudio folder={annotateFolder} onFolder={setAnnotateFolder} onClose={() => setAnnotate(false)} />
        </Card>
      )}

      {loaded && !shown.length ? (
        <Card className="fill-card">
          <EmptyState icon={Database} title="لا توجد بيانات هنا بعد" text="أضف مجموعة بيانات من ملف أو Hugging Face، أو أنشئ بنك أسئلة."
            action={<Button variant="primary" icon={PlusCircle} onClick={() => setWizard({})}>إضافة بيانات</Button>} />
        </Card>
      ) : (
        <Card className="ds-card" pad={false}>
          <div className="ds-scroll">
            {shown.map((item) => (
              <article className="lib-row" key={item.id}>
                <input type="checkbox" aria-label={item.name} checked={selected.includes(item.id)}
                  onChange={() => setSelected(selected.includes(item.id) ? selected.filter((x) => x !== item.id) : [...selected, item.id])} />
                <div className="lib-main">
                  <div className="lib-title">
                    <b title={displayName(item)}><bdi>{displayName(item)}</bdi></b>
                    {damaged(item.name)&&<Button size="sm" icon={Pencil} onClick={()=>setNaming({title:'تصحيح اسم المجموعة',value:displayName(item),apply:name=>act('حفظ',()=>api.datasets('rename',{id:item.id,name}))})}>تصحيح الاسم</Button>}
                    <Tag tone="silver">{item.kind === 'train' ? CATEGORY_LABEL[item.category || 'unknown'] : KIND_LABEL[item.kind]}</Tag>
                    <Tag tone={item.status === 'warnings' ? 'warning' : 'success'}>{item.status === 'cleaned' ? `نُظّفت · استُبعد ${formatNumber(item.invalid)}` : item.status==='warnings'?'تنبيهات':'تم التحقق'}</Tag>
                  </div>
                  <span className="wz-meta">
                    <bdi>{`${formatNumber(item.rows)} ${item.kind === 'train' ? 'سجل' : 'سؤال'}`}</bdi>
                    <bdi>{item.sizeBefore && item.sizeBefore !== item.size ? `${formatBytes(item.sizeBefore)} ← ${formatBytes(item.size)}` : formatBytes(item.size)}</bdi>
                    {!!item.tokens && <bdi>{`≈ ${formatNumber(item.tokens)} توكن`}</bdi>}
                    {item.language && <bdi>{LANGUAGE_LABEL[item.language]}</bdi>}
                    {item.kind === 'train' && <bdi>{trainingKinds(item.category).map((k) => METHOD_LABEL[k]).join(' · ')}</bdi>}
                    <bdi>{SOURCE_LABEL[item.source] || item.source}</bdi>
                    <bdi>{formatDate(item.created)}</bdi>
                  </span>
                </div>
                <div className="lib-actions">
                  {item.kind === 'train' && <Button size="sm" variant="primary" icon={PlusCircle} onClick={() => navigate('/new', { state: { datasetId: item.id } })}>استخدام في مشروع</Button>}
                  {item.kind === 'bank' && <Button size="sm" variant="primary" icon={Bot} onClick={() => setGenerating(item)}>توليد بيانات تدريب</Button>}
                  <details className="lib-tools"><summary>إدارة</summary><div className="row-actions">
                  <Button size="sm" variant="ghost" icon={ClipboardList} aria-label="التفاصيل والتقرير" title="التفاصيل والتقرير" onClick={() => setDetail(item.id)} />
                  <Button size="sm" variant="ghost" icon={Eye} aria-label="عرض وتعديل" title="عرض وتعديل" onClick={() => setViewing(item)}>معاينة</Button>
                  {item.kind !== 'train' && <Button size="sm" variant="ghost" icon={Shuffle} aria-label="اختيار عدد" title="اختيار عدد" onClick={() => pickSample(item)} />}
                  <Button size="sm" variant="ghost" icon={CopyMinus} aria-label="إزالة التكرارات" title="إزالة التكرارات" onClick={() => void act('إزالة التكرارات', (p) => runJob('dedupe', { id: item.id }, p))} />
                  <Button size="sm" variant="ghost" icon={Download} aria-label="تصدير JSONL" title="تصدير JSONL" onClick={() => void exportOne(item)} />
                  <Button size="sm" variant="ghost" icon={Pencil} aria-label="إعادة تسمية" title="إعادة تسمية"
                    onClick={() => setNaming({ title: 'إعادة تسمية', value: item.name, apply: (name) => act('حفظ', () => api.datasets('rename', { id: item.id, name })) })} />
                  <Button size="sm" variant="ghost" icon={Trash2} className="btn-danger-ghost" aria-label="حذف" title="حذف" onClick={() => remove(item)} /></div></details>
                </div>
              </article>
            ))}
          </div>
        </Card>
      )}

      {detail && items.some((d) => d.id === detail) && <DatasetDetails dataset={items.find((d) => d.id === detail)!} onClose={() => setDetail(null)} />}
      {wizard && <DataWizard {...wizard} onClose={() => setWizard(null)} />}

      {generating && <GenerateFromBank bank={generating} onClose={() => setGenerating(null)} />}
      {naming && (
        <Modal open width={460} title={naming.title} onClose={() => setNaming(null)} footer={
          <Button variant="primary" disabled={!naming.value.trim()||damaged(naming.value)} onClick={() => { const current = naming; setNaming(null); void current.apply(current.value.trim()); }}>تأكيد</Button>
        }>
          <Field><Input autoFocus value={naming.value} onChange={(e) => setNaming({ ...naming, value: e.target.value })} /></Field>
        </Modal>
      )}
    </div>
  );
}
