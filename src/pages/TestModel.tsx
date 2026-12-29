import { canTest, testSucceeded } from '../services/modelTesting';
import { Select } from '../components/Controls';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  BookOpen, CircleAlert, CircleCheck, CirclePlay, Copy, Cpu, FlaskConical, FolderOpen, Info, MessagesSquare, PlusCircle,
  RotateCcw, Send, Sparkles, Trash2,
} from 'lucide-react';
import { Logo } from '../components/Brand';
import { Button, Card, CardHead, EmptyState, KeyValue, LossChart, MethodBadge } from '../components/ui';
import { METHOD_LABEL } from '../shared/catalog';
import type { Project } from '../shared/types';
import { cx, errorMessage, uid } from '../shared/utils';
import { api } from '../services/bridge';
import { useAppStore } from '../store/useAppStore';
import { toast } from '../store/useUiStore';

type TestMessage = {
  id: string;
  role: 'user' | 'assistant' | 'error';
  text: string;
  ts: number;
  note?: string;
};

type LoadState = 'idle' | 'loading' | 'ready' | 'error';

const SUGGESTIONS = [
  'عرّف بنفسك باختصار.',
  'ما أهم شيء تتقنه؟',
  'اشرح لي فكرة معقدة بمثال بسيط.',
  'كيف ترد على عميل غاضب؟',
];

function timeLabel(ts: number): string {
  try { return new Intl.DateTimeFormat('ar', { hour: '2-digit', minute: '2-digit' }).format(new Date(ts)); }
  catch { return ''; }
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch { return false; }
}

