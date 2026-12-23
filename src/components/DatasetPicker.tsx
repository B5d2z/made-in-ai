import { useEffect, useState } from 'react';
import { Check, FileUp } from 'lucide-react';
import { SOURCE_LABEL, formatBytes, useLibrary } from '../services/datasets';
import { cx, formatDate, formatNumber } from '../shared/utils';
import { DataWizard } from './DataWizard';
import { Button, Tag } from './ui';

export function DatasetPicker({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const { items, loaded, ok, refresh } = useLibrary();
  const [adding, setAdding] = useState(false);
  useEffect(() => { void refresh(); }, [refresh]);
  const train = items.filter((item) => item.kind === 'train');
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  const stale = ok && value.some((id) => !items.some((item) => item.id === id));
  useEffect(() => {
    if (stale) onChange(value.filter((id) => items.some((item) => item.id === id)));
  }, [stale, value, items, onChange]);
  return (
    <div className="wz-picker">
      <div className="wz-picker-head">
        <div>
          <b>مكتبة مجموعات البيانات</b>
          <span className="hint">{`المحدد: ${value.length}`}</span>
        </div>
        <Button size="sm" icon={FileUp} onClick={() => setAdding(true)}>استيراد ملف جديد</Button>
      </div>
      <div className="wz-rows">
        {train.map((item) => (
          <button type="button" key={item.id} className={cx('wz-row', value.includes(item.id) && 'on')} aria-pressed={value.includes(item.id)} onClick={() => toggle(item.id)}>
            <span className="wz-check">{value.includes(item.id) && <Check size={13} />}</span>
            <span className="wz-row-main">
              <b title={item.name}><bdi>{item.name}</bdi></b>
              <span className="wz-meta">
                <bdi>{`${formatNumber(item.rows)} سجل`}</bdi>
                <bdi>{formatBytes(item.size)}</bdi>
                <bdi>{SOURCE_LABEL[item.source] || item.source}</bdi>
                <bdi>{formatDate(item.created)}</bdi>
              </span>
            </span>
            <Tag tone={item.status === 'verified' ? 'success' : 'warning'}>{item.status === 'verified' ? 'تم التحقق' : 'تحقق مع تجاوزات'}</Tag>
          </button>
        ))}
        {loaded && !train.length && <p className="hint">لا توجد بيانات تدريب في المكتبة بعد.</p>}
      </div>
      {adding && <DataWizard kind="train" onClose={() => setAdding(false)} onDone={(d) => onChange([...value, d.id])} />}
    </div>
  );
}
