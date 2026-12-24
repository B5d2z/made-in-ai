import { useState } from 'react';
import { ClipboardList } from 'lucide-react';
import { api } from '../services/bridge';
import { CATEGORY_LABEL, LANGUAGE_LABEL, METHOD_LABEL, SOURCE_LABEL, formatBytes, newJob, problem, trainingKinds, useLibrary } from '../services/datasets';
import type { DatasetMeta } from '../shared/types';
import { formatDate, formatNumber } from '../shared/utils';
import { toast } from '../store/useUiStore';
import { CleanReportView } from './CleanReport';
import { Field, KeyValue, Modal, Select } from './ui';

export function DatasetDetails({ dataset, onClose }: { dataset: DatasetMeta; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const change = async (category: string) => {
    setBusy(true);
    try {
      await api.datasets('run', { command: 'category', args: { id: dataset.id, category }, job: newJob() });
      await useLibrary.getState().refresh();
    } catch (error) { toast(problem(error), 'error'); }
    finally { setBusy(false); }
  };
  return (
    <Modal open title={dataset.name} icon={ClipboardList} width={620} onClose={onClose}>
      <div>
        <KeyValue label="المصدر">{SOURCE_LABEL[dataset.source] || dataset.source}</KeyValue>
        <KeyValue label="عدد العينات">{formatNumber(dataset.rows)}</KeyValue>
        <KeyValue label="عدد التوكنات (تقديري)">{formatNumber(dataset.tokens || 0)}</KeyValue>
        <KeyValue label="الحجم">{formatBytes(dataset.size)}</KeyValue>
        <KeyValue label="اللغة">{LANGUAGE_LABEL[dataset.language || 'other']}</KeyValue>
        <KeyValue label="تاريخ الإضافة">{formatDate(dataset.created)}</KeyValue>
        {dataset.kind === 'train' && <KeyValue label="طرق التدريب المتوافقة">{trainingKinds(dataset.category).map((k) => METHOD_LABEL[k]).join(' · ') || '—'}</KeyValue>}
      </div>
      {dataset.kind === 'train' && (
        <Field label="التصنيف" hint="تظهر فقط التصنيفات التي تسمح بها بنية السجلات.">
          <Select value={dataset.category || 'unknown'} disabled={busy} onChange={(e) => void change(e.target.value)}>
            {[...new Set([dataset.category || 'unknown', ...(dataset.allowed || [])])].map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
          </Select>
        </Field>
      )}
      {dataset.report ? <CleanReportView report={dataset.report} /> : <p className="hint">لا يوجد تقرير تنظيف لهذه المجموعة.</p>}
    </Modal>
  );
}
