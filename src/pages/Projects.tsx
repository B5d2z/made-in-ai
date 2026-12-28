import { api } from '../services/bridge';
import { defaultRag,defaultTeach } from '../services/config';
import { suggestModelId } from '../services/modelIds';
import { uid,errorMessage } from '../shared/utils';
import type { ProjectCfg } from '../shared/types';
import { toast } from '../store/useUiStore';
import { getLocale } from '../i18n';
import { Field,Input,Modal } from '../components/ui';
import { FolderOpen } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CirclePlay, FlaskConical, FolderKanban, MessagesSquare, PlusCircle, Rocket, Search, Trash2, X,
} from 'lucide-react';
import { Button, Card, EmptyState, LossChart, MethodBadge, Progress, StatusBadge } from '../components/ui';
import { METHOD_LABEL, isLearnable, projectCategoryOf } from '../shared/catalog';
import { ParamSummary } from '../components/ParamSummary';
import type { ProjectStatus } from '../shared/types';
import { cx, relativeTime } from '../shared/utils';
import { progressPercent } from '../services/training';
import { useAppStore } from '../store/useAppStore';
import { askConfirm } from '../store/useUiStore';

type Filter = 'all' | 'training' | 'ready' | 'draft' | 'other';

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: 'all', label: 'الكل' },
  { id: 'training', label: 'قيد التدريب' },
  { id: 'ready', label: 'جاهز' },
  { id: 'draft', label: 'مسودة' },
  { id: 'other', label: 'متوقف / فشل' },
];

const matchesFilter = (status: ProjectStatus, filter: Filter) => {
  if (filter === 'all') return true;
  if (filter === 'training') return status === 'training' || status === 'queued';
  if (filter === 'ready') return status === 'ready';
  if (filter === 'draft') return status === 'draft';
  return status === 'failed' || status === 'stopped';
};

function statusText(project: { status: ProjectStatus; step: number; total: number; phase: string }) {
  if (project.status === 'training') return `${project.phase || 'جارٍ التدريب'} · ${project.step}/${project.total || '؟'}`;
  if (project.status === 'ready') return 'اكتمل التدريب والنموذج جاهز';
  if (project.status === 'draft') return 'مسودة بانتظار البيانات';
  if (project.status === 'failed') return 'فشل آخر تدريب — راجع السجل';
  if (project.status === 'stopped') return 'توقف التدريب قبل الاكتمال';
  return 'في الانتظار';
}

