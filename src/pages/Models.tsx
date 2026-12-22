import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BookOpen, Boxes, CircleCheck, FlaskConical, FolderKanban, FolderOpen, MessagesSquare, PlusCircle, Rocket,
} from 'lucide-react';
import { Button, Card, CardHead, EmptyState, LossChart, MethodBadge, StatusBadge, Tag } from '../components/ui';
import { METHOD_LABEL } from '../shared/catalog';
import type { Project } from '../shared/types';
import { formatDate, relativeTime } from '../shared/utils';
import { api } from '../services/bridge';
import { useAppStore } from '../store/useAppStore';

function ModelCard({ project, onTest, onExport, onOpen }: {
  project: Project;
  onTest: () => void;
  onExport: () => void;
  onOpen: () => void;
}) {
  const base = typeof project.cfg.base === 'string' ? project.cfg.base : '';
  const pairs = project.teach?.pairs.length || 0;
  const trainedPairs = project.teach?.pairs.filter((pair) => pair.trained).length || 0;
  const loss = project.ev?.loss ?? (project.loss.length ? project.loss[project.loss.length - 1] : null);
  const ppl = project.ev?.ppl ?? null;
  return (
    <article className="model-card">
      <div className="model-card-top">
        <div className="model-card-tags">
          <MethodBadge method={project.method} />
          <Tag tone="success"><CircleCheck size={12} /> جاهز</Tag>
          {project.hasModel ? <Tag tone="silver">نموذج مدرَّب</Tag> : <Tag>RAG فقط</Tag>}
        </div>
        <time title={formatDate(project.updated, true)}>{relativeTime(project.updated)}</time>
      </div>

      <div className="model-card-title">
        <span className="model-card-ico"><Boxes size={19} /></span>
        <div>
          <h3>{project.avatar && <img className="model-avatar" src={project.avatar} alt="" />}{project.name}</h3>
          <span className="ltr model-card-base" title={project.modelId}>{project.modelId}</span>
          <span className="ltr model-card-base" title={base}>{base || 'بدون نموذج أساسي'}</span>
        </div>
      </div>

      <div className="model-card-metrics">
        <div><small>Loss</small><b dir="ltr">{loss != null ? loss.toFixed(4) : '—'}</b></div>
        <div><small>Perplexity</small><b dir="ltr">{ppl != null ? ppl.toFixed(2) : '—'}</b></div>
        <div><small>خطوات</small><b dir="ltr">{project.total || project.step || '—'}</b></div>
        <div><small>أمثلة</small><b dir="ltr">{pairs ? `${trainedPairs}/${pairs}` : '—'}</b></div>
      </div>

      {project.loss.length > 1 ? (
        <LossChart values={project.loss.slice(-80)} height={64} />
      ) : (
        <div className="model-card-note">
          {project.rag.docs.length ? <><BookOpen size={13} /> يعمل مع {project.rag.docs.length} ملف معرفة (RAG)</> : 'اكتمل البناء دون منحنى خسارة مسجَّل.'}
        </div>
      )}

      <div className="model-card-foot">
        <Button variant="primary" size="sm" icon={FlaskConical} onClick={onTest}>اختبار النموذج</Button>
        <Button size="sm" icon={Rocket} onClick={onExport}>تصدير</Button>
        <Button size="sm" variant="ghost" icon={FolderOpen} onClick={onOpen}>تفاصيل المشروع</Button>
      </div>
    </article>
  );
}

