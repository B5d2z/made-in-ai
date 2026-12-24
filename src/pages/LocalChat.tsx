import { Logo } from '../components/Brand';
import { Hardware } from '../components/Hardware';
import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Download, FolderOpen, Plus, Power, SlidersHorizontal } from 'lucide-react';
import { Button, Field, Modal, Select, Slider, Spinner } from '../components/ui';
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
  const [panel, setPanel] = useState<'' | 'models' | 'settings'>('');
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

  const install = (run: () => void) => () => { setPanel(''); run(); };
  const composer = (
    <div className="lc-composer">
      {image && <button type="button" className="lc-chip" onClick={() => setImage('')}>× {title(image)}</button>}
      <textarea dir="auto" rows={2} disabled={!active || !!busy} value={draft}
        placeholder={active ? 'اكتب رسالتك…' : 'اختر نموذجاً أولاً'}
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void send();
          }
        }} />
      <div className="lc-tools">
        <button type="button" className="lc-round" aria-label="إرفاق صورة" title="إرفاق صورة" disabled={!active || !!busy} onClick={async () => {
          const [file] = await api.pickFiles(['jpg','jpeg','png','webp']);
          if (file) setImage(file);
        }}><Plus size={18} /></button>
        <button type="button" className="lc-pill" onClick={() => setPanel('settings')}><SlidersHorizontal size={15} />إعدادات التوليد</button>
        <span className="lc-space" />
        <div className="lc-model">
        <Select aria-label="النماذج المنزّلة" value={active} disabled={!!busy} onChange={e => e.target.value === 'add' ? setPanel('models') : void load(e.target.value)}>
          <option value="" disabled>اختر نموذجاً</option>
          {ollama.map(m => <option key={m} value={'ollama:' + m}>{m} · Ollama</option>)}
          {active && !active.startsWith('ollama:') && !models.some(m => m.path === active) && <option value={active}>{title(active)}</option>}
          {models.map(m => <option value={m.path} key={m.path}>{title(m.path)} · {formatBytes(m.size)}</option>)}
          <option value="add">إضافة نموذج…</option>
        </Select>
        </div>
        <button type="button" className="lc-send" aria-label="إرسال" title="إرسال" disabled={!active || !!busy || !draft.trim()} onClick={() => void send()}><ArrowUp size={18} /></button>
      </div>
    </div>
  );
  const empty = !messages.length && !busy;

  return (
    <div className={'page-inner local-chat' + (empty ? ' lc-empty' : '')}>
      <div className="lc-bar">
        <strong>دردشة محلية</strong>
        <span className="lc-space" />
        {active && <button type="button" className="lc-pill" disabled={!!busy} onClick={() => void load('')}><Power size={15} />إيقاف النموذج</button>}
        {!!messages.length && <button type="button" className="lc-pill" disabled={!!busy} onClick={() => { setMessages([]); setError(''); setDraft(''); }}><Plus size={15} />محادثة جديدة</button>}
        <button type="button" className="lc-pill" disabled={!!busy} onClick={() => setPanel('models')}><Download size={15} />إضافة نموذج</button>
      </div>
      <div ref={log} role="log" className="lc-log">
        {empty ? (
          <div className="lc-welcome">
            <Logo size={56} />
            <h1>كيف أقدر أساعدك؟</h1>
            <p>{active ? title(active) : 'اختر نموذجاً من القائمة أسفل المربع، أو أضف واحداً.'}</p>
          </div>
        ) : messages.map((message, index) => (
          <div key={index} className={'local-turn ' + message.role}>
            <small>{message.role === 'user' ? 'أنت' : title(active)}</small>
            <p dir="auto">{message.content}</p>
          </div>
        ))}
        {busy && <div className="profile-actions lc-busy"><Spinner size={16} /> {busy}</div>}
      </div>
      <div className="lc-dock">
        {error && <div className="alert alert-danger" role="alert">{error}</div>}
        {composer}
      </div>
      <Modal open={panel === 'models'} title="إضافة نموذج" icon={Download} width={460} onClose={() => setPanel('')}>
        <div className="lc-options">
          <Button variant="primary" onClick={install(() => open({ mode: 'chat', title: 'تثبيت نموذج من Hugging Face', onPick: path => { void refresh(); void load(path); } }))}>Hugging Face</Button>
          <Button icon={FolderOpen} onClick={install(() => void folder())}>مجلد محلي</Button>
          <Button onClick={install(() => void gguf())}>GGUF · Ollama</Button>
          <Button onClick={install(() => open({ mode: 'gguf', title: 'GGUF · Hugging Face', onPick: file => void gguf(file) }))}>تنزيل GGUF</Button>
          <Button onClick={install(() => open({ mode: 'vision', title: 'نماذج الرؤية', onPick: path => { void refresh(); void load(path); } }))}>نماذج الرؤية</Button>
        </div>
      </Modal>
      <Modal open={panel === 'settings'} title="إعدادات التوليد" icon={SlidersHorizontal} width={460} onClose={() => setPanel('')}>
        <Field label="طول السياق (Context)" hint="يُطبّق حد النموذج إذا كان أقل من القيمة المختارة.">
          <Select value={ctx} onChange={e => { const v = Number(e.target.value); setCtx(v); setMax(Math.min(max, v / 2)); }}>
            {[512,1024,2048,4096,8192,16384,32768].map(n => <option key={n} value={n}>{n}</option>)}
          </Select>
        </Field>
        <Slider label="طول الرد" min={16} max={Math.min(ctx / 2, 4096)} step={16} value={max} onChange={setMax} />
        <Slider label="درجة العشوائية" min={0} max={2} step={0.1} value={temperature} onChange={setTemperature} />
        <Hardware />
      </Modal>
    </div>
  );
}
