import {ResourcePlan} from './ArchitectureEditor';
import { ScratchSpeed, TrainingProfile } from './ScratchSpeed';
import type { ScratchOptions } from '../shared/types';
import { getLocale } from '../i18n';
import { useState } from 'react';
import { FolderOpen, GraduationCap } from 'lucide-react';
import { formatBytes, formatDuration, useLibrary } from '../services/datasets';
import { api } from '../services/bridge';
import type { Project } from '../shared/types';
import { formatNumber } from '../shared/utils';
import { useAppStore } from '../store/useAppStore';
import { toast } from '../store/useUiStore';
import { DatasetPicker } from './DatasetPicker';
import { MetricsChart } from './MetricsChart';
import { canResumeTraining, isClassifierTask, isLanguageTask } from '../shared/taskMetrics';
import { Button, Field, Input, Modal, Progress, Switch } from './ui';

export function TrainModal({ project, onClose, protect=false }: { project: Project; onClose: () => void; protect?:boolean }) {
  const patchProject = useAppStore((state) => state.patchProject);
  const startProject = useAppStore((state) => state.startProject);
  const cfg = project.cfg;
  const [speed,setSpeed]=useState<ScratchOptions>({encoding:cfg.encoding||'bytes',performance:cfg.performance||'manual',fp16:cfg.fp16});
  const isMedia = project.method === 'image' || project.method === 'audio';
  const en = getLocale() === 'en';
  const previous = (cfg.data?.length || 0) + (cfg.pairs?.length || 0);
  const [includePrevious, setIncludePrevious] = useState(!cfg.skipPrevious);
  const [ids, setIds] = useState<string[]>(cfg.datasetIds || []);
  const [folder, setFolder] = useState<string>(cfg.data?.[0] || '');
  const [epochs, setEpochs] = useState(Number(cfg.epochs) || (isMedia ? 8 : 3));
  const [batch, setBatch] = useState(Number(cfg.batch) || (isMedia ? 8 : 4));
  const [patience, setPatience] = useState(Number(cfg.early_stopping_patience) || 0);
  const [maxCkpts, setMaxCkpts] = useState(Number(cfg.max_checkpoints) || 3);
  const [ckptSteps, setCkptSteps] = useState(Number(cfg.checkpoint_steps) || 0);
  const canResume = canResumeTraining(project);
  const [resume, setResume] = useState(canResume);
  const [staged, setStaged] = useState(cfg.staged !== false);
  const library = useLibrary((state) => state.items);
  const chosen = library.filter((item) => ids.includes(item.id)).map((item) => item.category);
  const canStage = !isMedia && chosen.includes('raw') && (chosen.includes('instruction') || chosen.includes('conversation'));
  const [continuous, setContinuous] = useState(false);

  const start = async () => {
    if (isMedia) {
      if (!folder.trim()) { toast('اختر مجلد بيانات التدريب أولاً.', 'info'); return; }
      patchProject(project.id, {
        cfg: {
          ...cfg,
          data: [folder.trim()],
          continuous,
          epochs: Math.max(1, epochs),
          batch: Math.max(1, batch),
          resume,
          early_stopping_patience: Math.max(0, patience),
          max_checkpoints: Math.max(1, maxCkpts),
          checkpoint_steps: Math.max(0, ckptSteps),
        },
      });
      onClose();
      await startProject(project.id,protect);
      return;
    }
    if (!ids.length && (!previous || !includePrevious)) { toast('اختر مجموعة بيانات واحدة على الأقل.', 'info'); return; }
    patchProject(project.id, {
      cfg: {
        ...cfg,
        ...(project.method==='scratch'?speed:{}),
        datasetIds: ids,
        skipPrevious: !includePrevious,
        continuous,
        staged,
        epochs: Math.max(1, epochs),
        batch: Math.max(1, batch),
        resume,
        early_stopping_patience: Math.max(0, patience),
        max_checkpoints: Math.max(1, maxCkpts),
        checkpoint_steps: Math.max(0, ckptSteps),
      },
    });
    onClose();
    await startProject(project.id,protect);
  };

  return (
    <Modal open title="تدريب النموذج" icon={GraduationCap} width={720} onClose={onClose} footer={<>
      <Button variant="ghost" onClick={onClose}>إلغاء</Button>
      <Button variant="primary" icon={GraduationCap} onClick={() => void start()}>بدء التدريب</Button>
    </>}>
      {isMedia ? (
        <Field label="مجلد بيانات التدريب" hint={project.method === 'image' ? 'مجلد فرعي لكل فئة · JPG · PNG · WEBP · BMP' : 'مجلد فرعي لكل فئة · WAV · FLAC · OGG'}>
          <div className="block-row">
            <Button icon={FolderOpen} onClick={async () => { const dir = await api.pickDir(); if (dir) setFolder(dir); }}>اختيار المجلد</Button>
            <small className="hint" dir="auto">{folder || 'لم يُختر مجلد بعد'}</small>
          </div>
        </Field>
      ) : (
        <>
          <DatasetPicker value={ids} onChange={setIds} method={project.method} />
          {previous > 0 && <div className="wz-toggle">
            <Switch checked={includePrevious} onChange={setIncludePrevious} label={en?'Include previous data':'تضمين البيانات السابقة'} />
            <span>{en?'Include previous project files and examples':'تضمين ملفات المشروع وأمثلته السابقة'} · {formatNumber(previous)}</span>
          </div>}
          {!!cfg.datasetIds?.length && <Button size="sm" variant="ghost" onClick={()=>{
            setIds([...(cfg.datasetIds||[])]);
            setIncludePrevious(!cfg.skipPrevious);
          }}>{en?'Restore saved selection':'استعادة التحديد المحفوظ'}</Button>}
        </>
      )}
      {project.method==='scratch'&&<ResourcePlan cfg={{...cfg,...speed,batch,epochs}}/>}
      {project.method==='scratch'&&<ScratchSpeed cfg={{...cfg,...speed,batch,epochs}} locked={!!project.hasModel||!!project.out||'growFrom' in cfg} patch={patch=>setSpeed(old=>({...old,...patch}))}/>}
      {canStage && <div className="wz-toggle"><Switch checked={staged} onChange={setStaged} label="تدريب مرحلي" /><span>تدريب مرحلي: النصوص الخام أولاً، ثم الأسئلة والأجوبة</span></div>}
      <div className="two-col">
        <Field label="عدد الدورات" hint="كم مرة يمر النموذج على البيانات كاملة."><Input type="number" min={1} value={epochs} onChange={(e) => setEpochs(Number(e.target.value))} /></Field>
        <Field label="حجم الدفعة" hint="عدد الأمثلة في كل خطوة. قلّله إذا امتلأت الذاكرة."><Input type="number" min={1} value={batch} onChange={(e) => setBatch(Number(e.target.value))} /></Field>
      </div>
      <div className="three-col">
        <Field label="الإيقاف المبكر (Patience)" hint="0 = معطّل. يوقف التدريب عند عدم تحسن التحقق.">
          <Input type="number" min={0} max={50} value={patience} onChange={(e) => setPatience(Number(e.target.value))} />
        </Field>
        <Field label="نقاط الحفظ المحتفظ بها" hint="الحد الأقصى لنسخ checkpoints.">
          <Input type="number" min={1} max={20} value={maxCkpts} onChange={(e) => setMaxCkpts(Number(e.target.value))} />
        </Field>
        <Field label="الحفظ كل N خطوة" hint="0 = حفظ تلقائي حسب الوقت.">
          <Input type="number" min={0} value={ckptSteps} onChange={(e) => setCkptSteps(Number(e.target.value))} />
        </Field>
      </div>
      <div className="wz-toggle"><Switch checked={continuous} onChange={setContinuous} label="تدريب مستمر" /><span>تدريب مستمر حتى أوقفه</span></div>
      {canResume && <div className="wz-toggle"><Switch checked={resume} onChange={setResume} label="الاستئناف من آخر نقطة حفظ" /><span>الاستئناف من آخر نقطة حفظ (مع استعادة المحسن وسجل الرسوم)</span></div>}
    </Modal>
  );
}

