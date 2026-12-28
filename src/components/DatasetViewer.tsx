import { useEffect, useState } from 'react';
import { Pencil, Search, Shuffle, Trash2 } from 'lucide-react';
import { runJob, useLibrary, problem } from '../services/datasets';
import type { DatasetMeta, DatasetRow } from '../shared/types';
import { toast } from '../store/useUiStore';
import { Button, Field, Modal, Spinner, Textarea } from './ui';

const FIELD_LABEL: Record<string, string> = { prompt: 'السؤال', response: 'الإجابة', question: 'السؤال', answer: 'الإجابة', category: 'التصنيف', text: 'النص', chosen: 'الإجابة المفضلة', rejected: 'الإجابة المرفوضة' };

const asText = (value: unknown): string => Array.isArray(value)
  ? value.map((turn: { role: string; content: string }) => `${turn.role}: ${turn.content}`).join(' | ')
  : String(value);

type Page = { items: DatasetRow[]; next: number | null; total: number };

export function DatasetViewer({ dataset, onClose }: { dataset: DatasetMeta; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [cursors, setCursors] = useState([0]);
  const [page, setPage] = useState<Page | null>(null);
  const [edit, setEdit] = useState<{ row: number | null; record: Record<string, string> } | null>(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const cursor = cursors[cursors.length - 1];

  useEffect(() => {
    let live = true;
    setPage(null);
    void runJob<Page>('page', { id: dataset.id, cursor, query: search, limit: 25 })
      .then((result) => { if (live) setPage(result); })
      .catch((error) => toast(problem(error), 'error'));
    return () => { live = false; };
  }, [dataset.id, cursor, search, version]);

  const restore = (record: Record<string, unknown>) => {
    if (typeof record.messages !== 'string') return record;
    try { return { ...record, messages: JSON.parse(record.messages) }; }
    catch { toast('صيغة المحادثة غير صالحة.', 'error'); return null; }
  };
  const save = () => {
    const record = restore(edit!.record);
    if (record) void change(edit!.row === null ? { add: [record] } : { set: { [edit!.row!]: record } });
  };
  const change = async (args: Record<string, unknown>) => {
    setBusy(true);
    try {
      await runJob('edit', { id: dataset.id, ...args });
      await useLibrary.getState().refresh();
      setEdit(null);
      setVersion((v) => v + 1);
    } catch (error) { toast(problem(error), 'error'); }
    finally { setBusy(false); }
  };
  const random = async () => {
    try {
      const { items } = await runJob<{ items: DatasetRow[] }>('sample', { id: dataset.id, count: 1 });
      if (items[0]) setEdit(items[0]);
    } catch (error) { toast(problem(error), 'error'); }
  };
  const blank: Record<string, string> = dataset.kind === 'train' ? { prompt: '', response: '' } : { question: '', answer: '', category: '' };

  if (edit) {
    return (
      <Modal open title={edit.row === null ? 'سجل جديد' : `سجل رقم ${edit.row + 1}`} icon={Pencil} onClose={() => setEdit(null)} footer={<>
        {edit.row !== null && <Button variant="danger" icon={Trash2} loading={busy} onClick={() => void change({ set: { [edit.row!]: null } })}>حذف</Button>}
        <Button onClick={() => setEdit(null)}>رجوع</Button>
        <Button variant="primary" loading={busy} onClick={save}>حفظ</Button>
      </>}>
        {Object.keys(edit.record).map((key) => (
          <Field key={key} label={FIELD_LABEL[key] || key}>
            <Textarea rows={3} dir="auto" value={typeof edit.record[key] === 'string' ? edit.record[key] : JSON.stringify(edit.record[key], null, 1)} onChange={(e) => setEdit({ ...edit, record: { ...edit.record, [key]: e.target.value } })} />
          </Field>
        ))}
      </Modal>
    );
  }
  return (
    <div className="page-inner dataset-preview">
      <div className="page-head"><div><h1 dir="auto">{dataset.name}</h1><p className="hint">{dataset.rows.toLocaleString()} · {dataset.kind} · {dataset.source}</p></div>
        <Button onClick={onClose}>العودة للمكتبة</Button></div>
      <div className="row-actions">
        <Button disabled={cursors.length<2} onClick={()=>setCursors(cursors.slice(0,-1))}>السابق</Button>
        <b>{cursors.length}</b>
        <Button disabled={page?.next==null} onClick={()=>setCursors([...cursors,page!.next!])}>التالي</Button>
      </div>
      <div className="row-actions wz-wrap">
        <form className="search-box ds-search" onSubmit={(e) => { e.preventDefault(); setSearch(query); setCursors([0]); }}>
          <Search size={14} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ابحث ثم اضغط Enter" />
        </form>
        <Button size="sm" onClick={() => setEdit({ row: null, record: blank })}>إضافة سجل</Button>
        <Button size="sm" icon={Shuffle} disabled={!dataset.rows} onClick={() => void random()}>سجل عشوائي</Button>
      </div>
      <span className="hint">{`${dataset.rows} سجل`}</span>
      {!page ? <Spinner /> : (
        <div className="wz-rows">
          {page.items.map((item) => (
            <button type="button" key={item.row} className="wz-row" onClick={() => {
              if (item.truncated) toast('هذا السجل طويل ولا يمكن تعديله من المعاينة المختصرة.', 'info');
              else setEdit({ row: item.row, record: item.record });
            }}>
              <small>{item.row + 1}</small>
              <span className="preview-fields">{Object.entries(item.record).map(([k,v])=><span key={k}><b>{FIELD_LABEL[k]||k}</b><span dir="auto">{asText(v).slice(0,1000)}</span></span>)}</span>
            </button>
          ))}
          {!page.items.length && <p className="hint">{page.next == null ? 'لا توجد نتائج.' : 'لا نتائج في هذا الجزء. اضغط التالي لمتابعة البحث.'}</p>}
        </div>
      )}
    </div>
  );
}
