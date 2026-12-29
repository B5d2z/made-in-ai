import { nextRevision } from '../services/modelTesting';
import { useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { Project } from '../shared/types';
import { formatBytes } from '../services/datasets';
import { api } from '../services/bridge';
import { errorMessage, formatDate } from '../shared/utils';
import { useAppStore } from '../store/useAppStore';
import { askConfirm, toast } from '../store/useUiStore';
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
              <small className="ltr">{item.name==='undo'?'التراجع عن آخر استعادة':item.name}</small>
              <div><code className="ltr">{formatBytes(item.bytes)} · {formatDate(item.mtime, true)}</code></div>
              <Button size="sm" icon={RotateCcw} disabled={project.status==='training'||project.status==='queued'} onClick={()=>askConfirm({
                title:item.name==='undo'?'التراجع عن الاستعادة؟':'استعادة نقطة الحفظ؟',
                body:'ستُستبدل الأوزان وحالة التدريب معًا ويُحفظ الوضع الحالي للتراجع. قد تفتقد النسخ القديمة حالة التوليد العشوائي.',
                confirmLabel:'تأكيد',onConfirm:async () => {
                try {
                  const result=await api.studio<{step:number;total?:number;legacy:boolean}>('restore', {dir:project.out,file:item.path,undo:item.name==='undo'});
                  useAppStore.getState().patchProject(project.id,{...nextRevision(project),step:result.step,total:result.total??project.total,loss:[],metrics:undefined,ev:null});
                  await refresh();
                  toast(result.legacy?'استُعيدت الحالة المتوفرة من نقطة قديمة.':'تمت استعادة نقطة الحفظ.', 'success');
                } catch (err) {
                  toast(errorMessage(err), 'error');
                }
              }})}>استعادة</Button>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