export function TrainingSample({ text, historical=false }: { text: string; historical?:boolean }) {
  const [question, answer] = text.replace('### المستخدم:', '').split('### المساعد:');
  return (
    <div className="tm-sample">
      <span className="tm-label">{historical?(getLocale()==='en'?'Previous sample':'عينة سابقة'):(getLocale()==='en'?'Latest sample':'أحدث عينة')}</span>
      <p className="tm-question" dir="auto">{question.trim()}</p>
      {answer?.trim() && <p className="tm-answer" dir="auto">{answer.trim()}</p>}
    </div>
  );
}

function formatParams(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(n);
}

export function TrainMonitor({ project, hideSample=false }: { project: Project; hideSample?:boolean }) {
  const m = project.metrics;
  const live = project.status === 'training';
  const isMedia = isClassifierTask(project.method);
  const isDetect = project.method === 'detect';
  const isLm = isLanguageTask(project.method);
  const last = project.loss[project.loss.length - 1];
  const percent = project.total ? Math.min(100, (100 * project.step) / project.total) : 0;
  const epochsTotal = m?.epochs ?? (Number(project.cfg.epochs) || undefined);

  const main: Array<[string, string]> = [
    ['خسارة التدريب', last != null ? last.toFixed(4) : '—'],
    ['خسارة التحقق', m?.val_loss != null ? m.val_loss.toFixed(4) : '—'],
    isDetect
      ? ['mAP50', m?.val_acc != null ? m.val_acc.toFixed(3) : '—']
      : isMedia
        ? ['دقة التحقق', m?.val_acc != null ? `${(m.val_acc * 100).toFixed(1)}%` : '—']
        : ['الحيرة (Perplexity)', m?.ppl != null ? m.ppl.toFixed(2) : '—'],
    isLm
      ? ['السرعة (توكن/ث)', m?.tps ? formatNumber(Math.round(m.tps)) : '—']
      : ['السرعة (عينة/ث)', m?.sps ? m.sps.toFixed(1) : '—'],
  ];

  const en = getLocale()==='en';
  const groups: {title:string;rows:[string,string][]}[] = [
    {title:en?'Progress and data':'التقدم والبيانات',rows:[
        ['الدورة', m?.epoch ? `${m.epoch} / ${epochsTotal ?? '—'}` : '—'],
        ...(m?.samples ? [['العينات المعالجة', formatNumber(m.samples)] as [string, string]] : []),
        ...(m?.tokens ? [['التوكنات المعالجة', formatNumber(m.tokens)] as [string, string]] : []),
        ...(m?.data_bytes ? [['حجم البيانات', formatBytes(m.data_bytes)] as [string, string]] : []),
        ...(m?.last_checkpoint_step ? [['آخر نقطة حفظ', `#${formatNumber(m.last_checkpoint_step)}`] as [string, string]] : []),
        ['المنقضي', formatDuration(m?.elapsed)],
    ]},
    {title:en?'Model settings':'إعدادات النموذج',rows:[
        ...(m?.params != null ? [['المعاملات', formatParams(m.params)] as [string, string]] : []),
        ...(m?.trainable_params != null ? [['القابلة للتدريب', formatParams(m.trainable_params)] as [string, string]] : []),
        ...(m?.batch_size != null ? [['حجم الدفعة', String(m.batch_size)] as [string, string]] : []),
        ...(m?.ctx != null ? [['طول السياق', formatNumber(m.ctx)] as [string, string]] : []),
    ]},
    {title:en?'Training performance':'أداء التدريب',rows:[
        ...(m?.lr != null ? [['معدل التعلم', m.lr < 0.001 ? m.lr.toExponential(2) : m.lr.toFixed(5)] as [string, string]] : []),
        ...(m?.grad_norm != null ? [['Gradient Norm', m.grad_norm.toFixed(3)] as [string, string]] : []),
        ...(m?.best_loss != null ? [['أقل خسارة تدريب', m.best_loss.toFixed(4)] as [string, string]] : []),
        ...(m?.best_val_loss != null ? [['أقل خسارة تحقق', m.best_val_loss.toFixed(4)] as [string, string]] : []),
        ...(m?.best_step ? [['أفضل خطوة', `#${formatNumber(m.best_step)}`] as [string, string]] : []),
    ]},
    {title:en?'Hardware':'موارد الجهاز',rows:[
        ...(m?.vram ? [['VRAM', `${formatBytes(m.vram)} / ${formatBytes(m.vram_total || 0)}`] as [string, string]] : []),
        ...(m?.ram ? [['RAM', formatBytes(m.ram)] as [string, string]] : []),
        ...(m?.gpu_temp != null ? [['حرارة GPU', `${m.gpu_temp}°C`] as [string, string]] : []),
        ...(m?.gpu_power != null ? [['طاقة GPU', `${m.gpu_power}W`] as [string, string]] : []),
    ]},
    {title:en?'Reinforcement learning':'التعلم المعزز',rows:[
        ...(m?.reward != null ? [['متوسط المكافأة', m.reward.toFixed(4)] as [string, string]] : []),
        ...(m?.kl != null ? [['KL', m.kl.toFixed(4)] as [string, string]] : []),
        ...(m?.policy_loss != null ? [['خسارة السياسة', m.policy_loss.toFixed(4)] as [string, string]] : []),
        ...(m?.response_length != null ? [['طول الإجابة', m.response_length.toFixed(1)] as [string, string]] : []),
    ]},
  ];

  return (
    <div className="tm">
      {live && (
        <div className="tm-hero">
          <div className="tm-hero-row">
            <b className="tm-percent" dir="ltr">{`${percent.toFixed(percent < 10 ? 1 : 0)}%`}</b>
            <div>
              <span>{`الخطوة ${formatNumber(project.step)} من ${project.total ? formatNumber(project.total) : '—'}`}</span>
              <span className="tm-label">{`المتبقي ${formatDuration(m?.eta)}`}</span>
            </div>
          </div>
          <Progress value={percent} />
        </div>
      )}
      {m?.early_stopped && (
        <div className="resume-note">توقف التدريب تلقائياً بواسطة الإيقاف المبكر (Early Stopping) وحُفظت أفضل نسخة.</div>
      )}
      <div className="tm-main">
        {main.map(([label, value]) => <div key={label}><span className="tm-label">{label}</span><b dir="ltr">{value}</b></div>)}
      </div>
      {!hideSample && live && m?.sample && <TrainingSample text={m.sample} />}
      {(project.loss.length > 1 || (m?.series?.length || 0) > 1) && (
        <MetricsChart project={project} />
      )}
      {m?.profile&&<TrainingProfile profile={m.profile}/>}
      <details className="tm-more">
        <summary>{en?'Training details':'تفاصيل التدريب'}</summary>
        <div className="tm-sections">
          {groups.filter(g=>g.rows.length).map(g=><section key={g.title}>
            <strong>{g.title}</strong>
            <dl className="tm-details">
              {g.rows.map(([label,value])=><div key={label}><dt>{label}</dt><dd dir="ltr">{value}</dd></div>)}
            </dl>
          </section>)}
        </div>
      </details>
    </div>
  );
}
