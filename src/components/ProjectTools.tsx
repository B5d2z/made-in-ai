import { getLocale } from '../i18n';
import { useState } from 'react';
import { api } from '../services/bridge';
import type { Project } from '../shared/types';
import { errorMessage } from '../shared/utils';
import { toast } from '../store/useUiStore';
import { useAppStore } from '../store/useAppStore';
import { Button, Card, Field, Input, Textarea } from './ui';

export function PauseTraining({ project }: { project: Project }) {
  const change = useAppStore(s => s.patchProject);
  const pause = async () => {
    try {
      const paused = await api.studio<boolean>('pause', { id: project.id, paused: !project.paused });
      change(project.id, { paused });
    } catch (e) { toast(errorMessage(e), 'error'); }
  };
  return <Button onClick={() => void pause()}>{project.paused ? 'استكمال التدريب' : 'إيقاف مؤقت'}</Button>;
}

export function ProjectTools({ project }: { project: Project }) {
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const media = ['image','audio'].includes(project.method);
  const base = project.cfg.base || project.cfg.student;
  const run = async (action: 'test' | 'compare' | 'export') => {
    if (busy || !project.out) return;
    setBusy(true);
    setResult([]);
    try {
      if (action === 'test') {
        const [input] = await api.pickFiles(project.method === 'image' ? ['jpg','jpeg','png','bmp','webp'] : ['wav','flac','ogg']);
        if (input) {
          const scores = await api.studio<[string, number][]>('predict', { dir: project.out, input });
          setResult(scores.slice(0,5).map(([label,score]) => label + ' · ' + (score * 100).toFixed(1) + '%'));
        }
      } else if (action === 'compare' && base) {
        const request = { text: query.trim(), system: project.cfg.system, max: 192, temperature: 0 };
        const first = await api.chatGen({ ...request, dir: base, baseline: true });
        const second = await api.chatGen({ ...request, dir: project.out });
        setResult([first, second]);
      } else if (action === 'export') {
        setResult([await api.studio<string>('importModel', { source: project.out })]);
      }
    } catch (e) { toast(errorMessage(e), 'error'); }
    finally { setBusy(false); }
  };
  if (!media && !base) return null;
  return <Card className="studio-stack">
    {media ? <Button loading={busy} onClick={() => void run('test')}>{project.method === 'image' ? 'اختبار صورة' : 'اختبار ملف صوتي'}</Button> : <>
      <Field label="مقارنة قبل التدريب وبعده">
        <Textarea rows={2} value={query} onChange={e => setQuery(e.target.value)} placeholder="اكتب سؤال المقارنة" />
      </Field>
      <div className="profile-actions">
        <Button loading={busy} disabled={!query.trim()} onClick={() => void run('compare')}>مقارنة الإجابات</Button>
        {['full','distill'].includes(project.method) && <Button disabled={busy} onClick={() => void run('export')}>تصدير إلى Ollama</Button>}
      </div>
    </>}
    <div className="two-col">{result.map((text,i) => <div className="studio-answer" key={i}>
      {!media && result.length === 2 && <strong>{i ? 'بعد التدريب' : 'قبل التدريب'}</strong>}<p dir="auto">{text}</p>
    </div>)}</div>
  </Card>;
}

export function ModelDate({ project }: { project: Project }) {
  const change = useAppStore(s => s.patchProject);
  return <Field label="تاريخ ميلاد النموذج">
    <Input type="date" value={project.birthday || new Date(project.created).toISOString().slice(0,10)}
      onChange={e => change(project.id, { birthday: e.target.value })} />
  </Field>;
}

export function CancelTraining({project}:{project:Project}) {
  const patch = useAppStore(s=>s.patchProject);
  const en = getLocale()==='en';
  const cancel = async () => {
    if (!window.confirm(en ? 'Cancel training? Unsaved steps will be lost. The last saved checkpoint stays available.' : 'إلغاء التدريب؟ ستفقد الخطوات غير المحفوظة وتبقى آخر نقطة محفوظة.')) return;
    patch(project.id,{stop:true});
    try { await api.studio('cancelTraining',{id:project.id}); }
    catch(e){ patch(project.id,{stop:false}); toast(errorMessage(e),'error'); }
  };
  return <Button size="sm" variant="danger" disabled={!!project.stop} onClick={()=>void cancel()}>
    {project.stop ? (en?'Stopping…':'جارٍ الإيقاف…') : (en?'Cancel training':'إلغاء التدريب')}
  </Button>;
}
