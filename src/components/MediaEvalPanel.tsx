import { useEffect, useRef, useState } from 'react';
import { AudioLines, BarChart3, CheckCircle2, Image as ImageIcon, Mic, Square, Upload } from 'lucide-react';
import type { ClassificationEvalReport, Project } from '../shared/types';
import { cx, errorMessage } from '../shared/utils';
import { api } from '../services/bridge';
import { encodeMonoWavBase64 } from '../services/training';
import { toast } from '../store/useUiStore';
import { Button, Card, CardHead, Tag } from './ui';

function formatPct(v?: number): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return (v * 100).toFixed(1) + '%';
}

export function MediaEvalPanel({ project }: { project: Project }) {
  const isImage = project.method === 'image';
  const isAudio = project.method === 'audio';

  const [report, setReport] = useState<ClassificationEvalReport | null>(null);
  const [scores, setScores] = useState<Array<[string, number]>>([]);
  const [busy, setBusy] = useState(false);
  const [previewImg, setPreviewImg] = useState<string>('');
  const [previewAudio, setPreviewAudio] = useState<string>('');
  const [testedName, setTestedName] = useState<string>('');

  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const recTimerRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const chunksRef = useRef<Float32Array[]>([]);

  useEffect(() => {
    if (project.ev && project.ev.accuracy != null && Array.isArray(project.ev.confusion_matrix) && Array.isArray(project.ev.labels)) {
      setReport({
        accuracy: project.ev.accuracy,
        precision: project.ev.precision ?? 0,
        recall: project.ev.recall ?? 0,
        f1: project.ev.f1 ?? 0,
        per_class: project.ev.per_class || [],
        confusion_matrix: project.ev.confusion_matrix,
        labels: project.ev.labels,
      });
      return;
    }
    if (!project.out) return;
    let active = true;
    void api.studio<ClassificationEvalReport | null>('readEvalReport', { dir: project.out })
      .then((res) => { if (active && res && Array.isArray(res.confusion_matrix) && Array.isArray(res.labels)) setReport(res); })
      .catch(() => {});
    return () => { active = false; };
  }, [project.out, project.ev]);

  useEffect(() => () => {
    if (recTimerRef.current) window.clearInterval(recTimerRef.current);
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    void audioCtxRef.current?.close();
  }, []);

  if (!isImage && !isAudio) return null;

  const testFile = async () => {
    if (busy || !project.out) return;
    setBusy(true);
    try {
      const exts = isImage ? ['jpg', 'jpeg', 'png', 'bmp', 'webp'] : ['wav', 'flac', 'ogg', 'mp3', 'm4a'];
      const [input] = await api.pickFiles(exts);
      if (!input) return;
      setTestedName(input.split(/[\\/]/).pop() || input);
      if (isImage) {
        try {
          const url = await api.studio<string>('readImageDataUrl', { file: input });
          setPreviewImg(url);
        } catch {
          setPreviewImg('');
        }
      } else {
        try {
          const info = await api.studio<{ audioUrl: string }>('inspectAudioSample', {
            file: input,
            sampleRate: project.cfg.sample_rate || 16000,
            channels: project.cfg.channels || 1,
            maxSeconds: project.cfg.max_duration || project.cfg.seconds || 4,
          });
          setPreviewAudio(info.audioUrl);
        } catch {
          setPreviewAudio('');
        }
      }
      const res = await api.studio<Array<[string, number]>>('predict', { dir: project.out, input });
      setScores(res);
    } catch (err) {
      toast('تعذّر اختبار الملف: ' + errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const startMic = async () => {
    if (recording || busy || !project.out) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      toast('الميكروفون غير متاح في هذه البيئة.', 'error');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = new AudioContext({ sampleRate: project.cfg.sample_rate || 16000 });
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      chunksRef.current = [];
      processor.onaudioprocess = (ev) => {
        chunksRef.current.push(new Float32Array(ev.inputBuffer.getChannelData(0)));
      };
      source.connect(processor);
      processor.connect(ctx.destination);
      streamRef.current = stream;
      audioCtxRef.current = ctx;
      setRecSeconds(0);
      setRecording(true);
      recTimerRef.current = window.setInterval(() => setRecSeconds((s) => s + 1), 1000);
    } catch (err) {
      toast('تعذّر الوصول للميكروفون: ' + errorMessage(err), 'error');
    }
  };

  const stopMicAndTest = async () => {
    if (!recording || !project.out) return;
    setRecording(false);
    if (recTimerRef.current) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    const sr = audioCtxRef.current?.sampleRate || 16000;
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    await audioCtxRef.current?.close();
    audioCtxRef.current = null;

    const totalLen = chunksRef.current.reduce((acc, c) => acc + c.length, 0);
    if (!totalLen) {
      toast('لم يتم التقاط صوت كافٍ.', 'info');
      return;
    }
    const merged = new Float32Array(totalLen);
    let pos = 0;
    for (const c of chunksRef.current) {
      merged.set(c, pos);
      pos += c.length;
    }
    const wavUrl = encodeMonoWavBase64(merged, sr);
    setPreviewAudio(wavUrl);
    setTestedName('تسجيل ميكروفون (' + (totalLen / sr).toFixed(1) + 'ث)');
    setBusy(true);
    try {
      const res = await api.studio<Array<[string, number]>>('predictAudioB64', {
        dir: project.out,
        wavBase64: wavUrl,
      });
      setScores(res);
    } catch (err) {
      toast('تعذّر تصنيف التسجيل الصوتي: ' + errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const maxCell = report && Array.isArray(report.confusion_matrix) ? Math.max(1, ...report.confusion_matrix.flat()) : 1;

  if (!isImage && !isAudio) return null;

  return (
    <div className="studio-stack">
      {report && (
        <Card>
          <CardHead
            title={isImage ? 'تقييم نموذج الصور' : 'تقييم نموذج الصوت'}
            icon={BarChart3}
            actions={<Tag tone="info">{report.labels.length + ' فئات'}</Tag>}
          />
          <div className="media-summary-grid">
            <div className="media-stat-box">
              <small>Accuracy</small>
              <strong dir="ltr">{formatPct(report.accuracy)}</strong>
              <span>الدقة الكلية</span>
            </div>
            <div className="media-stat-box">
              <small>Precision</small>
              <strong dir="ltr">{formatPct(report.precision)}</strong>
              <span>دقة التنبؤ</span>
            </div>
            <div className="media-stat-box">
              <small>Recall</small>
              <strong dir="ltr">{formatPct(report.recall)}</strong>
              <span>الاستدعاء</span>
            </div>
            <div className="media-stat-box">
              <small>F1 Score</small>
              <strong dir="ltr">{formatPct(report.f1)}</strong>
              <span>المتوسط التوافقي</span>
            </div>
          </div>

          {report.confusion_matrix.length > 0 && (
            <div className="cm-block">
              <div className="cm-title">مصفوفة الالتباس (Confusion Matrix)</div>
              <div className="cm-scroll">
                <table className="cm-table">
                  <thead>
                    <tr>
                      <th>الحقيقي / المتوقع</th>
                      {report.labels.map((lbl) => <th key={lbl}>{lbl}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {report.confusion_matrix.map((row, rIdx) => (
                      <tr key={report.labels[rIdx] || rIdx}>
                        <th>{report.labels[rIdx] || rIdx}</th>
                        {row.map((val, cIdx) => {
                          const alpha = Math.max(0.06, (val / maxCell) * 0.65);
                          const isDiag = rIdx === cIdx;
                          return (
                            <td
                              key={cIdx}
                              className={cx('mono', isDiag && 'diag')}
                              style={{ background: isDiag ? 'rgba(99, 102, 241, ' + alpha + ')' : val > 0 ? 'rgba(239, 68, 68, ' + (alpha * 0.7) + ')' : undefined }}
                            >
                              {val}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {report.per_class.length > 0 && (
            <div className="cm-block">
              <div className="cm-title">التفصيل حسب الفئة</div>
              <div className="cm-scroll">
                <table className="cm-table">
                  <thead>
                    <tr>
                      <th>الفئة</th>
                      <th>Precision</th>
                      <th>Recall</th>
                      <th>F1</th>
                      <th>العينات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.per_class.map((row) => (
                      <tr key={row.label}>
                        <th>{row.label}</th>
                        <td className="mono">{formatPct(row.precision)}</td>
                        <td className="mono">{formatPct(row.recall)}</td>
                        <td className="mono">{formatPct(row.f1)}</td>
                        <td className="mono">{row.support}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </Card>
      )}

      {project.out && (
        <Card>
          <CardHead
            title={isImage ? 'اختبار النموذج برفع صورة' : 'اختبار النموذج الصوتي'}
            icon={isImage ? ImageIcon : AudioLines}
          />
          <div className="row-actions">
            <Button icon={Upload} loading={busy} onClick={() => void testFile()}>
              {isImage ? 'رفع صورة للاختبار' : 'رفع ملف صوتي للاختبار'}
            </Button>
            {isAudio && (
              recording ? (
                <Button variant="danger" icon={Square} onClick={() => void stopMicAndTest()}>
                  {'إيقاف واختبار (' + recSeconds + 'ث)'}
                </Button>
              ) : (
                <Button variant="soft" icon={Mic} disabled={busy} onClick={() => void startMic()}>
                  تسجيل من الميكروفون
                </Button>
              )
            )}
          </div>

          {testedName && <div className="hint ltr" dir="ltr">{testedName}</div>}

          {isImage && previewImg && (
            <div className="test-image-wrap">
              <img src={previewImg} alt={testedName} />
            </div>
          )}

          {isAudio && previewAudio && (
            <audio controls src={previewAudio} className="audio-player" />
          )}

          {scores.length > 0 && (
            <div className="conf-list">
              {scores.slice(0, 6).map(([label, score], idx) => {
                const pct = Math.max(0, Math.min(100, score * 100));
                return (
                  <div key={label} className={cx('conf-row', idx === 0 && 'top')}>
                    <span className="conf-label">
                      {idx === 0 && <CheckCircle2 size={14} />}
                      {label}
                    </span>
                    <span className="conf-bar-wrap">
                      <span className="conf-bar-fill" style={{ width: pct.toFixed(1) + '%' }} />
                    </span>
                    <span className="conf-pct mono" dir="ltr">{pct.toFixed(1) + '%'}</span>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}