export function TestModel() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const projects = useAppStore((state) => state.projects);
  const exportProject = useAppStore((state) => state.exportProject);

  const testable = useMemo(
    () => projects
      .filter(canTest)
      .sort((a, b) => b.updated - a.updated),
    [projects],
  );

  const paramId = searchParams.get('model') || '';
  const project = useMemo(
    () => testable.find((item) => item.id === paramId) || testable.find((item) => item.modelId === paramId) || testable[0] || null,
    [testable, paramId],
  );
  const projectId = project?.id || '';

  useEffect(() => {
    if (project && paramId !== project.id) {
      setSearchParams({ model: project.id }, { replace: true });
    }
  }, [project, paramId, setSearchParams]);

  const [messages, setMessages] = useState<TestMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadState, setLoadState] = useState<LoadState>('idle');
  const [loadError, setLoadError] = useState('');
  const [useRag, setUseRag] = useState(true);

  const bodyRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const loadedRef = useRef<{ projectId: string; out: string } | null>(null);
  const loadSeq = useRef(0);

  useEffect(() => {
    loadedRef.current = null;
    loadSeq.current += 1;
    setMessages([]);
    setDraft('');
    setBusy(false);
    setLoadState('idle');
    setLoadError('');
    setUseRag(true);
  }, [projectId, project?.modelRevision]);

  useEffect(() => {
    const element = bodyRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages, busy, loadState]);

  useEffect(() => {
    const element = taRef.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(140, Math.max(28, element.scrollHeight))}px`;
  }, [draft, projectId]);

  const hasDocs = !!project && project.rag.docs.length > 0;
  const isRagOnly = project?.method === 'none';
  const ragActive = hasDocs && useRag;

  const ensureLoaded = useCallback(async (target: Project): Promise<void> => {
    if (loadedRef.current && loadedRef.current.projectId === target.id && loadedRef.current.out === (target.out || '')) {
      setLoadState('ready');
      return;
    }
    if (!target.out) throw new Error('مجلد النموذج غير متوفر.');
    const seq = ++loadSeq.current;
    setLoadState('loading');
    setLoadError('');
    try {
      await api.chatLoad(target.out);
      if (seq !== loadSeq.current) return;
      loadedRef.current = { projectId: target.id, out: target.out };
      setLoadState('ready');
    } catch (error) {
      if (seq !== loadSeq.current) return;
      loadedRef.current = null;
      setLoadState('error');
      setLoadError(errorMessage(error));
      throw error;
    }
  }, []);

  const send = async (preset?: string) => {
    const target = project;
    if (!target || busy) return;
    const text = (preset ?? draft).trim();
    if (!text) return;
    const now = Date.now();
    const userMessage: TestMessage = { id: uid('t'), role: 'user', text, ts: now };
    const replyId = uid('t');
    setMessages((previous) => [...previous, userMessage, { id: replyId, role: 'assistant', text: '', ts: now + 1 }]);
    setDraft('');
    setBusy(true);
    try {
      if (loadState !== 'ready') {
        try {
          await ensureLoaded(target);
        } catch (error) {
          const message = errorMessage(error);
          setMessages((previous) => previous.map((item) => (
            item.id === replyId
              ? { ...item, role: 'error', text: `تعذّر تحميل النموذج: ${message}` }
              : item
          )));
          return;
        }
      }
      const reply = await api.chatGen({
        dir: target.out || undefined,
        text,
        system: typeof target.cfg.system === 'string' ? target.cfg.system : '',
        docs: ragActive ? target.rag.docs : [],
        k: target.rag.k,
        size: target.rag.size,
        max: 220,
      });
      const state = useAppStore.getState();
      if (testSucceeded(target, state.projects.find(p=>p.id===target.id), reply, ragActive)) {
        state.patchProject(target.id, { testedAt: Date.now() });
      }
      setMessages((previous) => previous.map((item) => (
        item.id === replyId
          ? {
              ...item,
              text: (reply || '').trim() || '(أرجع النموذج رداً فارغاً)',
              note: ragActive ? `استند إلى ${target.rag.docs.length} ملف معرفة` : undefined,
            }
          : item
      )));
    } catch (error) {
      const message = errorMessage(error);
      setMessages((previous) => previous.map((item) => (
        item.id === replyId ? { ...item, role: 'error', text: `تعذّر التوليد: ${message}` } : item
      )));
    } finally {
      setBusy(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  };

  const retry = () => {
    if (!project || busy) return;
    setLoadState('idle');
    setLoadError('');
    void ensureLoaded(project).catch(() => {});
  };

  const clearChat = () => {
    if (busy) return;
    setMessages([]);
  };

  const copyOut = async () => {
    if (!project?.out) return;
    const ok = await copyText(project.out);
    if (ok) toast('تم نسخ مسار النموذج.', 'success'); else toast('تعذّر النسخ إلى الحافظة.', 'error');
  };

  const selectProject = (id: string) => {
    setSearchParams({ model: id });
  };

  if (!project) {
    return (
      <div className="page-inner">
        <div className="page-head">
          <div>
            <h1>اختبار النموذج</h1>
            <p className="sub">حاور النموذج الذي دربته على جهازك وتأكد من جودة إجاباته قبل التصدير.</p>
          </div>
        </div>
        <Card className="fill-card">
          <EmptyState
            icon={FlaskConical}
            title="لا توجد نماذج جاهزة للاختبار بعد"
            text="أكمل تدريب مشروع أولاً (أو أنشئ مشروع RAG مع ملفات معرفة) وسيظهر هنا لتختبره مباشرة."
            action={(
              <div className="row-actions center">
                <Button variant="primary" icon={PlusCircle} onClick={() => navigate('/new')}>إنشاء مشروع جديد</Button>
                <Button onClick={() => navigate('/projects')}>عرض المشاريع</Button>
              </div>
            )}
          />
        </Card>
      </div>
    );
  }

  const lastLoss = project.loss.length ? project.loss[project.loss.length - 1] : null;
  const lostForEval = project.ev ? project.ev.loss : lastLoss;

  return (
    <div className="page-inner test-page">
      <div className="page-head">
        <div>
          <h1>اختبار النموذج</h1>
          <p className="sub">حاور النموذج الذي دربته على جهازك — يعمل محلياً عبر Python/PyTorch دون إرسال رسائلك إلى أي خدمة خارجية.</p>
        </div>
        <div className="head-actions">
          <div className="project-switch">
            <FlaskConical size={15} />
            <Select aria-label="اختيار النموذج" value={project.id} onChange={(event) => selectProject(event.target.value)}>
              {testable.map((item) => (
                <option key={item.id} value={item.id}>{item.name} · {item.modelId} — {METHOD_LABEL[item.method] || item.method}</option>
              ))}
            </Select>
          </div>
          <Button disabled={busy || loadState==='loading'} onClick={async()=>{
            try { await api.chatUnload(); loadedRef.current=null; loadSeq.current++; setLoadState('idle');setLoadError('');toast('تم فك تحميل النموذج','success'); }
            catch(e){toast(errorMessage(e),'error')}
          }}>فك تحميل النموذج</Button>
          <Button variant="ghost" icon={Trash2} onClick={clearChat} disabled={!messages.length || busy}>مسح المحادثة</Button>
        </div>
      </div>

      <div className="test-layout">
        <section className="test-chat card" aria-label="محادثة اختبار النموذج">
          <div className="test-chat-top">
            <div className="test-model-id">
              <span className="chat-top-ico"><FlaskConical size={16} /></span>
              <div>
                <b>{project.name}</b>
                <span>
                  <MethodBadge method={project.method} />
                  {typeof project.cfg.base === 'string' && project.cfg.base ? <em className="ltr">{project.cfg.base}</em> : null}
                </span>
              </div>
            </div>
            <div className="test-chat-controls">
              {hasDocs && (
                <button
                  type="button"
                  className={cx('rag-toggle', useRag && 'on')}
                  onClick={() => setUseRag((value) => !value)}
                  title="إرفاق مقاطع من ملفات المعرفة مع كل سؤال"
                  aria-pressed={useRag}
                >
                  <BookOpen size={14} />
                  <span>ملفات المعرفة ({project.rag.docs.length})</span>
                  <i className="switch-dot" />
                </button>
              )}
              <span className={cx('load-pill', loadState)}>
                {loadState === 'ready' && <><CircleCheck size={13} /> النموذج محمّل</>}
                {loadState === 'loading' && <><span className="mini-spin" /> جارٍ تحميل النموذج…</>}
                {loadState === 'error' && <><CircleAlert size={13} /> تعذّر التحميل</>}
                {loadState === 'idle' && <><Cpu size={13} /> يُحمّل عند أول رسالة</>}
              </span>
            </div>
          </div>

          <div className="test-chat-body" ref={bodyRef}>
            {messages.length === 0 ? (
              <div className="test-welcome">
                <div className="welcome-mark"><Logo size={58} /></div>
                <h2>{`جرّب «${project.name}»`}</h2>
                <p>
                  {isRagOnly
                    ? 'هذا المشروع من نوع RAG فقط: يجيب النموذج الأساسي بالاستناد إلى ملفات معرفتك مباشرة دون تدريب.'
                    : 'اكتب رسالة بالأسفل وسيحاول النموذج المدرَّب الإجابة بأسلوب البيانات التي تعلّم منها. أول رسالة قد تتأخر قليلاً أثناء تحميل الأوزان.'}
                </p>
                <div className="test-suggestions">
                  {SUGGESTIONS.map((suggestion) => (
                    <button key={suggestion} type="button" onClick={() => void send(suggestion)} disabled={busy}>
                      <Sparkles size={13} /> {suggestion}
                    </button>
                  ))}
                </div>
                {ragActive && (
                  <div className="welcome-source">
                    <BookOpen size={14} />
                    <span>سيُرفق مع كل سؤال أفضل <b>{project.rag.k}</b> مقاطع من <b>{project.rag.docs.length}</b> ملف معرفة.</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="messages">
                {messages.map((message) => {
                  if (message.role === 'user') {
                    return (
                      <div className="msg user" key={message.id}>
                        <div className="msg-col">
                          <div className="msg-meta"><time>{timeLabel(message.ts)}</time><b>أنت</b></div>
                          <div className="msg-bubble"><p>{message.text}</p></div>
                        </div>
                      </div>
                    );
                  }
                  if (message.role === 'error') {
                    return (
                      <div className="msg error" key={message.id}>
                        <span className="msg-avatar err"><CircleAlert size={15} /></span>
                        <div className="msg-col">
                          <div className="msg-bubble error-bubble"><p>{message.text}</p></div>
                        </div>
                      </div>
                    );
                  }
                  const streaming = busy && message.text === '';
                  return (
                    <div className="msg assistant" key={message.id}>
                      <span className="msg-avatar"><Logo size={26} /></span>
                      <div className="msg-col">
                        <div className="msg-meta">
                          <b>النموذج</b>
                          <span className="ltr">{project.name}</span>
                          <time>{timeLabel(message.ts)}</time>
                        </div>
                        {streaming ? (
                          <div className="msg-bubble typing"><i /><i /><i /></div>
                        ) : (
                          <div className="msg-bubble"><p>{message.text}</p></div>
                        )}
                        {message.note && !busy && (
                          <div className="msg-saved"><BookOpen size={12} /> {message.note}</div>
                        )}
                      </div>
                    </div>
                  );
                })}
                {busy && loadState === 'loading' && (
                  <div className="test-loading-note"><span className="mini-spin" /> جارٍ تحميل أوزان النموذج وتجهيزه للتوليد…</div>
                )}
              </div>
            )}
          </div>

          {loadState === 'error' && loadError && (
            <div className="alert alert-danger test-load-error">
              <CircleAlert size={15} />
              <span>تعذّر تحميل النموذج: {loadError}</span>
              <Button size="sm" icon={RotateCcw} onClick={retry}>إعادة المحاولة</Button>
            </div>
          )}

          <div className="composer-wrap">
            <div className="composer">
              <textarea
                ref={taRef}
                className="composer-input"
                rows={1}
                placeholder={`اكتب رسالتك إلى «${project.name}»… (Enter للإرسال، Shift+Enter لسطر جديد)`}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={onKeyDown}
                disabled={busy}
                aria-label="نص الرسالة"
              />
              <div className="composer-bar">
                <div className="composer-tools">
                  <span className="composer-hint">
                    {busy ? 'النموذج يولّد الرد…' : ragActive ? `RAG مفعّل · أفضل ${project.rag.k} مقاطع · ${project.rag.size} رمز` : ''}
                  </span>
                </div>
                <div className="composer-send">
                  {draft.length > 0 && <span className="composer-hint">{draft.trim().length} حرف</span>}
                  <Button variant="primary" icon={Send} onClick={() => void send()} disabled={busy || !draft.trim()}>
                    {busy ? 'جارٍ التوليد…' : 'إرسال'}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </section>

        <aside className="test-side">
          <Card>
            <CardHead title="عن النموذج" icon={Info} actions={<MethodBadge method={project.method} />} />
            <div className="kv-list">
              <KeyValue label="الطريقة">{METHOD_LABEL[project.method] || project.method}</KeyValue>
              {typeof project.cfg.base === 'string' && project.cfg.base && <KeyValue label="النموذج الأساسي" mono>{project.cfg.base}</KeyValue>}
              <KeyValue label="خسارة التحقق (Loss)" mono>{project.ev ? project.ev.loss.toFixed(4) : lostForEval != null ? lostForEval.toFixed(4) : '—'}</KeyValue>
              <KeyValue label="Perplexity" mono>{project.ev ? project.ev.ppl.toFixed(2) : '—'}</KeyValue>
              <KeyValue label="خطوات التدريب" mono>{project.total || project.step || '—'}</KeyValue>
              <KeyValue label="أمثلة المحادثة">{project.teach?.pairs.length || 0}</KeyValue>
              <KeyValue label="ملفات المعرفة">{project.rag.docs.length}</KeyValue>
            </div>
            {project.loss.length > 1 && (
              <div className="test-spark">
                <LossChart values={project.loss.slice(-80)} height={76} />
              </div>
            )}
          </Card>

          {hasDocs && (
            <Card className="test-rag-card">
              <CardHead title="ملفات المعرفة" icon={BookOpen} hint={`Top-${project.rag.k} · ${project.rag.size} رمز`} />
              <div className="doc-list">
                {project.rag.docs.slice(0, 6).map((doc) => (
                  <div className="doc-row" key={doc} title={doc}>
                    <BookOpen size={13} />
                    <span className="ltr">{doc.split(/[\\/]/).pop()}</span>
                  </div>
                ))}
                {project.rag.docs.length > 6 && <div className="doc-more">+ {project.rag.docs.length - 6} ملفاً آخر…</div>}
              </div>
            </Card>
          )}

          <Card>
            <CardHead title="المخرجات" icon={FolderOpen} />
            {project.out && (
              <div className="path-row">
                <small>مجلد النموذج</small>
                <div><code className="ltr" title={project.out}>{project.out}</code></div>
                <div className="row-actions">
                  <Button size="sm" icon={FolderOpen} onClick={() => void api.libOpen(project.dir || project.out || '')}>فتح المجلد</Button>
                  <Button size="sm" variant="ghost" icon={Copy} onClick={() => void copyOut()}>نسخ</Button>
                </div>
              </div>
            )}
            <div className="row-actions test-side-actions">
              <Button size="sm" icon={RotateCcw} onClick={() => navigate(`/projects/${project.id}`)}>تفاصيل المشروع</Button>
              <Button size="sm" variant="ghost" icon={CirclePlay} onClick={() => void exportProject(project.id)}>تصدير النموذج</Button>
            </div>
          </Card>

          <div className="test-tip">
            <MessagesSquare size={14} />
            <p>
              الاختبار يعمل على جهازك فقط. إذا كانت الإجابات ضعيفة، أضف أمثلة جديدة من <b>التدريب بالمحادثة</b> وأعد تدريب النموذج ثم اختبره مجدداً.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
