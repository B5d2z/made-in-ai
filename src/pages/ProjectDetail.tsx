import { Hardware } from '../components/Hardware';
import { Grow } from '../components/Grow';
import { BankTest } from '../components/BankTest';
import { TrainModal, TrainMonitor } from '../components/TrainPanel';
import { ModelDate, PauseTraining, ProjectTools, SaveCheckpointButton } from '../components/ProjectTools';
import { MediaEvalPanel } from '../components/MediaEvalPanel';
import { DetectEvalPanel } from '../components/DetectEvalPanel';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Activity, BookOpen, CircleAlert, CircleCheck, CirclePlay, Copy, FileJson, FlaskConical, FolderOpen, GraduationCap,
  Info, Layers, MessagesSquare, Pencil, Rocket, ScrollText, Square, Trash2, TriangleAlert, type LucideIcon,
} from 'lucide-react';
import { BackLink, Button, Card, CardHead, EmptyState, Field, Input, KeyValue, LossChart, MethodBadge, Modal, Segmented, StatusBadge, Tag } from '../components/ui';
import { ModelSettings } from '../components/ModelSettings';
import { ParamSummary } from '../components/ParamSummary';
import { TrainingPipeline } from '../components/TrainingPipeline';
import { CheckpointPanel } from '../components/CheckpointPanel';
import { BRAND, METHOD_LABEL, isLearnable } from '../shared/catalog';
import type { Project } from '../shared/types';
import { cx, formatDate, relativeTime } from '../shared/utils';
import { isClassifierTask, isLanguageTask } from '../shared/taskMetrics';
import { api } from '../services/bridge';
import { useLibrary } from '../services/datasets';
import { buildTeachTrainingConfig, ensureTeach, latestLoss, selectionForTraining } from '../services/training';
import { flushConfig, useAppStore } from '../store/useAppStore';
import { modelIdError } from '../services/modelIds';
import { askConfirm, toast } from '../store/useUiStore';

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch { return false; }
}

function hasTrainingSource(project: Project, freshPairs: number): boolean {
  if (project.method === 'none') return true;
  if ((project.cfg.data || []).length > 0 || (project.cfg.datasetIds || []).length > 0) return true;
  if ((project.cfg.pairs || []).length > 0) return true;
  return freshPairs > 0 && isLearnable(project.method);
}

function statusDescription(project: Project): string {
  switch (project.status) {
    case 'draft': return 'مسودة محفوظة — لم يبدأ التدريب بعد.';
    case 'queued': return 'المشروع في قائمة الانتظار لبدء التدريب.';
    case 'training': return 'التدريب قيد التنفيذ الآن على جهازك.';
    case 'ready': return project.hasModel ? 'اكتمل التدريب والنموذج جاهز للاختبار والتصدير.' : 'المشروع جاهز (RAG بلا تدريب) — اختبره مباشرة.';
    case 'failed': return 'توقف التدريب بخطأ. راجع سجل التدريب بالأسفل.';
    case 'stopped': return 'أوقفت التدريب يدوياً قبل اكتماله.';
    default: return '';
  }
}

