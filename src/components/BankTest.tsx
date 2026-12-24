import { useEffect, useRef, useState } from 'react';
import { FlaskConical } from 'lucide-react';
import { api } from '../services/bridge';
import { problem, runJob, useLibrary } from '../services/datasets';
import type { DatasetRow, Project } from '../shared/types';
import { toast } from '../store/useUiStore';
import { Button, Card, CardHead, Field, Input, Select } from './ui';

type Answer = { question: string; reply: string; reference?: string };

export function BankTest({ project }: { project: Project }) {
  const { items, refresh } = useLibrary();
  const [bank, setBank] = useState('');
  const [count, setCount] = useState(5);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [busy, setBusy] = useState(false);
  const stop = useRef(false);
  useEffect(() => { void refresh(); return () => { stop.current = true; }; }, [refresh]);
  const banks = items.filter((item) => item.kind === 'test');
  if (!banks.length) {
    return (
      <Card className="studio-stack">
        <CardHead title="اختبار ببنك أسئلة مستقل" icon={FlaskConical} />
        <p className="hint">لا يوجد بنك اختبار بعد. أضف بنك أسئلة من صفحة مجموعات البيانات ثم عد لاختبار النموذج هنا.</p>
      </Card>
    );
  }

  const run = async () => {
    stop.current = false;
    setBusy(true);
    setAnswers([]);
    try {
      const sample = await runJob<{ items: DatasetRow[] }>('sample', { id: bank, count: Math.max(1, Math.min(100, count)) });
      for (const { record } of sample.items) {
        if (stop.current || !project.out) break;
        const reply = await api.chatGen({ text: record.question, system: project.cfg.system, dir: project.out, max: 192, temperature: 0 });
        setAnswers((list) => [...list, { question: record.question, reply, reference: record.answer }]);
      }
    } catch (error) { toast(problem(error), 'error'); }
    finally { setBusy(false); }
  };
  return (
    <Card className="studio-stack">
      <CardHead title="اختبار ببنك أسئلة مستقل" icon={FlaskConical} />
      <div className="two-col">
        <Field label="بنك اختبار">
          <Select value={bank} onChange={(e) => setBank(e.target.value)}>
            <option value="">—</option>
            {banks.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </Select>
        </Field>
        <Field label="عدد الأسئلة"><Input type="number" min={1} max={100} value={count} onChange={(e) => setCount(Number(e.target.value))} /></Field>
      </div>
      <div className="row-actions">
        <Button loading={busy} disabled={!bank} onClick={() => void run()}>بدء الاختبار</Button>
        {busy && <Button onClick={() => { stop.current = true; }}>إيقاف</Button>}
      </div>
      {answers.map((item, i) => (
        <div className="studio-answer" key={i}>
          <strong dir="auto">{item.question}</strong>
          <p dir="auto">{item.reply}</p>
          {item.reference && <p className="hint" dir="auto">{`الإجابة المرجعية: ${item.reference}`}</p>}
        </div>
      ))}
    </Card>
  );
}
