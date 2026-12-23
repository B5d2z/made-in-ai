import { useState } from 'react';
import { GraduationCap } from 'lucide-react';
import { formatBytes, formatDuration } from '../services/datasets';
import type { Project } from '../shared/types';
import { formatNumber } from '../shared/utils';
import { useAppStore } from '../store/useAppStore';
import { toast } from '../store/useUiStore';
import { DatasetPicker } from './DatasetPicker';
import { Button, Field, Input, LossChart, Modal, Switch } from './ui';

export function TrainModal({ project, onClose }: { project: Project; onClose: () => void }) {
  const patchProject = useAppStore((state) => state.patchProject);
  const startProject = useAppStore((state) => state.startProject);
  const cfg = project.cfg;
  const [ids, setIds] = useState<string[]>(cfg.datasetIds || []);
  const [previous, setPrevious] = useState(!cfg.skipPrevious);
  const [epochs, setEpochs] = useState(Number(cfg.epochs) || 3);
  const [batch, setBatch] = useState(Number(cfg.batch) || 4);
  const canResume = !!(project.out && project.hasModel);
  const [resume, setResume] = useState(canResume);
  const old = (cfg.data?.length || 0) + (cfg.pairs?.length || 0);

  const start = async () => {
    if (!ids.length && !(previous && old)) { toast('اختر مجموعة بيانات واحدة على الأقل.', 'info'); return; }
    patchProject(project.id, {
      cfg: {
        ...cfg, datasetIds: ids, skipPrevious: !previous,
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
      <DatasetPicker value={ids} onChange={setIds} />
      {old > 0 && <div className="wz-toggle"><Switch checked={previous} onChange={setPrevious} label="بيانات المشروع السابقة" /><span>{`استخدام بيانات المشروع السابقة (${cfg.data?.length || 0} ملف · ${cfg.pairs?.length || 0} زوج)`}</span></div>}
      <div className="two-col">
        <Field label="عدد الدورات" hint="كم مرة يمر النموذج على البيانات كاملة."><Input type="number" min={1} value={epochs} onChange={(e) => setEpochs(Number(e.target.value))} /></Field>
        <Field label="حجم الدفعة" hint="عدد الأمثلة في كل خطوة. قلّله إذا امتلأت الذاكرة."><Input type="number" min={1} value={batch} onChange={(e) => setBatch(Number(e.target.value))} /></Field>
      </div>
      {canResume && <div className="wz-toggle"><Switch checked={resume} onChange={setResume} label="الاستئناف من آخر نقطة حفظ" /><span>الاستئناف من آخر نقطة حفظ (إيقافه يبدأ من جديد ويستبدل النموذج الحالي)</span></div>}
    </Modal>
  );
}

export function TrainMonitor({ project }: { project: Project }) {
  const m = project.metrics;
  const memory = (used?: number, total?: number) => used ? `${formatBytes(used)}${total ? ` / ${formatBytes(total)}` : ''}` : '—';
  const last = project.loss[project.loss.length - 1];
  const cells: Array<[string, string]> = [
    ['خسارة التدريب', last != null ? last.toFixed(4) : '—'],
    ['خسارة التحقق', m?.val_loss != null ? m.val_loss.toFixed(4) : '—'],
    ['الحيرة (Perplexity)', m?.ppl != null ? m.ppl.toFixed(2) : '—'],
    ['الدورة', m?.epoch ? `${m.epoch} / ${m.epochs}` : '—'],
    ['الخطوة', `${project.step} / ${project.total || '—'}`],
    ['التوكنات المعالجة', m?.tokens ? formatNumber(m.tokens) : '—'],
    ['السرعة (توكن/ث)', m?.tps ? formatNumber(Math.round(m.tps)) : '—'],
    ['المنقضي', formatDuration(m?.elapsed)],
    ['المتبقي', formatDuration(m?.eta)],
    ['RAM', memory(m?.ram, m?.ram_total)],
    ['VRAM', memory(m?.vram, m?.vram_total)],
  ];
  return (
    <>
      <div className="metric-strip wz-metrics">
        {cells.map(([label, value]) => <div key={label}><small>{label}</small><b dir="ltr">{value}</b></div>)}
      </div>
      {project.loss.length > 1 && <><span className="hint">خسارة التدريب</span><LossChart values={project.loss.slice(-240)} height={120} /></>}
      {(m?.history?.length || 0) > 1 && <><span className="hint">خسارة التحقق</span><LossChart values={m!.history!} height={100} /></>}
    </>
  );
}