export function Models() {
  const navigate = useNavigate();
  const projects = useAppStore((state) => state.projects);
  const exportProject = useAppStore((state) => state.exportProject);

  const ready = useMemo(
    () => projects.filter((project) => project.status === 'ready').sort((a, b) => b.updated - a.updated),
    [projects],
  );
  const trainedModels = ready.filter((project) => project.hasModel);
  const ragOnly = ready.filter((project) => !project.hasModel);

  const stats = useMemo(() => {
    const losses = trainedModels.map((project) => project.ev?.loss ?? project.loss[project.loss.length - 1]).filter((value): value is number => typeof value === 'number');
    const ppls = trainedModels.map((project) => project.ev?.ppl).filter((value): value is number => typeof value === 'number');
    const methods = new Set(trainedModels.map((project) => project.method));
    return {
      bestLoss: losses.length ? Math.min(...losses) : null,
      bestPpl: ppls.length ? Math.min(...ppls) : null,
      methods: [...methods].map((method) => METHOD_LABEL[method] || method),
    };
  }, [trainedModels]);

  const copyPath = async (dir: string) => {
    try { await api.libOpen(dir); } catch {}
  };

  return (
    <div className="page-inner models-page">
      <div className="page-head">
        <div>
          <h1>النماذج</h1>
          <p className="sub">كل النماذج التي أكملت تدريبها أو بنيتها جاهزة للاختبار والتصدير. النماذج تُدرَّب محلياً وتُحفظ داخل مساحة العمل.</p>
        </div>
        <div className="head-actions">
          <Button icon={FolderKanban} onClick={() => navigate('/projects')}>كل المشاريع</Button>
          <Button variant="primary" icon={PlusCircle} onClick={() => navigate('/new')}>مشروع جديد</Button>
        </div>
      </div>

      {ready.length === 0 ? (
        <Card className="fill-card">
          <EmptyState
            icon={Boxes}
            title="لا توجد نماذج جاهزة بعد"
            text="أكمل تدريب أول مشروع لك (Fine-tuning أو من الصفر أو التقطير) أو أنشئ مشروع RAG مع ملفات معرفة، وسيظهر النموذج هنا."
            action={(
              <div className="row-actions center">
                <Button variant="primary" icon={PlusCircle} onClick={() => navigate('/new')}>إنشاء مشروع جديد</Button>
                <Button icon={FolderKanban} onClick={() => navigate('/projects')}>متابعة المشاريع</Button>
              </div>
            )}
          />
        </Card>
      ) : (
        <>
          <div className="models-stats">
            <div className="models-stat">
              <span className="models-stat-ico"><Boxes size={17} /></span>
              <div><small>نماذج جاهزة</small><b>{trainedModels.length}</b><em>{ragOnly.length ? `+ ${ragOnly.length} مشروع RAG بلا تدريب` : 'مدرَّبة على جهازك'}</em></div>
            </div>
            <div className="models-stat">
              <span className="models-stat-ico success"><CircleCheck size={17} /></span>
              <div><small>أفضل Loss (تحقق)</small><b dir="ltr">{stats.bestLoss != null ? stats.bestLoss.toFixed(4) : '—'}</b><em>الأقل أفضل</em></div>
            </div>
            <div className="models-stat">
              <span className="models-stat-ico info"><MessagesSquare size={17} /></span>
              <div><small>أفضل Perplexity</small><b dir="ltr">{stats.bestPpl != null ? stats.bestPpl.toFixed(2) : '—'}</b><em>{stats.methods.length ? `الطرق: ${stats.methods.join('، ')}` : 'لم تُسجَّل قيمة'}</em></div>
            </div>
          </div>

          <div className="models-scroll">
            {trainedModels.length > 0 && (
              <div className="models-grid">
                {trainedModels.map((project) => (
                  <ModelCard
                    key={project.id}
                    project={project}
                    onTest={() => navigate((['image', 'audio'].includes(project.method) ? '/projects/' : '/test?model=') + project.id)}
                    onExport={() => void exportProject(project.id)}
                    onOpen={() => navigate(`/projects/${project.id}`)}
                  />
                ))}
              </div>
            )}

            {ragOnly.length > 0 && (
              <Card className="models-rag-card">
                <CardHead
                  title="مشاريع RAG جاهزة للاختبار"
                  icon={BookOpen}
                  hint="تجيب بالاستناد إلى ملفات المعرفة دون تدريب أوزان"
                />
                <div className="rag-ready-list">
                  {ragOnly.map((project) => (
                    <div className="rag-ready-row" key={project.id}>
                      <span className="rag-ready-ico"><BookOpen size={16} /></span>
                      <div className="rag-ready-main">
                        <b>{project.name} · <bdi dir="ltr">{project.modelId}</bdi></b>
                        <span>
                          <span className="ltr">{typeof project.cfg.base === 'string' ? project.cfg.base : '—'}</span>
                          {' · '}{project.rag.docs.length} ملف معرفة · {project.rag.k} مقاطع
                        </span>
                      </div>
                      <StatusBadge status={project.status} />
                      <Button size="sm" variant="primary" icon={FlaskConical} onClick={() => navigate((['image', 'audio'].includes(project.method) ? '/projects/' : '/test?model=') + project.id)}>اختبار</Button>
                      <Button size="sm" variant="ghost" icon={FolderOpen} onClick={() => void copyPath(project.dir || project.out || '')} title="فتح مجلد المشروع" aria-label="فتح مجلد المشروع" />
                    </div>
                  ))}
                </div>
              </Card>
            )}
          </div>
        </>
      )}
    </div>
  );
}