function ModelIdentity({ project }: { project: Project }) {
  const projects = useAppStore(state => state.projects);
  const patchProject = useAppStore(state => state.patchProject);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const error = draft === null ? '' : modelIdError(draft, projects, project.id);
  const close = () => { if (!saving) setDraft(null); };
  const save = async () => {
    if (saving || !draft || error || draft.trim() === project.modelId) return;
    setSaving(true);
    patchProject(project.id, { modelId: draft.trim() });
    if (await flushConfig()) {
      setDraft(null);
      toast('تم حفظ معرّف النموذج.', 'success');
    } else {
      patchProject(project.id, { modelId: project.modelId });
    }
    setSaving(false);
  };
  const copyId = async () => {
    if (await copyText(project.modelId)) toast('تم نسخ معرّف النموذج.', 'success');
    else toast('تعذّر النسخ إلى الحافظة.', 'error');
  };
  return (
    <>
      <div className="model-identity">
        <span>معرّف النموذج</span>
        <code dir={/[\u0600-\u06FF]/.test(project.modelId) ? 'auto' : 'ltr'} title={project.modelId}>{project.modelId}</code>
        <Button size="sm" variant="ghost" icon={Copy} title="نسخ المعرّف" aria-label="نسخ المعرّف" onClick={() => void copyId()} />
        <Button size="sm" variant="ghost" icon={Pencil} aria-label="تعديل معرّف النموذج" onClick={() => setDraft(project.modelId)}>تعديل</Button>
      </div>
      <Modal open={draft !== null} onClose={close} width={460} title="تعديل معرّف النموذج" icon={Pencil}
        footer={<>
          <Button onClick={close} disabled={saving}>إلغاء</Button>
          <Button variant="primary" disabled={!!error || draft?.trim() === project.modelId} loading={saving} onClick={() => void save()}>حفظ</Button>
        </>}>
        <Field label="معرّف النموذج (Model ID)" hint="يُستخدم في البحث والتصدير. تبقى ملفات التدريب في مكانها." error={error}>
          <Input autoFocus dir="ltr" className="mono" spellCheck={false} value={draft ?? ''}
            aria-label="معرّف النموذج" aria-invalid={!!error} onChange={event => setDraft(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter') void save(); }} />
        </Field>
      </Modal>
    </>
  );
}

export function ProjectDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const project = useAppStore((state) => state.projects.find((item) => item.id === id));
  const providers = useAppStore((state) => state.providers);
  const patchProject = useAppStore((state) => state.patchProject);
  const startTeachTraining = useAppStore((state) => state.startTeachTraining);
  const startProject = useAppStore((state) => state.startProject);
  const stopProject = useAppStore((state) => state.stopProject);
  const deleteProject = useAppStore((state) => state.deleteProject);
  const exportProject = useAppStore((state) => state.exportProject);
  const setChatTrainingProject = useAppStore((state) => state.setChatTrainingProject);
  const logRef = useRef<HTMLPreElement>(null);
  const library = useLibrary((state) => state.items);
  const refreshLibrary = useLibrary((state) => state.refresh);
  const [trainOpen, setTrainOpen] = useState(false);
  const [tab, setTab] = useState<'overview' | 'settings' | 'training' | 'checkpoints' | 'data' | 'test' | 'logs'>('overview');
  useEffect(() => { void refreshLibrary(); }, [refreshLibrary]);

  useEffect(() => {
    const element = logRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [project?.log.length]);

  const teach = project ? ensureTeach(project) : null;
  const freshPairs = useMemo(() => (teach ? teach.pairs.filter((pair) => !pair.trained) : []), [teach]);
  const selectedForTraining = useMemo(() => (teach ? selectionForTraining(teach) : []), [teach]);

  if (!project || !teach) {
    return (
      <div className="page-inner">
        <Card className="fill-card">
          <EmptyState
            icon={CircleAlert}
            title="المشروع غير موجود"
            text="ربما حُذف هذا المشروع أو أن الرابط غير صحيح."
            action={<Button variant="primary" onClick={() => navigate('/projects')}>العودة إلى المشاريع</Button>}
          />
        </Card>
      </div>
    );
  }

  const training = project.status === 'training';
  const ready = project.status === 'ready';
  const learnable = isLearnable(project.method);
  const lastLoss = latestLoss(project);
  const cfg = project.cfg;
  const baseValue = typeof cfg.base === 'string' ? cfg.base : '';
  const canStart = hasTrainingSource(project, freshPairs.length);
  const steps = `الخطوة ${project.step}${project.total ? ` / ${project.total}` : ''}`;
  const logTail = project.log.slice(-25);

  const openChat = () => {
    setChatTrainingProject(project.id);
    navigate('/chat-training');
  };

  const handleStart = async () => {
    if (!canStart) { toast('أضف بيانات تدريب أو أمثلة محادثة أولاً.', 'info'); return; }
    await startProject(project.id);
  };

  const handleTeachTrain = async () => {
    if (!selectedForTraining.length) { toast('لا توجد أمثلة جديدة للتدريب.', 'info'); return; }
    const built = buildTeachTrainingConfig(project, teach, selectedForTraining);
    if (!built.ok) { toast(built.error, 'error'); return; }
    await startTeachTraining(project.id);
  };

  const handleDelete = () => {
    askConfirm({
      title: `حذف مشروع «${project.name}»؟`,
      body: 'ستُنقل ملفات المشروع إلى سلة المحذوفات، وسيُزال سجل المشروع وأمثلة المحادثة من التطبيق.',
      confirmLabel: 'حذف المشروع',
      danger: true,
      onConfirm: async () => { await deleteProject(project.id); if (!useAppStore.getState().projects.some(p => p.id === project.id)) navigate('/projects'); },
    });
  };

  const handleResume = () => {
    askConfirm({
      title: 'متابعة التدريب من آخر نقطة؟',
      body: 'سيُستكمل التدريب من آخر نسخة محفوظة من النموذج (Resume) بنفس الإعدادات.',
      confirmLabel: 'متابعة التدريب',
      danger: false,
      onConfirm: async () => {
        if (!project.hasModel) { toast('لا توجد نقطة حفظ للاستئناف. ابدأ تدريباً جديداً.', 'info'); return; }
        patchProject(project.id, { cfg: { ...project.cfg, resume: true } });
        await startProject(project.id);
      },
    });
  };

  const copy = async (text: string, label: string) => {
    const ok = await copyText(text);
    if (ok) toast(`تم نسخ ${label}.`, 'success'); else toast('تعذّر النسخ إلى الحافظة.', 'error');
  };

  const providerLabel = cfg.teacherApi ? (providers[String(cfg.teacherApi)]?.name || String(cfg.teacherApi)) : '';
  const teacherModel = cfg.teacherModel ? String(cfg.teacherModel) : '';
  const teacherApiReady = cfg.teacherApi ? !!providers[String(cfg.teacherApi)]?.connected : true;

  let primaryAction: { label: string; icon: LucideIcon; onClick: () => void; disabled?: boolean; title?: string; variant?: 'primary' | 'danger' } | null = null;
  if (training) {
    primaryAction = { label: 'إيقاف التدريب', icon: Square, variant: 'danger', onClick: () => void stopProject(project.id) };
  } else if (ready && learnable && freshPairs.length > 0) {
    primaryAction = { label: `درّب على ${freshPairs.length} مثالاً جديداً`, icon: GraduationCap, onClick: () => void handleTeachTrain() };
  }

  return (
    <div className="page-inner detail-page">
      <div className="detail-top">
        <BackLink onClick={() => navigate('/projects')}>المشاريع</BackLink>
        <div className="page-head detail-head">
          <div>
            <div className="detail-title-row">
              {project.avatar && <img className="model-avatar" src={project.avatar} alt="" />}
              <h1>{project.name}</h1>
              <StatusBadge status={project.status} />
              <MethodBadge method={project.method} />
            </div>
            <p className="sub">{project.description || statusDescription(project)}</p>
            <ModelIdentity key={project.id} project={project} />
          </div>
          <div className="head-actions">
            {training && <><SaveCheckpointButton project={project} /><PauseTraining project={project} /></>}
            {primaryAction && (
              <Button variant={primaryAction.variant || 'primary'} icon={primaryAction.icon} onClick={primaryAction.onClick} disabled={primaryAction.disabled} title={primaryAction.title}>
                {primaryAction.label}
              </Button>
            )}
            {!training && project.method !== 'none' && (
              <Button variant="primary" icon={GraduationCap} onClick={() => setTrainOpen(true)}>تدريب النموذج</Button>
            )}
            {!training && !ready && project.method === 'none' && (
              <Button variant="primary" icon={CirclePlay} disabled={!canStart} onClick={() => void handleStart()}>ابدأ التدريب</Button>
            )}
            {project.hasModel && !training && (
              <>
                {!['image','audio','detect'].includes(project.method) && <Button icon={FlaskConical} onClick={() => navigate(`/test?model=${project.id}`)}>اختبار النموذج</Button>}
                <Button icon={Rocket} onClick={() => void exportProject(project.id)}>تصدير</Button>
              </>
            )}
            <Button variant="ghost" size="icon" icon={Trash2} onClick={handleDelete} title="حذف المشروع" aria-label="حذف المشروع" />
          </div>
        </div>
      </div>

      <div className="detail-tabs">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'overview', label: 'نظرة عامة' },
            { value: 'settings', label: 'إعدادات النموذج' },
            { value: 'training', label: 'التدريب والرسوم' },
            { value: 'checkpoints', label: 'نقاط الحفظ' },
            { value: 'data', label: 'البيانات' },
            { value: 'test', label: 'الاختبار' },
            { value: 'logs', label: 'السجل' },
          ]}
        />
      </div>

      {tab === 'settings' && <ModelSettings project={project} />}

      <div className="detail-layout" hidden={tab === 'settings'}>
        <div className="detail-main">
          {tab === 'overview' && <TrainingPipeline project={project} />}
          {tab === 'overview' && training && !!cfg.continuous && <p className="hint">تدريب مستمر · اضغط إيقاف لحفظ النموذج</p>}
          {tab === 'overview' && !training && project.hasModel && project.out && project.method === 'scratch' && <Grow project={project} key={project.id}/>}
          {tab === 'test' && (
            !ready || !project.out ? (
              <Card>
                <EmptyState
                  icon={FlaskConical}
                  title="الاختبار غير متاح بعد"
                  text="درّب النموذج أولاً حتى يمكن اختباره من هذا التبويب."
                  action={!training && project.method !== 'none' ? <Button variant="primary" icon={GraduationCap} onClick={() => setTrainOpen(true)}>بدء التدريب</Button> : undefined}
                />
              </Card>
            ) : project.method === 'detect' ? (
              <DetectEvalPanel key={`detect-${project.id}`} project={project} />
            ) : isClassifierTask(project.method) ? (
              <MediaEvalPanel key={`eval-${project.id}`} project={project} />
            ) : (
              <>
                <Card>
                  <CardHead title="اختبار النموذج" icon={FlaskConical} hint="محادثة سريعة مع النموذج المدرَّب" />
                  <p className="hint">افتح صفحة الاختبار لإرسال أسئلة ورؤية ردود النموذج، أو استخدم بنك أسئلة مستقل إن وُجد.</p>
                  <div className="row-actions">
                    <Button variant="primary" icon={FlaskConical} onClick={() => navigate(`/test?model=${project.id}`)}>فتح محادثة اختبار النموذج</Button>
                  </div>
                </Card>
                {project.hasModel && !training && <BankTest key={`test-${project.id}`} project={project} />}
              </>
            )
          )}
          {tab === 'checkpoints' && (
            project.out ? (
              <>
                <CheckpointPanel project={project} />
                {ready && <ProjectTools key={project.id} project={project} />}
              </>
            ) : (
              <Card>
                <EmptyState
                  icon={Layers}
                  title="لا توجد نقاط حفظ بعد"
                  text="درّب النموذج أولاً لإنشاء نقاط حفظ يمكن استعادتها لاحقاً."
                  action={!training && project.method !== 'none' ? <Button variant="primary" icon={GraduationCap} onClick={() => setTrainOpen(true)}>بدء التدريب</Button> : undefined}
                />
              </Card>
            )
          )}
          {tab === 'logs' && (
            <Card>
              <CardHead
                title="سجل التدريب"
                icon={ScrollText}
                hint={project.log.length ? `${project.log.length} سطر` : undefined}
                actions={project.log.length ? <Button variant="ghost" size="sm" icon={Copy} onClick={() => void copy(project.log.join('\n'), 'سجل التدريب')}>نسخ</Button> : undefined}
              />
              {project.log.length ? (
                <pre className="train-log ltr" ref={logRef}>{project.log.join('\n')}</pre>
              ) : (
                <EmptyState
                  icon={ScrollText}
                  title="السجل فارغ"
                  text="سيظهر سجل التدريب هنا بعد بدء التدريب."
                  action={!training && project.method !== 'none' ? <Button variant="primary" icon={GraduationCap} onClick={() => setTrainOpen(true)}>بدء التدريب</Button> : undefined}
                />
              )}
            </Card>
          )}
          {(tab === 'training' || tab === 'overview') && (<Card className={cx('train-card', training && 'is-training')}>
            <CardHead
              title={training && project.paused ? 'متوقف مؤقتاً' : training ? 'التدريب قيد التنفيذ' : ready ? (project.hasModel ? 'نتيجة التدريب' : 'حالة المشروع') : 'لوحة التدريب'}
              icon={Activity}
              hint={training ? steps : ready ? `${project.total || project.loss.length || 0} خطوة` : undefined}
              actions={training ? <Tag tone="info" className="pulse-tag">{project.phase || 'training'}</Tag> : ready ? <Tag tone="success"><CircleCheck size={12} /> جاهز</Tag> : undefined}
            />

            {!training && project.metrics && <TrainMonitor project={project} />}
            {training && (
              <>
                <Hardware />
                <TrainMonitor project={project} />
              </>
            )}

            {ready && (
              <div className="metric-strip four">
                {project.ev ? (
                  <>
                    <div><small>Loss (تقييم)</small><b dir="ltr">{project.ev.loss.toFixed(4)}</b></div>
                    {project.method === 'detect' ? (
                      <div><small>mAP50</small><b dir="ltr">{project.ev.map50 != null ? project.ev.map50.toFixed(3) : '—'}</b></div>
                    ) : isClassifierTask(project.method) ? (
                      <div><small>الدقة</small><b dir="ltr">{project.ev.accuracy != null ? `${(project.ev.accuracy * 100).toFixed(1)}%` : '—'}</b></div>
                    ) : (
                      <div><small>Perplexity</small><b dir="ltr">{project.ev.ppl.toFixed(2)}</b></div>
                    )}
                  </>
                ) : (
                  <>
                    <div><small>Loss</small><b dir="ltr">{lastLoss != null ? lastLoss.toFixed(4) : '—'}</b></div>
                    {isLanguageTask(project.method) ? (
                      <div><small>Perplexity</small><b dir="ltr">{lastLoss != null ? Math.exp(Math.min(lastLoss, 20)).toFixed(2) : '—'}</b></div>
                    ) : (
                      <div><small>{project.method === 'detect' ? 'mAP50' : 'الدقة'}</small><b dir="ltr">—</b></div>
                    )}
                  </>
                )}
                <div><small>خطوات التدريب</small><b dir="ltr">{project.total || project.step || project.loss.length || '—'}</b></div>
                <div><small>الطريقة</small><b>{METHOD_LABEL[project.method] || project.method}</b></div>
              </div>
            )}

            {!training && !ready && (
              <div className={cx('alert', project.status === 'failed' ? 'alert-danger' : project.status === 'stopped' ? 'alert-warning' : 'alert-info')}>
                {project.status === 'failed' ? <CircleAlert size={15} /> : project.status === 'stopped' ? <TriangleAlert size={15} /> : <Info size={15} />}
                <span>{project.status === 'draft' && !canStart ? 'مسودة محفوظة بلا بيانات تدريب بعد.' : statusDescription(project)}{project.status === 'draft' && canStart ? ' يمكنك البدء مباشرة أو تعليم النموذج بالمحادثة أولاً.' : ''}</span>
              </div>
            )}

            {!training && !project.metrics && project.loss.length > 1 && <LossChart values={project.loss.slice(-240)} height={132} />}

            {!training && !ready && project.log.length > 0 && (
              <>
                <div className="log-head">
                  <span><ScrollText size={13} /> سجل التدريب (آخر {logTail.length} سطر)</span>
                  <Button variant="ghost" size="sm" icon={Copy} onClick={() => void copy(project.log.join('\n'), 'سجل التدريب')}>نسخ</Button>
                </div>
                <pre className="train-log ltr" ref={logRef}>{logTail.join('\n')}</pre>
              </>
            )}
            {(ready || training) && project.log.length > 0 && (
              <details className="log-details">
                <summary><ScrollText size={13} /> عرض سجل التدريب ({project.log.length} سطر)</summary>
                <pre className="train-log ltr">{logTail.join('\n')}</pre>
              </details>
            )}
          </Card>)}

          {tab === 'data' && (
            <>
            <Card>
              <CardHead title="ملفات وبيانات المشروع" icon={FileJson} hint={`${(cfg.data || []).length + (cfg.datasetIds || []).length} مصدر`} />
              {!(cfg.data || []).length && !(cfg.datasetIds || []).length && !(cfg.pairs || []).length ? (
                <EmptyState
                  icon={FileJson}
                  title="لا توجد بيانات مرفقة"
                  text={project.method === 'detect' ? 'أضف مجلد صور اكتشاف العناصر أو افتح محرر التوصيف ثم ابدأ التدريب.' : 'أضف بيانات تدريب من المكتبة أو مجلد الصور/الصوت ثم ابدأ التدريب.'}
                  action={(
                    <div className="row-actions">
                      <Button variant="primary" onClick={() => navigate('/datasets')}>فتح مجموعات البيانات</Button>
                      {project.method === 'detect' && <Button onClick={() => navigate('/datasets')}>فتح محرر توصيف العناصر</Button>}
                    </div>
                  )}
                />
              ) : (
                <div className="kv-list">
                  {(cfg.data || []).map((file) => (
                    <div className="path-row" key={file}>
                      <small>ملف أو مجلد</small>
                      <div><code className="ltr" dir="ltr" title={file}>{file}</code></div>
                    </div>
                  ))}
                  {(cfg.datasetIds || []).map((id) => {
                    const item = library.find((entry) => entry.id === id);
                    return <KeyValue key={id} label="مجموعة من المكتبة">{item ? `${item.name} · ${item.rows} سجل` : id}</KeyValue>;
                  })}
                  {(cfg.pairs || []).length > 0 && <KeyValue label="أزواج محفوظة">{String((cfg.pairs || []).length)}</KeyValue>}
                  {project.method === 'detect' && (
                    <div className="row-actions">
                      <Button size="sm" onClick={() => navigate('/datasets')}>فتح محرر توصيف العناصر</Button>
                    </div>
                  )}
                </div>
              )}
            </Card>
            {learnable && (
            <Card className="detail-teach">
              <CardHead
                title="التدريب بالمحادثة"
                icon={MessagesSquare}
                hint={`${teach.pairs.length} مثالاً · ${freshPairs.length} جديد · ${teach.pairs.length - freshPairs.length} مدرَّب`}
                actions={<Button size="sm" variant="primary" icon={MessagesSquare} onClick={openChat}>فتح المحادثة</Button>}
              />
              {teach.pairs.length === 0 ? (
                <p className="hint">
                  لم تُضف أمثلة بعد. افتح شاشة التدريب بالمحادثة وأجب عن أسئلة المدرّب — كل إجابة تُحفظ هنا وتُستخدم في تدريب النموذج.
                </p>
              ) : (
                <>
                  <div className="teach-preview">
                    {[...teach.pairs].slice(-2).reverse().map((pair) => (
                      <div className="teach-preview-item" key={pair.id}>
                        <div className="teach-q"><b>س</b><span>{pair.q}</span></div>
                        <div className="teach-a"><b>ج</b><span>{pair.a}</span></div>
                        <Tag tone={pair.trained ? 'success' : 'silver'}>{pair.trained ? 'مدرَّب' : 'جديد'}</Tag>
                      </div>
                    ))}
                  </div>
                  {!training && freshPairs.length > 0 && (
                    <div className="teach-foot">
                      <span className="hint">
                        {primaryAction?.label.includes('درّب') ? `اضغط «${primaryAction.label}» بالأعلى لتدريب النموذج فوق آخر نسخة (Resume).` : 'يمكنك تدريب النموذج على الأمثلة من لوحة الإعداد في صفحة التدريب بالمحادثة.'}
                      </span>
                    </div>
                  )}
                </>
              )}
            </Card>
            )}
            </>
          )}
        </div>

        <aside className="detail-side" hidden={tab !== 'overview' && tab !== 'data'}>
          <Card>
            <CardHead title="الإعدادات" icon={Layers} />
            <div className="kv-list">
              <KeyValue label="الطريقة">{METHOD_LABEL[project.method] || project.method}</KeyValue>
              {baseValue && <KeyValue label={project.method === 'distill' ? 'النموذج' : 'النموذج الأساسي'} mono>{baseValue}</KeyValue>}
              {project.method === 'distill' && typeof cfg.teacher === 'string' && <KeyValue label="المعلّم" mono>{cfg.teacher}</KeyValue>}
              {project.method === 'distill' && teacherModel && (
                <KeyValue label="معلّم API" mono>
                  {teacherModel}{providerLabel ? ` · ${providerLabel}` : ''}{!teacherApiReady ? ' (غير متصل)' : ''}
                </KeyValue>
              )}
              {project.method === 'lora' || project.method === 'qlora' || project.method === 'full' ? (
                <>
                  <KeyValue label="الدورات · Batch">{`${cfg.epochs ?? '—'} · ${cfg.batch ?? '—'}`}</KeyValue>
                  <KeyValue label="معدل التعلم" mono>{String(cfg.lr ?? '—')}</KeyValue>
                  {cfg.method !== 'full' && <KeyValue label="Rank / Alpha" mono>{`${cfg.rank ?? 16} / ${cfg.alpha ?? 32}`}</KeyValue>}
                  <KeyValue label="Gradient Checkpointing">{cfg.gradient_checkpointing ? 'مفعّل' : 'غير مفعّل'}</KeyValue>
                </>
              ) : null}
              {project.method === 'scratch' && (
                <>
                  <KeyValue label="الطبقات">{String(cfg.layers ?? '—')}</KeyValue>
                  <KeyValue label="البعد الخفي">{String(cfg.hidden ?? '—')}</KeyValue>
                  <KeyValue label="الرؤوس">{String(cfg.heads ?? '—')}</KeyValue>
                  <KeyValue label="طول السياق">{String(cfg.ctx ?? '—')}</KeyValue>
                  <KeyValue label="عدد الدورات">{String(cfg.epochs ?? '—')}</KeyValue>
                  <KeyValue label="حجم الدفعة">{String(cfg.batch ?? '—')}</KeyValue>
                </>
              )}
              {!cfg.skipPrevious && (cfg.data || []).length > 0 && <KeyValue label="ملفات البيانات">{`${(cfg.data || []).length} ملف`}</KeyValue>}
              {(cfg.datasetIds || []).length > 0 && <KeyValue label="مجموعات من المكتبة">{(cfg.datasetIds || []).length}</KeyValue>}
              {!cfg.skipPrevious && (cfg.pairs || []).length > 0 && <KeyValue label="أزواج (DPO/مولّدة)">{(cfg.pairs || []).length}</KeyValue>}
              {(project.method === 'image' || project.method === 'audio') && (
                  <>
                    {cfg.arch && <KeyValue label="المعمارية" mono>{String(cfg.arch)}</KeyValue>}
                    <KeyValue label={project.method === 'image' ? 'أبعاد الصورة' : 'دقة الطيف الصوتي'} mono>{`${cfg.size ?? 96}×${cfg.size ?? 96}`}</KeyValue>
                    <KeyValue label="القنوات" mono>{String(cfg.channels ?? (project.method === 'image' ? 3 : 1))}</KeyValue>
                    {cfg.optimizer && <KeyValue label="المُحسّن / الخسارة" mono>{`${cfg.optimizer} · ${cfg.loss_fn ?? 'cross_entropy'}`}</KeyValue>}
                    {project.method === 'image' && <KeyValue label="قلب أفقي">{cfg.flip ? 'مفعّل' : 'معطّل'}</KeyValue>}
                    {project.method === 'audio' && (
                      <>
                        <KeyValue label="معدل العينات" mono>{`${cfg.sample_rate ?? 16000} Hz`}</KeyValue>
                        <KeyValue label="المدة" mono>{`${cfg.min_duration ?? 0}s — ${cfg.max_duration ?? cfg.seconds ?? 3}s`}</KeyValue>
                        {cfg.language && <KeyValue label="اللغة">{cfg.dialect ? `${cfg.language} · ${cfg.dialect}` : String(cfg.language)}</KeyValue>}
                      </>
                    )}
                    <KeyValue label="الدورات / الدفعة" mono>{`${cfg.epochs ?? 8} / ${cfg.batch ?? 8}`}</KeyValue>
                  </>
                )}
                {Number(cfg.early_stopping_patience) > 0 && (
                  <KeyValue label="الإيقاف المبكر" mono>{`patience=${cfg.early_stopping_patience}`}</KeyValue>
                )}
                {project.method === 'none' && !project.hasModel && <KeyValue label="النموذج">غير مطلوب — RAG فقط</KeyValue>}
              <div className="metric-strip"><ParamSummary project={project} /></div>
            </div>
            {typeof cfg.system === 'string' && cfg.system && (
              <div className="system-note">
                <span>توجيه النظام (اللهجة والشخصية)</span>
                <p>{cfg.system}</p>
              </div>
            )}
            {teach.prompt && teach.providerId && (
              <div className="system-note">
                <span>مصدر أسئلة المحادثة</span>
                <p>{providers[teach.providerId]?.name || teach.providerId} · <span className="ltr">{teach.model || 'لم يُختر نموذج'}</span></p>
              </div>
            )}
          </Card>

          {project.rag.docs.length > 0 && (
            <Card>
              <CardHead title="ملفات المعرفة (RAG)" icon={BookOpen} hint={`Top-${project.rag.k} · ${project.rag.size} رمز`} />
              <div className="doc-list">
                {project.rag.docs.map((doc) => (
                  <div className="doc-row" key={doc} title={doc}>
                    <FileJson size={13} />
                    <span className="ltr">{doc.split(/[\\/]/).pop()}</span>
                  </div>
                ))}
              </div>
            </Card>
          )}

          <Card>
            <CardHead title="المخرجات والملفات" icon={FolderOpen} />
            {project.out ? (
              <div className="path-row">
                <small>مجلد النموذج</small>
                <div><code className="ltr" dir="ltr" title={project.out}>{project.out}</code></div>
                <div className="row-actions">
                  <Button size="sm" icon={FolderOpen} onClick={() => void api.libOpen(project.dir || project.out || '')}>فتح المجلد</Button>
                  <Button size="sm" variant="ghost" icon={Copy} onClick={() => void copy(project.out || '', 'مسار النموذج')}>نسخ</Button>
                </div>
              </div>
            ) : (
              <p className="hint">سيُنشأ مجلد المشروع والنموذج تلقائياً عند بدء التدريب داخل مساحة العمل.</p>
            )}
            <div className="kv-list tight">
              <ModelDate project={project} />
              <KeyValue label="أُنشئ">{formatDate(project.created, true)}</KeyValue>
              <KeyValue label="آخر تحديث">{relativeTime(project.updated)}</KeyValue>
            </div>
            {(project.status === 'failed' || project.status === 'stopped') && project.hasModel && project.out && (
              <Button size="sm" icon={CirclePlay} onClick={handleResume} className="resume-btn">متابعة من آخر نقطة (Resume)</Button>
            )}
          </Card>

          <div className="detail-brand-note">
            <span>{BRAND.name}</span> · {BRAND.handle}
          </div>
        </aside>
      </div>
      {trainOpen && <TrainModal project={project} onClose={() => setTrainOpen(false)} />}
    </div>
  );
}
