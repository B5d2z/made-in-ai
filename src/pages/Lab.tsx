import { useMemo, useState } from 'react';
import { FlaskConical, FolderOpen } from 'lucide-react';
import { Button, Card, CardHead, Field, Input } from '../components/ui';
import { estimateScratch } from '../services/training';
import { api } from '../services/bridge';
import { getLocale } from '../i18n';
import { errorMessage } from '../shared/utils';
import { toast } from '../store/useUiStore';

export function Lab() {
  const [layers, setLayers] = useState(6);
  const [hidden, setHidden] = useState(256);
  const [heads, setHeads] = useState(4);
  const [ctx, setCtx] = useState(256);
  const [batch, setBatch] = useState(8);
  const [source, setSource] = useState('');
  const [vocabSize, setVocabSize] = useState(2000);
  const [sample, setSample] = useState(getLocale() === 'en' ? 'Hello MADE IN AI' : 'مرحبا MADE IN AI');
  const [report, setReport] = useState<{ vocab_size: number; texts: number; tokens: string[]; path: string } | null>(null);
  const [encoded, setEncoded] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const estimate = useMemo(() => estimateScratch(layers, hidden, ctx, batch), [layers, hidden, ctx, batch]);
  const autoBatch = Math.max(1, Math.min(32, Math.floor(8 * (256 / Math.max(64, hidden)) * (256 / Math.max(64, ctx)))));

  return (
    <div className="page-inner">
      <div className="page-head">
        <div>
          <h1>مختبر النموذج والمُرمِّز</h1>
          <p className="sub">قدّر معمارية نموذج من الصفر ودرّب مُرمِّز BPE محلياً من ملفاتك دون رفع البيانات.</p>
        </div>
      </div>
      <Card>
        <CardHead title="مختبر المعمارية" icon={FlaskConical} hint="تقدير من الإعدادات" />
        <div className="two-col">
          <Field label="الطبقات"><Input type="number" min={1} max={48} value={layers} onChange={(e) => setLayers(Math.max(1, Number(e.target.value) || 1))} /></Field>
          <Field label="البعد الخفي"><Input type="number" min={32} max={4096} value={hidden} onChange={(e) => setHidden(Math.max(32, Number(e.target.value) || 32))} /></Field>
          <Field label="الرؤوس"><Input type="number" min={1} max={64} value={heads} onChange={(e) => setHeads(Math.max(1, Number(e.target.value) || 1))} /></Field>
          <Field label="طول السياق"><Input type="number" min={64} max={8192} value={ctx} onChange={(e) => setCtx(Math.max(64, Number(e.target.value) || 64))} /></Field>
          <Field label="حجم الدفعة"><Input type="number" min={1} max={64} value={batch} onChange={(e) => setBatch(Math.max(1, Number(e.target.value) || 1))} /></Field>
        </div>
        <div className="metric-strip four">
          <div><small>المعاملات (تقديري)</small><b dir="ltr">{estimate.paramsLabel}</b></div>
          <div><small>الذاكرة التقديرية</small><b dir="ltr">{estimate.memoryGB} GB</b></div>
          <div><small>الدفعة المقترحة</small><b dir="ltr">{autoBatch}</b></div>
          <div><small>الرؤوس</small><b dir="ltr">{heads}</b></div>
        </div>
        <Button size="sm" onClick={() => setBatch(autoBatch)}>استخدام الدفعة المقترحة</Button>
      </Card>
      <Card>
        <CardHead title="مختبر المُرمِّز" icon={FlaskConical} hint="BPE محلي" />
        <Field label="مصدر النصوص" hint="ملف أو مجلد يحتوي TXT أو JSONL. يحتاج المُرمِّز نصين على الأقل.">
          <div className="block-row">
            <Input dir="ltr" className="mono" value={source} onChange={(e) => setSource(e.target.value)} />
            <Button icon={FolderOpen} onClick={async () => { const dir = await api.pickDir(); if (dir) setSource(dir); }}>مجلد</Button>
          </div>
        </Field>
        <Field label="حجم المفردات"><Input type="number" min={100} max={64000} value={vocabSize} onChange={(e) => setVocabSize(Number(e.target.value) || 2000)} /></Field>
        <p className="hint">الحد الأدنى: نصّان غير فارغين على الأقل. الملفات الصغيرة جداً لا تكفي لتدريب المُرمِّز.</p>
        <div className="lab-train-action">
        <Button variant="primary" loading={busy} onClick={async () => {
          if (!source) { toast('اختر مصدر النصوص أولاً.', 'info'); return; }
          setBusy(true);
          try {
            const dest = source;
            const result = await api.studio<{ vocab_size: number; texts: number; tokens: string[]; path: string }>('trainTokenizer', { source, dest, vocabSize, minFrequency: 2 });
            setReport(result);
            toast('اكتمل تدريب المُرمِّز.', 'success');
          } catch (err) {
            toast('تعذّر تدريب المُرمِّز: ' + errorMessage(err), 'error');
          } finally {
            setBusy(false);
          }
        }}>تدريب المُرمِّز</Button>
        </div>
        {report && <p className="hint">المفردات: {report.vocab_size} · النصوص: {report.texts}</p>}
        <Field label="نص للترميز">
          <Input value={sample} onChange={(e) => setSample(e.target.value)} />
        </Field>
        <Button disabled={!report} onClick={async () => {
          if (!report) return;
          try {
            const result = await api.studio<{ tokens: string[] }>('encodeTokenizer', { path: report.path, text: sample });
            setEncoded(result.tokens || []);
          } catch (err) {
            toast(errorMessage(err), 'error');
          }
        }}>ترميز النص</Button>
        {encoded.length > 0 && <p className="hint ltr">{encoded.join(' · ')}</p>}
      </Card>
    </div>
  );
}
