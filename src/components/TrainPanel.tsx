import { useState } from 'react';
import { GraduationCap } from 'lucide-react';
import { formatBytes, formatDuration, useLibrary } from '../services/datasets';
import type { Project } from '../shared/types';
import { formatNumber } from '../shared/utils';
import { useAppStore } from '../store/useAppStore';
import { toast } from '../store/useUiStore';
import { DatasetPicker } from './DatasetPicker';
import { Button, Field, Input, LossChart, Modal, Progress, Switch } from './ui';

export function TrainModal({ project, onClose }: { project: Project; onClose: () => void }) {
  const patchProject = useAppStore((state) => state.patchProject);
  const startProject = useAppStore((state) => state.startProject);
  const cfg = project.cfg;
  const [ids, setIds] = useState<string[]>(cfg.datasetIds || []);
  const [epochs, setEpochs] = useState(Number(cfg.epochs) || 3);
  const [batch, setBatch] = useState(Number(cfg.batch) || 4);
  const canResume = !!project.out && (!!project.hasModel || project.status === 'stopped' || project.status === 'failed');
  const [resume, setResume] = useState(canResume);
  const [staged, setStaged] = useState(cfg.staged !== false);
  const library = useLibrary((state) => state.items);
  const chosen = library.filter((item) => ids.includes(item.id)).map((item) => item.category);
  const canStage = chosen.includes('raw') && (chosen.includes('instruction') || chosen.includes('conversation'));
  const [continuous, setContinuous] = useState(false);

  const start = async () => {
    if (!ids.length) { toast('اختر مجموعة بيانات واحدة على الأقل.', 'info'); return; }
    patchProject(project.id, {
      cfg: {
        ...cfg, datasetIds: ids, skipPrevious: true, continuous, staged,
        epochs: Math.max(1, epochs), batch: Math.max(1, batch), resume,
      },
    });
    onClose();
    await startProject(project.id);
  };
  return (
    <Modal open title="تدريب النموذج" icon={GraduationCap} width={720} onClose={onClose} footer={<>
      <Button variant="ghost" onClick={onClose}>إلغاء</Button>
      <Button variant="primary" icon={GraduationCap} onClick={() => void start()}>بدء التدريب</Button>
    </>}>
      <DatasetPicker value={ids} onChange={setIds} method={project.method} />
      {canStage && <div className="wz-toggle"><Switch checked={staged} onChange={setStaged} label="تدريب مرحلي" /><span>تدريب مرحلي: النصوص الخام أولاً، ثم الأسئلة والأجوبة</span></div>}
      <div className="two-col">
        <Field label="عدد الدورات" hint="كم مرة يمر النموذج على البيانات كاملة."><Input type="number" min={1} value={epochs} onChange={(e) => setEpochs(Number(e.target.value))} /></Field>
        <Field label="حجم الدفعة" hint="عدد الأمثلة في كل خطوة. قلّله إذا امتلأت الذاكرة."><Input type="number" min={1} value={batch} onChange={(e) => setBatch(Number(e.target.value))} /></Field>
      </div>
      <div className="wz-toggle"><Switch checked={continuous} onChange={setContinuous} label="تدريب مستمر" /><span>تدريب مستمر حتى أوقفه</span></div>
      {canResume && <div className="wz-toggle"><Switch checked={resume} onChange={setResume} label="الاستئناف من آخر نقطة حفظ" /><span>الاستئناف من آخر نقطة حفظ (إيقافه يبدأ من جديد ويستبدل النموذج الحالي)</span></div>}
    </Modal>
  );
}

function TrainingSample({ text }: { text: string }) {
  const [question, answer] = text.replace('### المستخدم:', '').split('### المساعد:');
  return (
    <div className="tm-sample">
      <span className="tm-label">المثال الذي يتدرب عليه الآن</span>
      <p className="tm-question" dir="auto">{question.trim()}</p>
      {answer?.trim() && <p className="tm-answer" dir="auto">{answer.trim()}</p>}
    </div>
  );
}

export function TrainMonitor({ project }: { project: Project }) {
  const m = project.metrics;
  const live = project.status === 'training';
  const last = project.loss[project.loss.length - 1];
  const percent = project.total ? Math.min(100, (100 * project.step) / project.total) : 0;
  const main: Array<[string, string]> = [
    ['خسارة التدريب', last != null ? last.toFixed(4) : '—'],
    ['خسارة التحقق', m?.val_loss != null ? m.val_loss.toFixed(4) : '—'],
    ['الحيرة (Perplexity)', m?.ppl != null ? m.ppl.toFixed(2) : '—'],
    ['السرعة (توكن/ث)', m?.tps ? formatNumber(Math.round(m.tps)) : '—'],
  ];
  const details: Array<[string, string]> = [
    ['الدورة', m?.epoch ? `${m.epoch} / ${m.epochs}` : '—'],
    ['التوكنات المعالجة', m?.tokens ? formatNumber(m.tokens) : '—'],
    ['المنقضي', formatDuration(m?.elapsed)],
    ...(m?.vram ? [['VRAM', `${formatBytes(m.vram)} / ${formatBytes(m.vram_total || 0)}`] as [string, string]] : []),
    ...(m?.ram ? [['RAM', formatBytes(m.ram)] as [string, string]] : []),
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
      <div className="tm-main">
        {main.map(([label, value]) => <div key={label}><span className="tm-label">{label}</span><b dir="ltr">{value}</b></div>)}
      </div>
      <dl className="tm-details">
        {details.map(([label, value]) => <div key={label}><dt>{label}</dt><dd dir="ltr">{value}</dd></div>)}
      </dl>
      {live && m?.sample && <TrainingSample text={m.sample} />}
      {project.loss.length > 1 && (
        <div className="tm-charts">
          <div><span className="tm-label">خسارة التدريب</span><LossChart values={project.loss.slice(-240)} height={120} /></div>
          {(m?.history?.length || 0) > 1 && <div><span className="tm-label">خسارة التحقق</span><LossChart values={m!.history!} height={120} /></div>}
        </div>
      )}
    </div>
  );
}
