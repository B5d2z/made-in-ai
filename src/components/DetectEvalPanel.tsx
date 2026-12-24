import { useState } from 'react';
import { Download, ScanSearch, Upload } from 'lucide-react';
import type { Project } from '../shared/types';
import { api } from '../services/bridge';
import { errorMessage } from '../shared/utils';
import { toast } from '../store/useUiStore';
import { Button, Card, CardHead, Field, Input, Tag } from './ui';

type Detection = { name: string; score: number; x1: number; y1: number; x2: number; y2: number };

export function DetectEvalPanel({ project }: { project: Project }) {
  const [preview, setPreview] = useState('');
  const [dets, setDets] = useState<Detection[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [elapsed, setElapsed] = useState<number | null>(null);
  const [conf, setConf] = useState(Number(project.cfg.conf ?? 0.25));
  const [iou, setIou] = useState(Number(project.cfg.iou ?? 0.45));
  const [busy, setBusy] = useState(false);
  const report = project.ev as Project['ev'] & { map50?: number; map50_95?: number; iou?: number };

  const runImage = async (file: string) => {
    if (!project.out) return;
    setBusy(true);
    try {
      const dataUrl = await api.studio<string>('readImageDataUrl', { file });
      setPreview(dataUrl);
      const result = await api.studio<{ detections: Detection[]; counts: Record<string, number>; elapsed: number }>('predictDetect', {
        dir: project.out, file, conf, iou,
      });
      setDets(result.detections || []);
      setCounts(result.counts || {});
      setElapsed(result.elapsed);
    } catch (err) {
      toast('تعذّر اختبار نموذج الاكتشاف: ' + errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHead title="تقييم واختبار اكتشاف العناصر" icon={ScanSearch} hint="المقاييس محسوبة من محرك التدريب الفعلي" />
      {report && (report.map50 != null || report.accuracy != null) && (
        <div className="metric-strip four">
          <div><small>mAP50</small><b dir="ltr">{Number(report.map50 ?? 0).toFixed(3)}</b></div>
          <div><small>mAP50-95</small><b dir="ltr">{Number(report.map50_95 ?? 0).toFixed(3)}</b></div>
          <div><small>Precision / Recall</small><b dir="ltr">{Number(report.precision ?? 0).toFixed(3)} / {Number(report.recall ?? 0).toFixed(3)}</b></div>
          <div><small>F1 / IoU</small><b dir="ltr">{Number(report.f1 ?? 0).toFixed(3)} / {Number(report.iou ?? 0).toFixed(3)}</b></div>
        </div>
      )}
      <div className="two-col">
        <Field label="حد الثقة"><Input type="number" min={0.05} max={0.95} step={0.05} value={conf} onChange={(e) => setConf(Number(e.target.value) || 0.25)} /></Field>
        <Field label="IoU / NMS"><Input type="number" min={0.1} max={0.9} step={0.05} value={iou} onChange={(e) => setIou(Number(e.target.value) || 0.45)} /></Field>
      </div>
      <div className="row-actions">
        <Button icon={Upload} loading={busy} onClick={async () => {
          const files = await api.pickFiles(['png', 'jpg', 'jpeg', 'webp', 'bmp']);
          if (files[0]) await runImage(files[0]);
        }}>اختبار صورة</Button>
        <Button icon={Upload} loading={busy} onClick={async () => {
          const files = await api.pickFiles(['mp4', 'webm', 'avi', 'mov']);
          const file = files[0];
          if (!file || !project.out) return;
          setBusy(true);
          try {
            const result = await api.studio<{ frames: Array<{ detections: Detection[] }>; count: number }>('predictDetectVideo', { dir: project.out, file, conf, iou });
            const last = result.frames[result.frames.length - 1];
            setDets(last?.detections || []);
            toast(`تم تحليل ${result.count} إطاراً من الفيديو.`, 'success');
          } catch (err) {
            toast('تعذّر اختبار الفيديو: ' + errorMessage(err), 'error');
          } finally {
            setBusy(false);
          }
        }}>اختبار فيديو</Button>
        <Button icon={Download} onClick={async () => {
          if (!project.out) return;
          const dest = await api.pickDir();
          if (!dest) return;
          try {
            await api.studio('exportDetect', { dir: project.out, dest: dest + '/detector.pt2', format: 'torchscript' });
            toast('تم تصدير النموذج.', 'success');
          } catch (err) {
            toast('تعذّر التصدير: ' + errorMessage(err), 'error');
          }
        }}>تصدير</Button>
      </div>
      {preview && (
        <div className="detect-preview">
          <img src={preview} alt="" />
          <ul>
            {dets.map((det, i) => <li key={i}>{det.name} · {(det.score * 100).toFixed(1)}%</li>)}
          </ul>
        </div>
      )}
      <div className="row-actions">
        {Object.entries(counts).map(([name, count]) => <Tag key={name}>{name}: {count}</Tag>)}
        {elapsed != null && <Tag tone="info">{(elapsed * 1000).toFixed(0)} ms</Tag>}
      </div>
    </Card>
  );
}