export function Projects() {
  const navigate = useNavigate();
  const [source,selectSource]=useState('');
  const [title,renameImport]=useState('');
  const [importing,setImporting]=useState(false);
  const english=getLocale()==='en';
  async function importTraining(){
    if(importing||!title.trim())return;
    setImporting(true);
    try{
      const id=uid('p'),name=title.trim(),now=Date.now();
      const result=await api.studio<{cfg:Partial<ProjectCfg>;out?:string;dir?:string}>('importTrainingProject',{id,name,source});
      const cfg:ProjectCfg={method:'scratch',data:[],pairs:[],datasetIds:[],epochs:1,batch:1,...result.cfg};
      const store=useAppStore.getState();
      store.addProject({id,name,modelId:suggestModelId(name,store.projects),method:cfg.method,cfg,cfg0:structuredClone(cfg),
        status:result.out?'ready':'draft',hasModel:!!result.out,out:result.out||null,dir:result.dir,
        projectType:'text_llm',step:0,total:0,phase:'',loss:[],log:[],ev:null,rag:defaultRag(),teach:defaultTeach(),created:now,updated:now});
      navigate('/projects/'+id);
    }catch(error){toast(errorMessage(error),'error')}finally{setImporting(false)}
  }
  const projects = useAppStore((state) => state.projects);
  const deleteProject = useAppStore((state) => state.deleteProject);
  const setChatTrainingProject = useAppStore((state) => state.setChatTrainingProject);
  const exportProject = useAppStore((state) => state.exportProject);
  const [filter, setFilter] = useState<Filter>('all');
  const [catFilter, setCatFilter] = useState<'all' | 'text' | 'image' | 'audio'>('all');
  const [query, setQuery] = useState('');

  const sorted = useMemo(() => [...projects].sort((a, b) => b.updated - a.updated), [projects]);
  const counts = useMemo(() => ({
    all: sorted.length,
    training: sorted.filter((p) => matchesFilter(p.status, 'training')).length,
    ready: sorted.filter((p) => matchesFilter(p.status, 'ready')).length,
    draft: sorted.filter((p) => matchesFilter(p.status, 'draft')).length,
    other: sorted.filter((p) => matchesFilter(p.status, 'other')).length,
  }), [sorted]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sorted.filter((project) => {
      if (!matchesFilter(project.status, filter)) return false;
      if (catFilter !== 'all' && projectCategoryOf(project) !== catFilter) return false;
      if (!q) return true;
      return project.name.toLowerCase().includes(q)
        || project.modelId.toLowerCase().includes(q)
        || (project.description || '').toLowerCase().includes(q)
        || (METHOD_LABEL[project.method] || '').toLowerCase().includes(q)
        || String(project.cfg.base || '').toLowerCase().includes(q);
    });
  }, [sorted, filter, catFilter, query]);

  const openChatTraining = (id: string) => {
    setChatTrainingProject(id);
    navigate('/chat-training');
  };

  const confirmDelete = (id: string, name: string) => {
    askConfirm({
      title: `حذف مشروع «${name}»؟`,
      body: 'سيُحذف المشروع وملفات النموذج المدرَّب المرتبطة به من مساحة العمل، بما في ذلك الأمثلة المحفوظة من المحادثة. لا يمكن التراجع.',
      confirmLabel: 'حذف المشروع',
      danger: true,
      onConfirm: () => deleteProject(id),
    });
  };

  return (
    <div className="page-inner">
      <div className="page-head">
        <div>
          <h1>المشاريع</h1>
          <p className="sub">كل مشاريعك في مكان واحد: تابع التدريب، أكمل بياناتك، اختبر النماذج الجاهزة وصدّرها.</p>
        </div>
        <div className="head-actions">
          <Button icon={FolderOpen} onClick={async()=>{
            const folder=await api.pickDir();
            if(folder){selectSource(folder);renameImport(folder.split(/[\\/]/).pop()||'Model')}
          }}>{english?'Import trained model':'استيراد نموذج مدرّب'}</Button>
          {source&&<Modal open title={english?'Continue training':'متابعة تدريب نموذج'} onClose={()=>{if(!importing)selectSource('')}} footer={<Button variant="primary" loading={importing} disabled={!title.trim()||/[?؟]{3,}|\uFFFD/.test(title)} onClick={()=>void importTraining()}>{english?'Add project':'إضافة المشروع'}</Button>}>
            <Field label={english?'Project name':'اسم المشروع'}><Input value={title} onChange={e=>renameImport(e.target.value)}/></Field>
            <p dir="ltr" className="hint">{source}</p>
            <p>{english?'Copies a MADE IN AI model.pt or links a complete local Safetensors model for LoRA. Select training data after import.':'ينسخ ملف model.pt الخاص بالتطبيق أو يربط نموذج Safetensors كاملًا لتدريبه عبر LoRA. اختر بيانات التدريب بعد الاستيراد.'}</p>
          </Modal>}
          <Button variant="primary" icon={PlusCircle} onClick={() => navigate('/new')}>مشروع جديد</Button>
        </div>
      </div>

      <div className="toolbar">
        <div className="filters">
          {([['all', 'كل الأنواع'], ['text', 'نصي'], ['image', 'صور'], ['audio', 'صوت']] as const).map(([key, label]) => (
            <button
              type="button"
              key={key}
              className={cx('chip', catFilter === key && 'on')}
              onClick={() => setCatFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="filters">
          {FILTERS.map((item) => (
            <button
              type="button"
              key={item.id}
              className={cx('chip', filter === item.id && 'on')}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
              <em>{counts[item.id]}</em>
            </button>
          ))}
        </div>
        <div className="search-box toolbar-search">
          <Search size={14} />
          <input placeholder="ابحث بالاسم أو المعرّف أو الطريقة أو النموذج الأساسي…" value={query} onChange={(event) => setQuery(event.target.value)} />
          {query && <button type="button" onClick={() => setQuery('')} aria-label="مسح البحث"><X size={13} /></button>}
        </div>
      </div>

      {sorted.length === 0 ? (
        <Card className="fill-card">
          <EmptyState
            icon={FolderKanban}
            title="لا توجد مشاريع بعد"
            text="أنشئ مشروعك الأول: اختر طريقة البناء (Fine-tuning، من الصفر، التقطير، أو RAG)، أضف بياناتك، ثم ابدأ التدريب."
            action={<Button variant="primary" icon={PlusCircle} onClick={() => navigate('/new')}>إنشاء مشروع جديد</Button>}
          />
        </Card>
      ) : filtered.length === 0 ? (
        <Card className="fill-card">
          <EmptyState
            icon={Search}
            title="لا توجد مشاريع مطابقة"
            text="جرّب تغيير الفلتر أو كلمة البحث."
            action={<Button onClick={() => { setFilter('all'); setQuery(''); }}>مسح الفلاتر</Button>}
          />
        </Card>
      ) : (
        <div className="projects-grid">
          {filtered.map((project) => {
            const pct = progressPercent(project);
            const training = project.status === 'training';
            const ready = project.status === 'ready';
            const learnable = isLearnable(project.method);
            const pairsCount = project.teach?.pairs.length || 0;
            const freshCount = project.teach?.pairs.filter((pair) => !pair.trained).length || 0;
            return (
              <article key={project.id} className={cx('project-card', training && 'is-training')}>
                <button type="button" className="project-card-main" onClick={() => navigate(`/projects/${project.id}`)}>
                  <div className="project-card-top">
                    <MethodBadge method={project.method} />
                    <StatusBadge status={project.status} />
                    <time>{relativeTime(project.updated)}</time>
                  </div>
                  <h3>{project.avatar && <img className="model-avatar" src={project.avatar} alt="" />}{project.name}</h3>
                  <div className="project-base ltr" title={project.modelId}>{project.modelId}</div>
                  <p className="project-desc">{project.description || statusText(project)}</p>
                  {typeof project.cfg.base === 'string' && project.cfg.base ? (
                    <div className="project-base ltr" title={project.cfg.base}>{project.cfg.base}</div>
                  ) : null}

                  {training ? (
                    <div className="project-progress">
                      <div className="project-progress-row">
                        <span>{statusText(project)}</span>
                        <b dir="ltr">{pct}%</b>
                      </div>
                      <Progress value={pct} />
                      {project.loss.length > 1 && <LossChart values={project.loss.slice(-60)} height={54} />}
                    </div>
                  ) : (
                    <div className="project-metrics">
                      {project.ev ? (
                        <>
                          <div><small>Loss</small><b dir="ltr">{project.ev.loss.toFixed(3)}</b></div>
                          <div><small>Perplexity</small><b dir="ltr">{project.ev.ppl.toFixed(2)}</b></div>
                        </>
                      ) : (
                        <div><small>الحالة</small><b className="metric-text">{statusText(project)}</b></div>
                      )}
                      <div><small>أمثلة المحادثة</small><b><span dir="ltr">{pairsCount}</span>{freshCount > 0 && <em className="fresh-dot"> · {freshCount} جديد</em>}</b></div>
                      <ParamSummary project={project} compact />
                    </div>
                  )}
                </button>

                <div className="project-card-actions">
                  <Button size="sm" icon={CirclePlay} onClick={() => navigate(`/projects/${project.id}`)}>فتح</Button>
                  {learnable && (
                    <Button size="sm" variant="ghost" icon={MessagesSquare} onClick={() => openChatTraining(project.id)}>
                      التدريب بالمحادثة{freshCount > 0 ? ` (${freshCount})` : ''}
                    </Button>
                  )}
                  {ready && project.hasModel && (
                    <>
                      <Button size="sm" variant="ghost" icon={FlaskConical} onClick={() => navigate((['image', 'audio', 'detect'].includes(project.method) ? '/projects/' : '/test?model=') + project.id)}>اختبار</Button>
                      <Button size="sm" variant="ghost" icon={Rocket} onClick={() => void exportProject(project.id)} title="تصدير النموذج">تصدير</Button>
                    </>
                  )}
                  <span className="spacer" />
                  <Button size="sm" variant="ghost" icon={Trash2} className="btn-danger-ghost" onClick={() => confirmDelete(project.id, project.name)} aria-label={`حذف ${project.name}`} />
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
