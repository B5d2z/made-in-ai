import { useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { Project } from '../shared/types';
import { formatBytes } from '../services/datasets';
import { api } from '../services/bridge';
import { errorMessage, formatDate } from '../shared/utils';
import { toast } from '../store/useUiStore';
import { Button, Card, CardHead } from './ui';

type CheckpointItem = { name: string; path: string; bytes: number; mtime: number };

export function CheckpointPanel({ project }: { project: Project }) {
  const [items, setItems] = useState<CheckpointItem[]>([]);

  const refresh = async () => {
    if (!project.out) { setItems([]); return; }
    try {
      setItems(await api.studio<CheckpointItem[]>('versions', { dir: project.out }));
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  useEffect(() => { void refresh(); }, [project.out, project.updated]);

  return (
    <Card>
      <CardHead title="نقاط الحفظ" icon={RotateCcw} hint={`${items.length}`} />
      {items.length === 0 ? <p className="hint">لا توجد نقاط حفظ مرقّمة بعد.</p> : (
        <div className="kv-list">
          {items.map((item) => (
            <div className="path-row" key={item.path}>
              <small className="ltr">{item.name}</small>
              <div><code className="ltr">{formatBytes(item.bytes)} · {formatDate(item.mtime, true)}</code></div>
              <Button size="sm" icon={RotateCcw} onClick={async () => {
                try {
                  await api.studio('restore', { dir: project.out, file: item.path });
                  toast('تمت استعادة نقطة الحفظ.', 'success');
                } catch (err) {
                  toast(errorMessage(err), 'error');
                }
              }}>استعادة</Button>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
