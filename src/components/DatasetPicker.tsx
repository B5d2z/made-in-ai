import { useEffect, useState } from 'react';
import { Check, FileUp, History } from 'lucide-react';
import { SOURCE_LABEL, formatBytes, useLibrary } from '../services/datasets';
import { cx, formatDate, formatNumber } from '../shared/utils';
import { DataWizard } from './DataWizard';
import { Button, Tag } from './ui';

export function DatasetPicker({ value, onChange, previous }: { value: string[]; onChange: (ids: string[]) => void; previous?: string[] }) {
  const { items, loaded, refresh } = useLibrary();
  const [adding, setAdding] = useState(false);
  useEffect(() => { void refresh(); }, [refresh]);
  const train = items.filter((item) => item.kind === 'train');
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  const missing = value.filter((id) => loaded && !items.some((item) => item.id === id));
  return (
    <div className="wz-body">
      <div className="row-actions wz-wrap">
        <b>اختيار من مكتبة مجموعات البيانات</b>
        <Button size="sm" icon={FileUp} onClick={() => setAdding(true)}>استيراد ملف جديد</Button>
        {!!previous?.length && <Button size="sm" icon={History} onClick={() => onChange([...new Set([...value, ...previous])])}>استخدام بيانات المشروع السابقة</Button>}
      </div>
      <div className="wz-rows">
        {train.map((item) => (
          <button type="button" key={item.id} className={cx('wz-row', value.includes(item.id) && 'on')} aria-pressed={value.includes(item.id)} onClick={() => toggle(item.id)}>
            <small>{value.includes(item.id) ? <Check size={14} /> : null}</small>
            <span>
              <b dir="auto">{item.name}</b>
              <span className="hint">{`${formatNumber(item.rows)} سجل · ${formatBytes(item.size)} · ${formatDate(item.created)}`}</span>
            </span>
            <Tag>{SOURCE_LABEL[item.source] || item.source}</Tag>
            <Tag tone={item.status === 'verified' ? 'success' : 'warning'}>{item.status === 'verified' ? 'تم التحقق' : 'تحقق مع تجاوزات'}</Tag>
          </button>
        ))}
        {loaded && !train.length && <p className="hint">لا توجد بيانات تدريب في المكتبة بعد.</p>}
      </div>
      {missing.length > 0 && <Button size="sm" onClick={() => onChange(value.filter((id) => !missing.includes(id)))}>{`إزالة ${missing.length} مرجع محذوف`}</Button>}
      {adding && <DataWizard kind="train" onClose={() => setAdding(false)} onDone={(d) => onChange([...value, d.id])} />}
    </div>
  );
}
