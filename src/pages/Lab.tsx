import { useState } from 'react';
import { FlaskConical, FolderOpen } from 'lucide-react';
import { Button, Card, CardHead, Field, Input } from '../components/ui';
import {ArchitectureEditor} from '../components/ArchitectureEditor';
import type {Config} from '../services/architecture';
import { api } from '../services/bridge';
import { getLocale } from '../i18n';
import { errorMessage } from '../shared/utils';
import { toast } from '../store/useUiStore';

export function Lab() {
  const [cfg,setCfg]=useState<Config>({layers:6,hidden:256,heads:4,ctx:256,batch:8,encoding:'bpe'});
  const [source, setSource] = useState('');
  const [vocabSize, setVocabSize] = useState(2000);
  const [sample, setSample] = useState(getLocale() === 'en' ? 'Hello MADE IN AI' : 'مرحبا MADE IN AI');
  const [report, setReport] = useState<{ compressionRatio:number;comparison:Record<string,{tokens:number;seconds:number}>;vocab_size: number; texts: number; tokens: string[]; path: string } | null>(null);
  const [encoded, setEncoded] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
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
        <ArchitectureEditor cfg={cfg} patch={p=>setCfg(x=>({...x,...p}))}/>
      </Card>
      <Card>
        <CardHead title="مختبر المُرمِّز" icon={FlaskConical} hint="BPE محلي" />
        <Field label="مصدر النصوص" hint="ملف أو مجلد يحتوي TXT أو JSONL. يحتاج المُرمِّز نصين على الأقل.">
          <div className="block-row">
            <Input dir="ltr" className="mono" value={source} onChange={(e) => setSource(e.target.value)} />
            <Button icon={FolderOpen} onClick={async () => { const dir = await api.pickDir(); if (dir) setSource(dir); }}>مجلد</Button>
          </div>
        </Field>
        <Field label="حجم المفردات"><Input type="number" min={256} value={vocabSize} onChange={(e) => setVocabSize(Number(e.target.value) || 2000)} /></Field>
        <p className="hint">الحد الأدنى: نصّان غير فارغين على الأقل. الملفات الصغيرة جداً لا تكفي لتدريب المُرمِّز.</p>
        <div className="lab-train-action">
        <Button variant="primary" loading={busy} onClick={async () => {
          if (!source) { toast('اختر مصدر النصوص أولاً.', 'info'); return; }
          setBusy(true);
          try {
            const dest = await api.pickDir();
            if (!dest) return;
            const result = await api.studio<{ compressionRatio:number;comparison:Record<string,{tokens:number;seconds:number}>;vocab_size: number; texts: number; tokens: string[]; path: string }>('trainTokenizer', { source, dest, vocabSize, minFrequency: 2 });
            setReport(result);
            setCfg(x=>({...x,encoding:"bpe",vocabSize:result.vocab_size,tokenizerPath:result.path}));
            toast('اكتمل تدريب المُرمِّز.', 'success');
          } catch (err) {
            toast('تعذّر تدريب المُرمِّز: ' + errorMessage(err), 'error');
          } finally {
            setBusy(false);
          }
        }}>تدريب المُرمِّز</Button>
        </div>
        {report && <p className="hint">المفردات: {report.vocab_size} · النصوص: {report.texts} · {report.compressionRatio.toFixed(2)} bytes/token</p>}
        {report&&Object.entries(report.comparison).map(([name,row])=><p dir="ltr" className="hint" key={name}>{name} · {row.tokens} tokens · {(row.seconds*1000).toFixed(2)} ms</p>)}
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
