import { useRef, useState } from 'react';
import { Bot } from 'lucide-react';
import { api } from '../services/bridge';
import { runJob, useLibrary, problem } from '../services/datasets';
import type { DatasetMeta, DatasetRow } from '../shared/types';
import { useAppStore } from '../store/useAppStore';
import { toast } from '../store/useUiStore';
import { ProviderModelFields } from './ModelMenu';
import { Button, Field, Input, Modal, Progress, Textarea } from './ui';

const key = (text: string) => text.split(/\s+/).join(' ').trim().toLowerCase();

export function GenerateFromBank({ bank, onClose }: { bank: DatasetMeta; onClose: () => void }) {
  const providers = useAppStore((state) => state.providers);
  const [choice, setChoice] = useState({ providerId: '', model: '' });
  const [count, setCount] = useState(Math.min(bank.rows, 100));
  const [system, setSystem] = useState('أجب عن السؤال بدقة ووضوح.');
  const [done, setDone] = useState<number | null>(null);
  const stop = useRef(false);

  const start = async () => {
    stop.current = false;
    setDone(0);
    const records: Array<{ prompt: string; response: string }> = [];
    try {
      const tests = new Set<string>();
      for (const test of useLibrary.getState().items.filter((d) => d.kind === 'test')) {
        for (let cursor: number | null = 0; cursor !== null;) {
          const page: { items: DatasetRow[]; next: number | null } = await runJob('page', { id: test.id, cursor, limit: 100 });
          page.items.forEach((item) => tests.add(key(item.record.question || '')));
          cursor = page.next;
        }
      }
      const { items } = await runJob<{ items: DatasetRow[] }>('sample', { id: bank.id, count });
      for (const [index, item] of items.entries()) {
        if (stop.current) break;
        const question = item.record.question;
        if (!tests.has(key(question))) {
          const answer = (await api.llmChat({
            provider: choice.providerId, model: choice.model, url: providers[choice.providerId]?.baseUrl,
            system, messages: [{ role: 'user', content: question }], max: 1024, temperature: 0.5,
          })).trim();
          if (answer) records.push({ prompt: question, response: answer });
        }
        setDone(index + 1);
      }
    } catch (error) { toast(problem(error), 'error'); }
    if (records.length) {
      try {
        await runJob('create', { kind: 'train', name: `${bank.name} — إجابات`, records, source: 'ai', origin: choice.model });
        await useLibrary.getState().refresh();
        toast('حُفظت بيانات التدريب في المكتبة.', 'success');
        onClose();
      } catch (error) { toast(problem(error), 'error'); }
    }
    setDone(null);
  };
  const running = done !== null;
  return (
    <Modal open title="توليد بيانات تدريب من البنك" icon={Bot} onClose={() => { stop.current = true; onClose(); }} footer={<>
      {running && <Button onClick={() => { stop.current = true; }}>إيقاف وحفظ المنجز</Button>}
      <Button variant="primary" loading={running} disabled={!choice.providerId || !choice.model || count < 1} onClick={() => void start()}>توليد الإجابات</Button>
    </>}>
      <ProviderModelFields providers={providers} providerId={choice.providerId} model={choice.model} onChange={(providerId, model) => setChoice({ providerId, model })} />
      <Field label="عدد الأسئلة (تُختار عشوائياً)" hint={`في البنك ${bank.rows} سؤالاً · الحد 5000 في المرة`}>
        <Input type="number" min={1} max={Math.min(bank.rows, 5000)} value={count} onChange={(e) => setCount(Number(e.target.value))} />
      </Field>
      <Field label="توجيه النموذج"><Textarea rows={2} dir="auto" value={system} onChange={(e) => setSystem(e.target.value)} /></Field>
      {running && <><Progress value={(100 * done) / Math.max(1, Math.min(count, bank.rows))} /><span className="hint">{`${done} / ${Math.min(count, bank.rows)}`}</span></>}
    </Modal>
  );
}
