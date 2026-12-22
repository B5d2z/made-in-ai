import { Hardware } from '../components/Hardware';
import { useEffect, useRef, useState } from 'react';
import { ImagePlus, ArrowUp, Bot, Download, FolderOpen, HardDrive, Plus, Power, SlidersHorizontal } from 'lucide-react';
import { Button, Card, Field, Select, Slider, Spinner, Textarea } from '../components/ui';
import { api } from '../services/bridge';
import { errorMessage, formatBytes } from '../shared/utils';
import type { LibraryItem, LlmChatPayload } from '../shared/types';
import { useUiStore } from '../store/useUiStore';

const title = (path: string) => path.split(/[\\/]/).pop()?.replace('--', '/') || path;

export function LocalChat() {
  const open = useUiStore(state => state.openHfPicker);
  const [models, setModels] = useState<LibraryItem[]>([]);
  const [active, setActive] = useState('');
  const liveModel = useRef('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [ollama, setOllama] = useState<string[]>([]);
  const [image, setImage] = useState('');
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState<LlmChatPayload['messages']>([]);
  const [ctx, setCtx] = useState(4096);
  const [max, setMax] = useState(256);
  const [temperature, setTemperature] = useState(0.7);
  const log = useRef<HTMLDivElement>(null);
  const refresh = async () => {
    try {
      const data = await api.libList();
      setModels(data.sections.find(section => section.name === 'Downloads')?.items.filter(item => !/gguf/i.test(item.name)) ?? []);
    } catch (e) { setError(errorMessage(e)); }
  };
  useEffect(() => {
    void refresh();
    if (api.studio) void api.studio<string[]>('models').then(setOllama).catch(() => {});
    return () => {
      if (liveModel.current.startsWith('ollama:')) void api.studio('ollama', { model: liveModel.current.slice(7), unload: true }).catch(() => {});
      void api.chatUnload().catch(() => {});
    };
  }, []);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages, busy]);

  const load = async (path: string) => {
    if (busy) return;
    setError('');
    setBusy('جارٍ تحميل النموذج…');
    try {
      if (active.startsWith('ollama:')) await api.studio('ollama', { model: active.slice(7), unload: true }).catch(() => {});
      if (path && !path.startsWith('ollama:')) await api.chatLoad(path, true);
      else await api.chatUnload();
      setImage('');
      liveModel.current = path;
      setActive(path);
      setMessages([]);
      setDraft('');
    } catch (e) {
      setActive('');
      setMessages([]);
      setError(errorMessage(e));
    } finally { setBusy(''); }
  };
  const gguf = async (downloaded?: string) => {
    try {
      const source = downloaded || (await api.pickFiles(['gguf']))[0];
      if (!source) return;
      setBusy('جارٍ الاستيراد إلى Ollama…');
      const model = await api.studio<string>('importModel', { source });
      setOllama(list => [...list,model]);
      await load('ollama:' + model);
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(''); }
  };
  const folder = async () => {
    try {
      const path = await api.pickDir();
      if (path) await load(path);
    } catch (e) { setError(errorMessage(e)); }
  };
  const send = async () => {
    const text = draft.trim();
    if (!active || busy || !text) return;
    setDraft('');
    setError('');
    setBusy('جارٍ كتابة الرد…');
    const turn = [...messages, { role: 'user' as const, content: text }];
    setMessages(turn);
    try {
      const request = { history: messages.slice(-40), text, ctx, max, temperature, image };
      const reply = active.startsWith('ollama:')
        ? await api.studio<string>('ollama', { ...request, model: active.slice(7) })
        : await api.chatGen({ ...request, dir: active, raw: true });
      setImage('');
      setMessages([...turn, { role: 'assistant', content: reply || 'أرجع النموذج رداً فارغاً.' }]);
    } catch (e) {
      setMessages(messages);
      setDraft(text);
      setError(errorMessage(e));
    } finally { setBusy(''); }
  };

  return (
    <div className="page-inner local-chat">
      <div className="page-head">
        <div>
          <h1>دردشة محلية</h1>
          <p className="sub">جرّب نموذجاً على جهازك دون تدريب. تبقى المحادثة في هذه الجلسة.</p>
        </div>
        <div className="profile-actions">
          <Button disabled={!!busy} onClick={() => void gguf()}>GGUF · Ollama</Button>
          <Button icon={FolderOpen} disabled={!!busy} onClick={() => void folder()}>مجلد محلي</Button>
          <Button variant="primary" icon={Download} disabled={!!busy} onClick={() => open({
            mode: 'chat', title: 'تثبيت نموذج من Hugging Face',
            onPick: path => { void refresh(); void load(path); },
          })}>Hugging Face</Button>
        </div>
      </div>
      <div className="local-layout">
        <Card className="local-session">
          <div className="block-row">
            <strong dir="auto">{active ? title(active) : 'اختر نموذجاً للبدء'}</strong>
            <Button size="sm" icon={Plus} disabled={!!busy || !messages.length} onClick={() => { setMessages([]); setError(''); setDraft(''); }}>محادثة جديدة</Button>
          </div>
          <div ref={log} role="log" className="local-log">
            {!messages.length && !busy && (
              <div className="local-welcome">
                <Bot size={36} />
                <h2>{active ? 'النموذج جاهز' : 'ابدأ بنموذج جاهز'}</h2>
                <p>{active ? 'اكتب رسالتك لاختبار النموذج.' : 'ثبّت نموذج Chat أو Instruct من Hugging Face أو افتح مجلد Transformers محلياً.'}</p>
              </div>
            )}
            {messages.map((message, index) => (
              <div key={index} className={'local-turn ' + message.role}>
                <small>{message.role === 'user' ? 'أنت' : title(active)}</small>
                <p dir="auto">{message.content}</p>
              </div>
            ))}
            {busy && <div className="profile-actions"><Spinner size={16} /> {busy}</div>}
          </div>
          {error && <div className="alert alert-danger" role="alert">{error}</div>}
          {image && <Button size="sm" onClick={() => setImage('')}>× {title(image)}</Button>}
          <div className="local-input">
            <Button icon={ImagePlus} aria-label="إرفاق صورة" title="إرفاق صورة" disabled={!active || !!busy} onClick={async () => {
              const [file] = await api.pickFiles(['jpg','jpeg','png','webp']);
              if (file) setImage(file);
            }} />
            <Textarea dir="auto" rows={2} disabled={!active || !!busy} value={draft} placeholder="اكتب رسالة…"
              onChange={event => setDraft(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void send();
                }
              }} />
            <Button variant="primary" icon={ArrowUp} disabled={!active || !!busy || !draft.trim()} onClick={() => void send()}>إرسال</Button>
          </div>
        </Card>
        <Card className="local-controls">
          <strong><HardDrive size={16} /> النماذج المنزّلة</strong>
          <Select aria-label="النماذج المنزّلة" value={active} disabled={!!busy} onChange={e => void load(e.target.value)}>
            <option value="" disabled>اختر نموذجاً للبدء</option>
            {ollama.map(m => <option key={m} value={'ollama:' + m}>{m} · Ollama</option>)}
            {active && !active.startsWith('ollama:') && !models.some(m => m.path === active) && <option value={active}>{title(active)}</option>}
            {models.map(m => <option value={m.path} key={m.path}>{title(m.path)} · {formatBytes(m.size)}</option>)}
          </Select>
          <Button size="sm" icon={Power} disabled={!active || !!busy} onClick={() => void load('')}>إيقاف النموذج</Button>
          <div className="profile-actions">
            <Button size="sm" disabled={!!busy} onClick={() => open({ mode:'gguf', title:'GGUF · Hugging Face', onPick: file => void gguf(file) })}>تنزيل GGUF</Button>
            <Button size="sm" disabled={!!busy} onClick={() => open({ mode:'vision', title:'نماذج الرؤية', onPick: path => { void refresh(); void load(path); } })}>نماذج الرؤية</Button>
          </div>
          <Hardware />
          <strong><SlidersHorizontal size={16} /> إعدادات التوليد</strong>
          <Field label="طول السياق (Context)" hint="يُطبّق حد النموذج إذا كان أقل من القيمة المختارة.">
            <Select value={ctx} onChange={e => { const v = Number(e.target.value); setCtx(v); setMax(Math.min(max, v / 2)); }}>
              {[512,1024,2048,4096,8192,16384,32768].map(n => <option key={n} value={n}>{n}</option>)}
            </Select>
          </Field>
          <Slider label="طول الرد" min={16} max={Math.min(ctx / 2, 4096)} step={16} value={max} onChange={setMax} />
          <Slider label="درجة العشوائية" min={0} max={2} step={0.1} value={temperature} onChange={setTemperature} />
        </Card>
      </div>
    </div>
  );
}
