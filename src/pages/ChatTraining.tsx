import { Select } from '../components/Controls';
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity, CircleAlert, CircleCheck, ExternalLink, FolderKanban, GraduationCap, ListChecks, MessagesSquare, Play, PlusCircle,
  RotateCcw, Send, Settings2, Sparkles, Square, Trash2, Upload, X,
} from 'lucide-react';
import { Logo } from '../components/Brand';
import { ModelMenu, ProviderModelFields, describeSelection } from '../components/ModelMenu';
import {
  Button, Card, EmptyState, Field, Progress, Segmented, Slider, Switch, Tag,
} from '../components/ui';
import {
  DEFAULT_TRAINER_PROMPT, METHOD_LABEL, TRAINER_TEMPLATES, isLearnable,
} from '../shared/catalog';
import type { Project, ProviderState, TeachConfig, TeachPair } from '../shared/types';
import { nextBankQuestion } from '../services/questions';
import { getIntlLocale } from '../i18n';
import { cx, errorMessage, relativeTime, uid } from '../shared/utils';
import { chatWithProvider, defaultTemplateId, generatePairs, teachUsesApi } from '../services/providers';
import {
  buildTeachTrainingConfig, ensureTeach, progressPercent, selectionForTraining,
} from '../services/training';
import { parseTrainingFiles } from '../services/trainingImport';
import { useAppStore } from '../store/useAppStore';
import { askConfirm, toast } from '../store/useUiStore';

type ChatMessage =
  | { id: string; role: 'divider'; text: string; ts: number }
  | { id: string; role: 'assistant'; text: string; ts: number; via: string; self?: boolean }
  | { id: string; role: 'user'; text: string; ts: number; pairId: string; self?: boolean }
  | { id: string; role: 'error'; text: string; ts: number; retry?: boolean };

type QA = { q: string; a: string };
type SideTab = 'setup' | 'examples';

const timeLabel = (ts: number) => {
  try { return new Intl.DateTimeFormat(getIntlLocale(), { hour: '2-digit', minute: '2-digit' }).format(new Date(ts)); }
  catch { return ''; }
};

function pairIndexLabel(index: number): string {
  return `#${index + 1}`;
}

export function ChatTraining() {
  const navigate = useNavigate();
  const projects = useAppStore((state) => state.projects);
  const providers = useAppStore((state) => state.providers);
  const chatTrainingProjectId = useAppStore((state) => state.chatTrainingProjectId);
  const setChatTrainingProject = useAppStore((state) => state.setChatTrainingProject);
  const setTeach = useAppStore((state) => state.setTeach);
  const startTeachTraining = useAppStore((state) => state.startTeachTraining);
  const stopProject = useAppStore((state) => state.stopProject);

  const learnable = useMemo(
    () => projects.filter((project) => isLearnable(project.method)).sort((a, b) => b.updated - a.updated),
    [projects],
  );
  const project = useMemo(
    () => learnable.find((item) => item.id === chatTrainingProjectId) || null,
    [learnable, chatTrainingProjectId],
  );

  useEffect(() => {
    const current = projects.find((item) => item.id === chatTrainingProjectId);
    if (current && isLearnable(current.method)) return;
    const fallback = [...projects].filter((item) => isLearnable(item.method)).sort((a, b) => b.updated - a.updated)[0];
    setChatTrainingProject(fallback ? fallback.id : '');
  }, [projects, chatTrainingProjectId, setChatTrainingProject]);

  const teach = project ? ensureTeach(project) : null;

  const projectRef = useRef<Project | null>(project);
  const teachRef = useRef<TeachConfig | null>(teach);
  const providersRef = useRef<Record<string, ProviderState>>(providers);
  projectRef.current = project;
  teachRef.current = teach;
  providersRef.current = providers;

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sessionActive, setSessionActive] = useState(false);
  const [sessionNo, setSessionNo] = useState(0);
  const [pending, setPending] = useState(false);
  const [awaiting, setAwaiting] = useState(false);
  const [draft, setDraft] = useState('');
  const questionRef = useRef<string | null>(null);
  const historyRef = useRef<QA[]>([]);
  const bodyRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const epochRef = useRef(0);
  const dragDepthRef = useRef(0);

  const [sideTab, setSideTab] = useState<SideTab>('setup');
  const [promptText, setPromptText] = useState(DEFAULT_TRAINER_PROMPT);
  const promptTextRef = useRef(DEFAULT_TRAINER_PROMPT);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selfTopic, setSelfTopic] = useState('');
  const [continuous, setContinuous] = useState(false);
  const [delay, setDelay] = useState(1800);
  const [random, setRandom] = useState(true);
  const stopped = useRef(false);
  useEffect(() => () => { stopped.current = true; epochRef.current++; }, []);
  const [selfCount, setSelfCount] = useState(30);
  const [selfBusy, setSelfBusy] = useState<'gen' | 'train' | null>(null);
  const [selfStatus, setSelfStatus] = useState('');
  const [selfDone, setSelfDone] = useState(0);
  const [importing, setImporting] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  const projectId = project?.id || '';

  useEffect(() => {
    epochRef.current += 1;
    dragDepthRef.current = 0;
    setMessages([]);
    setSessionActive(false);
    setPending(false);
    setAwaiting(false);
    setDraft('');
    setDrawerOpen(false);
    setSelfStatus('');
    setSelfBusy(null);
    setSelfDone(0);
    setImporting(false);
    setDragActive(false);
    questionRef.current = null;
    historyRef.current = [];
    const latest = useAppStore.getState().projects.find((item) => item.id === projectId);
    const prompt = latest ? ensureTeach(latest).prompt : DEFAULT_TRAINER_PROMPT;
    setPromptText(prompt);
    promptTextRef.current = prompt;
  }, [projectId]);

  useEffect(() => {
    const scroller = bodyRef.current?.closest('.page') as HTMLElement | null;
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }, [messages, pending, sessionActive, selfBusy]);

  useEffect(() => {
    const element = taRef.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(120, Math.max(24, element.scrollHeight))}px`;
  }, [draft, sessionActive]);

  const pairs = teach?.pairs || [];
  const freshPairs = useMemo(() => pairs.filter((pair) => !pair.trained), [pairs]);
  const trainedCount = pairs.length - freshPairs.length;
  const selectedForTraining = teach ? selectionForTraining(teach) : [];
  const training = project?.status === 'training';
  const useApi = teach ? teachUsesApi(teach) : false;
  const selectedProvider = useApi && teach ? providers[teach.providerId] : undefined;
  const providerReady = !!selectedProvider && selectedProvider.connected;
  const modelReady = !useApi || (!!teach?.model && providerReady);
  const selection = teach ? describeSelection(providers, teach.providerId, teach.model) : null;

  const patchTeach = useCallback((updater: (current: TeachConfig) => TeachConfig) => {
    const currentProject = projectRef.current;
    if (!currentProject) return;
    setTeach(currentProject.id, updater);
  }, [setTeach]);

  const commitPrompt = useCallback(() => {
    const currentProject = projectRef.current;
    if (!currentProject) return;
    const text = promptTextRef.current.trim() || DEFAULT_TRAINER_PROMPT;
    const current = ensureTeach(currentProject);
    if (current.prompt === text) return;
    setTeach(currentProject.id, (value) => ({ ...value, prompt: text, template: defaultTemplateId(text) }));
  }, [setTeach]);

  const applyTemplate = (templateId: string) => {
    const template = TRAINER_TEMPLATES.find((item) => item.id === templateId);
    if (!template) return;
    setPromptText(template.prompt);
    promptTextRef.current = template.prompt;
    patchTeach((current) => ({ ...current, prompt: template.prompt, template: template.id }));
  };

  const handleModelChange = (providerId: string, model: string) => {
    patchTeach((current) => ({ ...current, providerId, model }));
  };

  const askNext = useCallback(async (history: QA[], sessionId: number) => {
    const currentProject = projectRef.current;
    const currentTeach = teachRef.current;
    if (!currentProject || !currentTeach) return;
    const epoch = epochRef.current;
    setPending(true);
    setAwaiting(false);
    const providerId = currentTeach.providerId;
    const model = currentTeach.model;
    try {
      let question = '';
      let via = 'بنك الأسئلة المحلي';
      if (providerId) {
        if (!model) throw new Error('لم تحدد النموذج بعد. اختر النموذج من زر النموذج في مربع الكتابة بالأسفل، أو ارجع إلى بنك الأسئلة المحلي.');
        const provider = providersRef.current[providerId];
        if (!provider || !provider.connected) throw new Error('المزود المحدد غير مربوط حالياً. اختر مزوداً آخر من زر النموذج أو أعد ربطه من صفحة المزودين.');
        const system = (promptTextRef.current || '').trim() || DEFAULT_TRAINER_PROMPT;
        const turns: Array<{ role: 'user' | 'assistant'; content: string }> = [
          { role: 'user',  content: 'ابدأ الجلسة واسألني السؤال الأول.' },
        ];
        history.forEach((item) => {
          turns.push({ role: 'assistant', content: item.q });
          turns.push({ role: 'user', content: item.a });
        });
        if (history.length) turns.push({ role: 'user',  content: 'اسأل السؤال التالي.' });
        const text = await chatWithProvider(providersRef.current, {
          provider: providerId, model, system, messages: turns, max: 300, temperature: 0.8,
        });
        if (epoch !== epochRef.current) return;
        question = String(text || '').trim().replace(/^[\s"'«»“”]+|[\s"'«»“”]+$/g, '');
        if (!question) throw new Error('لم يُرجع النموذج سؤالاً. أعد المحاولة أو غيّر النموذج.');
        via = `${provider.name} · ${model}`;
      } else {
        question = nextBankQuestion(currentTeach.pairs);
      }
      if (epoch !== epochRef.current) return;
      questionRef.current = question;
      setMessages((previous) => [...previous, { id: uid('m'), role: 'assistant', text: question, ts: Date.now(), via }]);
      setAwaiting(true);
      const targetId = currentProject.id;
      setTeach(targetId, (value) => (
        value.sessions.some((session) => session.id === sessionId)
          ? value
          : { ...value, sessions: [...value.sessions, { id: sessionId, t: Date.now(), n: 0 }] }
      ));
    } catch (error) {
      if (epoch !== epochRef.current) return;
      questionRef.current = null;
      setMessages((previous) => [...previous, { id: uid('m'), role: 'error', text: errorMessage(error), ts: Date.now(), retry: true }]);
    } finally {
      if (epoch === epochRef.current) setPending(false);
    }
  }, [setTeach]);

  const startSession = () => {
    const currentProject = projectRef.current;
    const currentTeach = teachRef.current;
    if (!currentProject || !currentTeach || pending || selfBusy) return;
    if (currentTeach.providerId) {
      if (!currentTeach.model) { toast('اختر النموذج أولاً من زر النموذج في مربع الكتابة، أو اختر «بنك الأسئلة المحلي».', 'error'); return; }
      const provider = providersRef.current[currentTeach.providerId];
      if (!provider || !provider.connected) { toast('المزود المحدد غير مربوط حالياً. اختر مزوداً آخر أو أعد ربطه.', 'error'); return; }
    }
    commitPrompt();
    epochRef.current += 1;
    const maxId = Math.max(0, ...(currentTeach.sessions || []).map((session) => session.id));
    const sid = maxId + 1;
    setSessionNo(sid);
    historyRef.current = [];
    questionRef.current = null;
    setMessages([{ id: uid('m'), role: 'divider', text: `بدأت جلسة تعليم جديدة · جلسة ${sid}`, ts: Date.now() }]);
    setSessionActive(true);
    setDraft('');
    void askNext([], sid);
  };

  const sendAnswer = () => {
    const text = draft.trim();
    if (!text || pending || !awaiting || !sessionActive) return;
    const question = questionRef.current;
    if (!question) { toast('انتظر وصول السؤال التالي ثم أجب.', 'info'); return; }
    const currentProject = projectRef.current;
    const currentTeach = teachRef.current;
    if (!currentProject || !currentTeach) return;
    const now = Date.now();
    const pairId = uid('p');
    const pair: TeachPair = { id: pairId, q: question, a: text, s: sessionNo, t: now, trained: false, source: 'chat' };
    const targetId = currentProject.id;
    setTeach(targetId, (value) => ({
      ...value,
      pairs: [...value.pairs, pair],
      sessions: value.sessions.some((session) => session.id === sessionNo)
        ? value.sessions.map((session) => (session.id === sessionNo ? { ...session, n: session.n + 1 } : session))
        : [...value.sessions, { id: sessionNo, t: now, n: 1 }],
    }));
    teachRef.current = { ...currentTeach, pairs: [...currentTeach.pairs, pair] };
    questionRef.current = null;
    setAwaiting(false);
    setDraft('');
    setMessages((previous) => [...previous, { id: uid('m'), role: 'user', text, ts: now, pairId }]);
    historyRef.current = [...historyRef.current, { q: question, a: text }];
    void askNext(historyRef.current, sessionNo);
  };

  const retryQuestion = () => {
    if (pending) return;
    setMessages((previous) => previous.filter((message) => message.role !== 'error'));
    setAwaiting(false);
    void askNext(historyRef.current, sessionNo);
  };

  const newSession = () => {
    if (pending) { toast('انتظر وصول السؤال الحالي ثم ابدأ جلسة جديدة.', 'info'); return; }
    startSession();
  };

  const onComposerKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      sendAnswer();
    }
  };

  const selfBlockedReason = !useApi
    ? 'التوليد التلقائي يحتاج مزود API: اختر مزوداً ونموذجه من زر النموذج في مربع الكتابة.'
    : !modelReady
      ? 'المزود المحدد غير جاهز. اختر مزوداً متصلاً ونموذجه أولاً.'
      : '';

  const beginSelfStream = (topic: string, via: string, tab: SideTab) => {
    epochRef.current += 1;
    questionRef.current = null;
    historyRef.current = [];
    setSessionActive(false);
    setAwaiting(false);
    setPending(false);
    setDraft('');
    setSelfDone(0);
    setSideTab(tab);
    setDrawerOpen(false);
    setMessages([{
      id: uid('m'), role: 'divider',
      text: `التدريب الذاتي · ${topic}${via ? ` · ${via}` : ''}`,
      ts: Date.now(),
    }]);
  };

  const runSelfGenerate = async (count: number, topic: string): Promise<number> => {
    const currentProject = projectRef.current;
    const currentTeach = teachRef.current;
    if (!currentProject || !currentTeach) return 0;
    const providerName = providersRef.current[currentTeach.providerId]?.name || currentTeach.providerId;
    const via = `${providerName} · ${currentTeach.model}`;
    let total = 0;
    const generation = epochRef.current;
    stopped.current = false;
    await generatePairs({
      stopped: () => stopped.current || generation !== epochRef.current,
      continuous, delay, random,
      providers: providersRef.current,
      providerId: currentTeach.providerId,
      model: currentTeach.model,
      topic,
      count,
      onProgress: (done) => setSelfStatus(`جارٍ التوليد… ${done}/${continuous ? "∞" : count} مثال`),
      onPairs: (batch) => {
        if (!batch.length) return;
        const now = Date.now();
        const saved: TeachPair[] = batch.map((item, index) => ({
          id: uid('p'), q: item.prompt, a: item.response, s: 0, t: now + index, trained: false, source: 'self',
        }));
        total += saved.length;
        setTeach(currentProject.id, (value) => ({ ...value, pairs: [...value.pairs, ...saved] }));
        const latest = useAppStore.getState().projects.find((item) => item.id === currentProject.id);
        if (latest) teachRef.current = ensureTeach(latest);
        if (projectRef.current?.id !== currentProject.id) return;
        setSelfDone(total);
        const live: ChatMessage[] = [];
        saved.forEach((pair) => {
          live.push({ id: uid('m'), role: 'assistant', text: pair.q, ts: pair.t, via, self: true });
          live.push({ id: uid('m'), role: 'user', text: pair.a, ts: pair.t, pairId: pair.id, self: true });
        });
        setMessages((previous) => [...previous.slice(-150), ...live]);
      },
    });
    return total;
  };

  const handleSelfGenerate = async () => {
    if (selfBusy) return;
    if (selfBlockedReason) { toast(selfBlockedReason, 'error'); return; }
    const topic = random ? 'أسئلة متنوعة وعشوائية' : selfTopic.trim();
    if (!topic) { toast('اكتب موضوع الأمثلة أولاً.', 'error'); return; }
    if (project?.status === 'training') { toast('يوجد تدريب قيد التنفيذ. انتظر اكتماله ثم أضف أمثلة جديدة.', 'info'); return; }
    const currentProject = projectRef.current;
    const currentTeach = teachRef.current;
    if (!currentProject || !currentTeach) return;
    const providerName = providersRef.current[currentTeach.providerId]?.name || currentTeach.providerId;
    beginSelfStream(topic, `${providerName} · ${currentTeach.model}`, 'examples');
    const epoch = epochRef.current;
    setSelfBusy('gen');
    setSelfStatus('جارٍ الاتصال بالمزود…');
    try {
      commitPrompt();
      const added = await runSelfGenerate(selfCount, topic);
      if (epoch !== epochRef.current) return;
      if (stopped.current) { setSelfStatus('تم الإيقاف وحفظ الأمثلة المكتملة.'); return; }
      setSelfStatus(`تم توليد ${added} مثالاً وإضافتها إلى قائمة الأمثلة (غير مدرَّبة).`);
      toast(`أُضيف ${added} مثالاً جديداً إلى أمثلة المشروع.`, 'success');
      if (added > 0) {
        setMessages((previous) => [...previous, { id: uid('m'), role: 'divider', text: `انتهى التوليد · ${added} مثال جديد`, ts: Date.now() }]);
      }
    } catch (error) {
      const message = errorMessage(error);
      setSelfStatus('تعذّر التوليد: ' + message);
      toast('تعذّر توليد الأمثلة: ' + message, 'error');
      if (epoch === epochRef.current) {
        setMessages((previous) => [...previous, { id: uid('m'), role: 'error', text: 'تعذّر إكمال التوليد: ' + message, ts: Date.now(), retry: false }]);
      }
    } finally {
      if (epoch === epochRef.current) {
        setSelfBusy(null);
        setSelfDone(0);
      }
    }
  };

  const handleSelfGenerateAndTrain = async () => {
    if (selfBusy) return;
    if (selfBlockedReason) { toast(selfBlockedReason, 'error'); return; }
    const topic = random ? 'أسئلة متنوعة وعشوائية' : selfTopic.trim();
    if (!topic) { toast('اكتب موضوع الأمثلة أولاً.', 'error'); return; }
    const currentProject = projectRef.current;
    const currentTeach = teachRef.current;
    if (!currentProject || !currentTeach) return;
    if (currentProject.status === 'training') { toast('يوجد تدريب قيد التنفيذ بالفعل.', 'info'); return; }
    const providerName = providersRef.current[currentTeach.providerId]?.name || currentTeach.providerId;
    beginSelfStream(topic, `${providerName} · ${currentTeach.model}`, 'setup');
    const epoch = epochRef.current;
    setSelfBusy('train');
    setSelfStatus('جارٍ توليد الأمثلة…');
    try {
      commitPrompt();
      const added = await runSelfGenerate(selfCount, topic);
      if (epoch !== epochRef.current) return;
      if (stopped.current) { setSelfStatus('تم الإيقاف وحفظ الأمثلة المكتملة.'); return; }
      setSelfStatus(`تم توليد ${added} مثالاً. جارٍ بدء التدريب…`);
      setMessages((previous) => [...previous, { id: uid('m'), role: 'divider', text: `انتهى التوليد · ${added} مثال جديد · بدء التدريب…`, ts: Date.now() }]);
      setSelfStatus('');
      setSideTab('setup');
      await useAppStore.getState().startTeachTraining(currentProject.id);
    } catch (error) {
      const message = errorMessage(error);
      setSelfStatus('تعذّر التوليد والتدريب: ' + message);
      toast('تعذّر التوليد والتدريب: ' + message, 'error');
      if (epoch === epochRef.current) {
        setMessages((previous) => [...previous, { id: uid('m'), role: 'error', text: 'تعذّر إكمال التوليد والتدريب: ' + message, ts: Date.now(), retry: false }]);
      }
    } finally {
      if (epoch === epochRef.current) {
        setSelfBusy(null);
        setSelfDone(0);
      }
    }
  };

  const handleImportFiles = async (fileList: File[]) => {
    if (importing) return;
    if (training) { toast('لا يمكن استيراد أمثلة أثناء التدريب.', 'info'); return; }
    const allowed = fileList.filter((file) => /\.(jsonl|ndjson|json|csv|tsv|txt)$/i.test(file.name));
    const rejected = fileList.length - allowed.length;
    if (!allowed.length) { toast('الصيغ المدعومة: JSONL أو JSON أو CSV أو TXT.', 'error'); return; }
    if (allowed.reduce((sum, file) => sum + file.size, 0) > 20 * 1024 * 1024) {
      toast('الملف كبير على التدريب بالمحادثة. أضفه من صفحة مجموعات البيانات ثم اختره في المشروع.', 'error');
      return;
    }
    setImporting(true);
    try {
      const loaded = await Promise.all(allowed.map(async (file) => ({ name: file.name, text: await file.text() })));
      const parsed = parseTrainingFiles(loaded);
      const currentProject = projectRef.current;
      const currentTeach = teachRef.current;
      if (!currentProject || !currentTeach) return;
      const existing = new Set(currentTeach.pairs.map((pair) => `${pair.q}\u0000${pair.a}`));
      const fresh = parsed.pairs.filter((pair) => !existing.has(`${pair.q}\u0000${pair.a}`));
      if (!fresh.length) {
        const reason = parsed.errors[0] || 'لم يُعثر على أزواج (سؤال / إجابة) جديدة في الملفات.';
        toast(`لم تُضف أي أمثلة: ${reason}`, 'error');
        return;
      }
      const now = Date.now();
      const added: TeachPair[] = fresh.map((pair, index) => ({
        id: uid('p'), q: pair.q, a: pair.a, s: 0, t: now + index, trained: false, source: 'file',
      }));
      setTeach(currentProject.id, (value) => ({ ...value, pairs: [...value.pairs, ...added] }));
      const latest = useAppStore.getState().projects.find((item) => item.id === currentProject.id);
      if (latest) teachRef.current = ensureTeach(latest);
      setSideTab('examples');
      const ignored = parsed.skipped + (parsed.pairs.length - fresh.length) + rejected;
      const notes: string[] = [];
      if (parsed.errors.length) notes.push(`ملاحظات: ${parsed.errors.slice(0, 2).join(' · ')}`);
      if (ignored > 0) notes.push(`تم تجاهل ${ignored} صفاً غير صالح أو مكرر.`);
      toast(`تم استيراد ${added.length} زوجاً من ${loaded.length} ملف.${notes.length ? ' ' + notes.join(' ') : ''}`, 'success');
    } catch (error) {
      toast('تعذّر قراءة الملفات: ' + errorMessage(error), 'error');
    } finally {
      setImporting(false);
    }
  };

  const pickTrainingFiles = () => {
    if (importing || training) return;
    fileInputRef.current?.click();
  };

  const hasDraggedFiles = (event: DragEvent<HTMLDivElement>): boolean => {
    const types = event.dataTransfer?.types;
    if (!types) return false;
    return Array.from(types).includes('Files');
  };

  const onDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDragActive(true);
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  };

  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setDragActive(false);
    const files = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : [];
    if (files.length) void handleImportFiles(files);
  };

  const removePair = (pairId: string) => {
    patchTeach((current) => ({
      ...current,
      pairs: current.pairs.filter((pair) => pair.id !== pairId),
      runIds: current.runIds.filter((id) => id !== pairId),
    }));
  };

  const clearPairs = () => {
    if (!pairs.length || !project) return;
    if (training) { toast('لا يمكن حذف الأمثلة أثناء التدريب.', 'info'); return; }
    askConfirm({
      title: 'حذف جميع الأمثلة؟',
      body: `سيتم حذف ${pairs.length} مثالاً محفوظاً في «${project.name}» (المدرَّبة وغير المدرَّبة). لا يمكن التراجع.`,
      confirmLabel: 'حذف الكل',
      danger: true,
      onConfirm: () => patchTeach((current) => ({ ...current, pairs: [], runIds: [], sessions: [] })),
    });
  };

  const handleTrain = async () => {
    if (!project || training) return;
    if (!selectedForTraining.length) {
      toast(teach?.mode === 0 ? 'لا توجد أمثلة جديدة. أضف إجابات في المحادثة أو ولّد أمثلة، أو اختر «كل الأمثلة».' : 'لا توجد أمثلة للتدريب بعد.', 'info');
      return;
    }
    const built = buildTeachTrainingConfig(project, ensureTeach(project), selectedForTraining);
    if (!built.ok) { toast(built.error, 'error'); return; }
    commitPrompt();
    await startTeachTraining(project.id);
  };

  const pct = project ? progressPercent(project) : 0;
  const lastLoss = project?.loss.length ? project.loss[project.loss.length - 1] : null;
  const chatPairsCount = pairs.filter((pair) => !pair.source || pair.source === 'chat').length;
  const selfPairsCount = pairs.filter((pair) => pair.source === 'self').length;
  const filePairsCount = pairs.filter((pair) => pair.source === 'file').length;
  const sessionsCount = (teach?.sessions || []).length;
  const showConversation = sessionActive || messages.length > 0;

  return (
    <div className="page-inner chat-page">
      <input
        ref={fileInputRef}
        type="file"
        accept=".jsonl,.ndjson,.json,.csv,.tsv,.txt,application/json"
        multiple
        hidden
        onChange={(event) => {
          const files = event.currentTarget.files ? Array.from(event.currentTarget.files) : [];
          event.currentTarget.value = '';
          if (files.length) void handleImportFiles(files);
        }}
      />
      <div className="page-head">
        <div>
          <h1>التدريب بالمحادثة</h1>
          <p className="sub">علّم نموذجك بأسلوبك: أجب عن الأسئلة، وكل إجابة تُحفظ فوراً كزوج تدريب في مشروعك.</p>
        </div>
        <div className="head-actions">
          <div className="project-switch">
            <FolderKanban size={15} />
            <Select
              aria-label="اختيار المشروع"
              value={project?.id || ''}
              onChange={(event) => setChatTrainingProject(event.target.value)}
              disabled={!learnable.length}
            >
              {!learnable.length && <option value="">لا توجد مشاريع قابلة للتعليم</option>}
              {learnable.map((item) => (
                <option key={item.id} value={item.id}>{item.name} — {METHOD_LABEL[item.method] || item.method}</option>
              ))}
            </Select>
          </div>
          <Button icon={PlusCircle} onClick={() => navigate('/new')}>مشروع جديد</Button>
        </div>
      </div>

      {!project || !teach ? (
        <Card className="chat-empty-card">
          <EmptyState
            icon={MessagesSquare}
            title="لا يوجد مشروع قابل للتدريب بالمحادثة"
            text="أنشئ مشروعاً بطريقة Fine-tuning (LoRA / QLoRA / Full)، أو من الصفر، أو RAG على نموذج جاهز — ثم عد إلى هنا لتعليم النموذج بالمحادثة خطوة بخطوة."
            action={(
              <div className="row-actions center">
                <Button variant="primary" icon={PlusCircle} onClick={() => navigate('/new')}>إنشاء مشروع جديد</Button>
                <Button onClick={() => navigate('/projects')}>عرض المشاريع</Button>
              </div>
            )}
          />
        </Card>
      ) : (
        <>
          <div className={cx('train-bar', training && 'is-training', project.status === 'ready' && 'is-ready')}>
            <div className="train-bar-status">
              {training ? <Activity size={15} className="pulse" /> : project.status === 'ready' ? <CircleCheck size={15} /> : <GraduationCap size={15} />}
              <div className="train-bar-text">
                <b>
                  {training
                    ? `جارٍ التدريب ${project.phase ? `· ${project.phase}` : ''}`
                    : project.status === 'ready'
                      ? 'النموذج مدرَّب وجاهز'
                      : project.status === 'failed'
                        ? 'فشل آخر تدريب'
                        : project.status === 'stopped'
                          ? 'آخر تدريب متوقف'
                          : 'لم يبدأ التدريب بعد'}
                </b>
                <span>
                  {training
                    ? `${project.step}/${project.total || '؟'} خطوة${lastLoss != null ? ` · Loss ${lastLoss.toFixed(4)}` : ''}`
                    : project.status === 'ready'
                      ? `${project.ev ? `Loss ${project.ev.loss.toFixed(3)} · PPL ${project.ev.ppl.toFixed(2)}` : `${trainedCount} مثالاً مدرَّباً`}${freshPairs.length ? ` · ${freshPairs.length} مثال جديد بانتظار التدريب` : ''}`
                      : `${freshPairs.length} مثال جديد · ${trainedCount} مدرَّب · ${sessionsCount} جلسة`}
                </span>
              </div>
            </div>
            {training ? (
              <div className="train-bar-progress">
                <Progress value={pct} />
                <span dir="ltr">{pct}%</span>
                <Button size="sm" variant="danger" icon={Square} onClick={() => void stopProject(project.id)}>إيقاف</Button>
              </div>
            ) : (
              <div className="train-bar-actions">
                <Tag>{METHOD_LABEL[project.method] || project.method}</Tag>
                {project.status === 'ready' && project.hasModel && (
                  <Link to={`/test?model=${project.id}`} className="btn btn-sm">اختبار النموذج</Link>
                )}
                <Link to={`/projects/${project.id}`} className="btn btn-sm btn-ghost">تفاصيل المشروع</Link>
              </div>
            )}
          </div>

          <div className="chat-layout" onDragEnter={onDragEnter} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
            {dragActive && (
              <div className="chat-drop-overlay">
                <span className="chat-drop-ico"><Upload size={24} /></span>
                <b>أفلت ملفات التدريب هنا</b>
                <span>JSONL · JSON · CSV · TXT — أزواج (سؤال / إجابة) وتُضاف مباشرة إلى أمثلة المشروع</span>
              </div>
            )}
            <section className="chat-panel card" aria-label="محادثة التعليم">
              <div className="chat-top">
                <div className="chat-top-info">
                  <span className="chat-top-ico"><MessagesSquare size={16} /></span>
                  <div>
                    <b>محادثة التعليم</b>
                    <span>
                      {sessionActive ? `جلسة ${sessionNo} · ${historyRef.current.length + (awaiting ? 1 : 0)} سؤال في هذه الجلسة` : 'لم تبدأ جلسة بعد'}
                      {' · '}{pairs.length} زوج محفوظ
                    </span>
                  </div>
                </div>
                <div className="chat-top-actions">
                  {sessionActive && <Tag tone={useApi ? 'info' : 'neutral'}>{selection?.label}</Tag>}
                  <Button size="sm" icon={RotateCcw} onClick={newSession} disabled={pending || !sessionActive}>جلسة جديدة</Button>
                </div>
              </div>

              <div className="chat-body" ref={bodyRef}>
                {!showConversation ? (
                  <div className="chat-welcome">
                    <div className="welcome-mark"><Logo size={58} /></div>
                    <h2>جاهز لتعليم «{project.name}»؟</h2>
                    <p>
                      في كل جلسة يطرح عليك المدرّب سؤالاً واحداً، وتُحفظ إجابتك فوراً كزوج (سؤال / إجابة) داخل المشروع.
                      {' '}لديك حالياً <b>{freshPairs.length}</b> مثالاً جديداً بانتظار التدريب.
                    </p>
                    <ol className="welcome-steps">
                      <li>
                        <span className="step-num">1</span>
                        <span><strong>اختر مصدر الأسئلة:</strong> مزود API ونموذجه من زر النموذج بالأسفل، أو «بنك الأسئلة المحلي» الجاهز دون إنترنت.</span>
                      </li>
                      <li>
                        <span className="step-num">2</span>
                        <span><strong>ابدأ الجلسة وأجب</strong> بأسلوبك الطبيعي، أو استخدم «التدريب الذاتي» ليكتب الذكاء الاصطناعي أمثلة جديدة أمامك مباشرة في المحادثة.</span>
                      </li>
                      <li>
                        <span className="step-num">3</span>
                        <span><strong>أو ارفع ملفات تدريب جاهزة</strong> (JSONL / JSON / CSV) واسحبها إلى هنا، ثم درّب النموذج من لوحة الإعداد واختبره وصدّره.</span>
                      </li>
                    </ol>
                    {!useApi ? (
                      <div className="welcome-source">
                        <Sparkles size={14} />
                        <span>المصدر الحالي: <b>بنك الأسئلة المحلي</b> يضم 20 سؤالًا بالعربية ويعمل دون إنترنت.</span>
                      </div>
                    ) : !providerReady ? (
                      <div className="alert alert-warning welcome-alert">
                        <CircleAlert size={15} />
                        <span>المزود المحدد «{providers[teach.providerId]?.name || teach.providerId}» غير متصل حالياً. اختر مزوداً آخر من زر النموذج، أو أعد ربطه من صفحة المزودين.</span>
                      </div>
                    ) : !teach.model ? (
                      <div className="alert alert-warning welcome-alert">
                        <CircleAlert size={15} />
                        <span>اخترت مزود «{providers[teach.providerId]?.name || teach.providerId}» لكن لم تحدد النموذج بعد. اضغط زر النموذج بالأسفل واختر النموذج، أو ارجع إلى بنك الأسئلة المحلي.</span>
                      </div>
                    ) : (
                      <div className="welcome-source">
                        <Sparkles size={14} />
                        <span>المصدر الحالي: <b>{selectedProvider?.name}</b> · <span className="ltr">{teach.model}</span> — سيُستخدم لصياغة الأسئلة وتوليد الأمثلة.</span>
                      </div>
                    )}
                    <div className="row-actions center">
                      <Button variant="primary" size="lg" icon={Play} onClick={startSession} disabled={pending || selfBusy !== null}>بدء الجلسة</Button>
                      <Button size="lg" icon={Upload} onClick={pickTrainingFiles} loading={importing} disabled={selfBusy !== null}>رفع ملفات تدريب</Button>
                    </div>
                    <span className="welcome-note">يمكنك أيضاً سحب ملفات JSONL / JSON / CSV وإفلاتها في الصفحة لاستيراد أمثلة جاهزة. لا يُرسل أي طلب إلى المزود قبل ضغطك على «بدء الجلسة».</span>
                  </div>
                ) : (
                  <div className="messages">
                    {messages.map((message, index) => {
                      if (message.role === 'divider') {
                        return (
                          <div className="msg-divider" key={message.id}>
                            <span>{message.text}</span>
                          </div>
                        );
                      }
                      if (message.role === 'assistant') {
                        const isCurrent = awaiting && index === messages.length - 1;
                        return (
                          <div className={cx('msg assistant', message.self && 'self')} key={message.id}>
                            <span className="msg-avatar"><Logo size={26} /></span>
                            <div className="msg-col">
                              <div className="msg-meta">
                                <b>{message.self ? 'المدرّب الذاتي' : 'المدرّب'}</b>
                                <span className="ltr">{message.via}</span>
                                <time>{timeLabel(message.ts)}</time>
                              </div>
                              <div className="msg-bubble">
                                <p>{message.text}</p>
                              </div>
                              {isCurrent && !pending && (
                                <div className="msg-hint">أجب من مربع الكتابة بالأسفل — ستُحفظ إجابتك تلقائياً مع هذا السؤال.</div>
                              )}
                            </div>
                          </div>
                        );
                      }
                      if (message.role === 'user') {
                        const pairNo = pairs.findIndex((pair) => pair.id === message.pairId);
                        return (
                          <div className={cx('msg user', message.self && 'self')} key={message.id}>
                            <div className="msg-col">
                              <div className="msg-meta">
                                <time>{timeLabel(message.ts)}</time>
                                <b>{message.self ? 'الإجابة المولَّدة' : 'إجابتك'}</b>
                              </div>
                              <div className="msg-bubble">
                                <p>{message.text}</p>
                              </div>
                              {message.pairId && pairNo >= 0 && (
                                <div className="msg-saved">
                                  <CircleCheck size={12} /> حُفظت كزوج {pairIndexLabel(pairNo)}
                                  {message.self && ' · تدريب ذاتي'}
                                  {pairs[pairNo]?.trained && ' · مدرَّب'}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      }
                      return (
                        <div className="msg error" key={message.id}>
                          <span className="msg-avatar err"><CircleAlert size={15} /></span>
                          <div className="msg-col">
                            <div className="msg-bubble error-bubble">
                              <p>{message.text}</p>
                              {message.retry !== false && (
                                <Button size="sm" icon={RotateCcw} onClick={retryQuestion} disabled={pending}>إعادة المحاولة</Button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    {pending && (
                      <div className="msg assistant">
                        <span className="msg-avatar"><Logo size={26} /></span>
                        <div className="msg-col">
                          <div className="msg-meta"><b>المدرّب</b><span>يكتب السؤال…</span></div>
                          <div className="msg-bubble typing"><i /><i /><i /></div>
                        </div>
                      </div>
                    )}
                    {selfBusy && (
                      <div className="msg assistant self-live">
                        <span className="msg-avatar"><Logo size={26} /></span>
                        <div className="msg-col">
                          <div className="msg-meta">
                            <b>التدريب الذاتي</b>
                            <span>
                              {selfBusy === 'train' ? 'يولّد الأمثلة ثم يبدأ التدريب…' : 'يكتب أمثلة جديدة…'}
                              {selfDone > 0 ? ` (${selfDone}/${continuous ? "∞" : selfCount})` : ''}
                            </span>
                          </div>
                          <div className="msg-bubble typing"><i /><i /><i /></div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="composer-wrap">
                {selfBusy && !drawerOpen && <div className="profile-actions">
                  <Button variant="danger" size="sm" icon={Square} onClick={() => { stopped.current = true; setSelfStatus('جارٍ إيقاف التوليد…'); }}>إيقاف التوليد</Button>
                  <span className="hint">{selfStatus}</span>
                </div>}
                {drawerOpen && (
                  <div className="self-drawer" role="dialog" aria-label="التدريب الذاتي">
                    <div className="self-head">
                      <div className="self-title">
                        <span className="self-ico"><Sparkles size={15} /></span>
                        <div>
                          <b>التدريب الذاتي</b>
                          <span>ولّد أمثلة (سؤال / جواب) حول موضوع محدد باستخدام النموذج المختار؛ تُكتب الأمثلة أمامك مباشرة في المحادثة وتُحفظ فوراً.</span>
                        </div>
                      </div>
                      <Button variant="ghost" size="icon" icon={X} onClick={() => setDrawerOpen(false)} disabled={selfBusy !== null} aria-label="إغلاق التدريب الذاتي" />
                    </div>
                    {selfBlockedReason && (
                      <div className="alert alert-warning">
                        <CircleAlert size={15} />
                        <span>{selfBlockedReason}</span>
                      </div>
                    )}
                    <div className="profile-actions">
                      <Switch checked={random} label="أسئلة عشوائية" onChange={setRandom} disabled={!!selfBusy} /> أسئلة عشوائية
                      <Switch checked={continuous} label="حتى الإيقاف" onChange={setContinuous} disabled={!!selfBusy} /> حتى الإيقاف
                      <Select value={delay} disabled={!!selfBusy} onChange={e => setDelay(Number(e.target.value))}>
                        <option value={5000}>هادئ · 5s</option><option value={1800}>متوازن · 1.8s</option><option value={450}>سريع · 0.45s</option>
                      </Select>
                    </div>
                    {continuous && <p className="hint">تستمر الطلبات حتى الإيقاف وقد يفرض المزوّد رسوماً.</p>}
                    <div className="self-grid">
                      {!random && <Field label="الموضوع" hint="مثال: خدمة عملاء متجر إلكتروني، شرح أساسيات البرمجة للمبتدئين…">
                        <input
                          className="input"
                          placeholder="عن أي موضوع تريد توليد الأسئلة والأجوبة؟"
                          value={selfTopic}
                          onChange={(event) => setSelfTopic(event.target.value)}
                          onKeyDown={(event) => { if (event.key === 'Enter' && !selfBusy) void handleSelfGenerate(); }}
                          disabled={selfBusy !== null}
                        />
                      </Field>}
                      <div className="self-count">
                        {!continuous && <Field label="عدد الأمثلة"><input className="input" type="number" min={1} max={10000} value={selfCount} disabled={!!selfBusy} onChange={e => setSelfCount(Math.max(1, Math.min(10000, Math.floor(Number(e.target.value)))))} /></Field>}
                      </div>
                    </div>
                    <div className="self-actions">
                      {selfBusy && <Button variant="danger" icon={Square} onClick={() => { stopped.current = true; setSelfStatus('جارٍ إيقاف التوليد…'); }}>إيقاف التوليد</Button>}
                      {selfStatus && <span className={cx('self-status', selfStatus.startsWith('تعذّر') && 'error')}>{selfBusy ? <span className="mini-spin" /> : null}{selfStatus}</span>}
                      <span className="spacer" />
                      <Button icon={Sparkles} onClick={() => void handleSelfGenerate()} loading={selfBusy === 'gen'} disabled={selfBusy !== null || !!selfBlockedReason || (!random && !selfTopic.trim())}>
                        توليد الأمثلة
                      </Button>
                      <Button variant="primary" icon={GraduationCap} onClick={() => void handleSelfGenerateAndTrain()} loading={selfBusy === 'train'} disabled={continuous || selfBusy !== null || !!selfBlockedReason || (!random && !selfTopic.trim())}>
                        توليد وتدريب
                      </Button>
                    </div>
                  </div>
                )}

                <div className={cx('composer', !sessionActive && 'disabled', drawerOpen && 'drawer-open')}>
                  <textarea
                    ref={taRef}
                    className="composer-input"
                    rows={1}
                    placeholder={
                      selfBusy
                        ? 'التدريب الذاتي يكتب الأمثلة الآن… تابعها في المحادثة أعلاه'
                        : !sessionActive
                          ? 'ابدأ الجلسة أولاً من الزر بالأعلى لتتمكن من الإجابة…'
                          : pending
                            ? 'جارٍ تحضير السؤال التالي… يمكنك كتابة إجابتك الآن'
                            : awaiting
                              ? 'اكتب إجابتك هنا… (Enter للإرسال، Shift+Enter لسطر جديد)'
                              : 'انتظر وصول السؤال…'
                    }
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={onComposerKey}
                    disabled={!sessionActive}
                    aria-label="نص الإجابة"
                  />
                  <div className="composer-bar">
                    <div className="composer-tools">
                      <ModelMenu providers={providers} providerId={teach.providerId} model={teach.model} onChange={handleModelChange} />
                      <Button
                        variant={drawerOpen ? 'soft' : 'ghost'}
                        size="sm"
                        icon={Sparkles}
                        loading={selfBusy !== null}
                        onClick={() => setDrawerOpen((value) => !value)}
                        disabled={selfBusy !== null}
                      >
                        التدريب الذاتي
                      </Button>
                    </div>
                    <div className="composer-send">
                      <span className="composer-hint">{sessionActive ? `${freshPairs.length} جديد · ${trainedCount} مدرَّب` : 'الجلسة غير مفعّلة'}</span>
                      <Button
                        variant="primary"
                        icon={Send}
                        onClick={sendAnswer}
                        disabled={!sessionActive || pending || !awaiting || !draft.trim()}
                      >
                        إرسال
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <aside className="chat-side card" aria-label="إعدادات التدريب والأمثلة">
              <div className="side-tabs">
                <button type="button" className={cx(sideTab === 'setup' && 'on')} onClick={() => setSideTab('setup')}>
                  <Settings2 size={14} /> الإعداد
                </button>
                <button type="button" className={cx(sideTab === 'examples' && 'on')} onClick={() => setSideTab('examples')}>
                  <ListChecks size={14} /> الأمثلة <em>{pairs.length}</em>
                </button>
              </div>

              {sideTab === 'setup' ? (
                <div className="side-scroll">
                  <div className="side-block project-brief">
                    <div className="project-brief-top">
                      <div>
                        <b>{project.name}</b>
                        <span>{METHOD_LABEL[project.method] || project.method}{typeof project.cfg.base === 'string' && project.cfg.base ? <> · <span className="ltr">{project.cfg.base}</span></> : null}</span>
                      </div>
                      <Link to={`/projects/${project.id}`} className="icon-link" title="تفاصيل المشروع"><ExternalLink size={15} /></Link>
                    </div>
                    <div className="pair-meter">
                      <div className="pair-meter-bar">
                        <i className="trained" style={{ width: `${pairs.length ? (trainedCount / pairs.length) * 100 : 0}%` }} />
                        <i className="fresh" style={{ width: `${pairs.length ? (freshPairs.length / pairs.length) * 100 : 0}%` }} />
                      </div>
                      <div className="pair-meter-legend">
                        <span><i className="dot-green" /> مدرَّب {trainedCount}</span>
                        <span><i className="dot-silver" /> جديد {freshPairs.length}</span>
                      </div>
                    </div>
                    {project.hasModel && <div className="resume-note"><CircleCheck size={12} /> سيكمل التدريب من آخر نسخة محفوظة (Resume).</div>}
                    {(project.method === 'none' || project.method === 'dpo') && (
                      <div className="resume-note"><CircleAlert size={12} /> طريقة المشروع «{METHOD_LABEL[project.method]}»؛ عند بدء التدريب تُحوَّل تلقائياً إلى LoRA (rank 16، alpha 32).</div>
                    )}
                  </div>

                  <div className="side-block">
                    <div className="side-block-title"><Upload size={13} /> استيراد ملفات تدريب</div>
                    <p className="hint">ارفع ملفات JSONL أو JSON أو CSV تحتوي أزواج (سؤال / إجابة) وتُضاف مباشرة إلى أمثلة المشروع، أو اسحبها وأفلتها في الصفحة.</p>
                    <Button icon={Upload} loading={importing} onClick={pickTrainingFiles} disabled={training}>رفع ملفات تدريب</Button>
                  </div>

                  <div className="side-block">
                    <div className="side-block-title"><Sparkles size={13} /> مصدر الأسئلة والتوليد</div>
                    <ProviderModelFields
                      providers={providers}
                      providerId={teach.providerId}
                      model={teach.model}
                      onChange={handleModelChange}
                    />
                    <p className="hint">
                      {useApi
                        ? (providerReady
                          ? (teach.model ? `سيولّد النموذج الأسئلة ويولّد أمثلة التدريب الذاتي عبر ${selectedProvider?.name}.` : 'اختر النموذج يدوياً — لا يتم اختيار أي نموذج تلقائياً.')
                          : 'المزود المحدد غير متصل حالياً. أعد ربطه من صفحة المزودين أو اختر مزوداً آخر.')
                        : 'تتبع الأسئلة المحلية لغة التطبيق. يتطلب توليد الأمثلة تلقائيًا مزود API.'}
                    </p>
                  </div>

                  <div className="side-block">
                    <div className="side-block-title"><MessagesSquare size={13} /> أسلوب المدرّب (Prompt)</div>
                    <div className="template-chips">
                      {TRAINER_TEMPLATES.map((template) => (
                        <button
                          key={template.id}
                          type="button"
                          title={template.hint}
                          className={cx('chip', teach.template === template.id && 'on')}
                          onClick={() => applyTemplate(template.id)}
                        >
                          {template.label}
                        </button>
                      ))}
                    </div>
                    <textarea
                      className="textarea prompt-area"
                      rows={4}
                      value={promptText}
                      onChange={(event) => { setPromptText(event.target.value); promptTextRef.current = event.target.value; }}
                      onBlur={commitPrompt}
                      placeholder={DEFAULT_TRAINER_PROMPT}
                    />
                    <p className="hint">يُستخدم عند اختيار مزود API لصياغة أسئلة المقابلة. مع بنك الأسئلة المحلي تُستخدم الأسئلة الجاهزة.</p>
                  </div>

                  <div className="side-block">
                    <div className="side-block-title"><GraduationCap size={13} /> إعدادات التدريب</div>
                    <Slider label="عدد الدورات (Epochs)" value={teach.epochs} min={1} max={100} unit="دورة" onChange={(value) => patchTeach((current) => ({ ...current, epochs: value }))} />
                    <div className="field">
                      <span className="label">الأمثلة المستخدمة في التدريب</span>
                      <Segmented
                        full
                        value={teach.mode === 1 ? 'all' : 'new'}
                        onChange={(value) => patchTeach((current) => ({ ...current, mode: value === 'all' ? 1 : 0 }))}
                        options={[
                          { value: 'new', label: `الجديدة فقط (${freshPairs.length})` },
                          { value: 'all', label: `الكل + الجديد (${pairs.length})` },
                        ]}
                      />
                      <p className="hint">
                        {teach.mode === 0
                          ? 'يُدرَّب النموذج على الأمثلة الجديدة فقط فوق آخر نسخة محفوظة منه.'
                          : 'يُعاد التدريب على جميع الأمثلة المحفوظة + الجديدة معاً.'}
                      </p>
                    </div>
                    <Button
                      variant="primary"
                      size="lg"
                      className="side-train-btn"
                      icon={GraduationCap}
                      loading={training}
                      disabled={training || selectedForTraining.length === 0}
                      onClick={() => void handleTrain()}
                    >
                      {training ? 'التدريب قيد التنفيذ…' : `ابدأ التدريب (${selectedForTraining.length} مثال)`}
                    </Button>
                    {!selectedForTraining.length && (
                      <p className="hint center">أضف إجابة في المحادثة أو أمثلة بالتدريب الذاتي لتفعيل زر التدريب.</p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="examples-pane">
                  <div className="examples-head">
                    <span>
                      {pairs.length ? `${pairs.length} زوجاً · ${chatPairsCount} محادثة · ${selfPairsCount} تدريب ذاتي · ${filePairsCount} ملفات` : 'لا توجد أمثلة محفوظة'}
                    </span>
                    <div className="examples-head-actions">
                      <Button variant="ghost" size="sm" icon={Upload} loading={importing} onClick={pickTrainingFiles} disabled={training}>رفع ملفات</Button>
                      {pairs.length > 0 && (
                        <Button variant="ghost" size="sm" icon={Trash2} onClick={clearPairs} disabled={training}>حذف الكل</Button>
                      )}
                    </div>
                  </div>
                  {pairs.length === 0 ? (
                    <EmptyState
                      icon={ListChecks}
                      title="لا توجد أمثلة بعد"
                      text="ابدأ جلسة في المحادثة وأجب عن الأسئلة، أو استخدم التدريب الذاتي لي كتب الذكاء الاصطناعي أمثلة جديدة أمامك، أو ارفع ملفات تدريب جاهزة (JSONL / JSON / CSV)."
                      action={(
                        <div className="row-actions center">
                          {!sessionActive && (
                            <Button size="sm" variant="primary" icon={Play} onClick={startSession} disabled={pending || selfBusy !== null}>بدء الجلسة</Button>
                          )}
                          <Button size="sm" icon={Upload} loading={importing} onClick={pickTrainingFiles} disabled={training}>رفع ملفات تدريب</Button>
                        </div>
                      )}
                    />
                  ) : (
                    <div className="examples-list">
                      {[...pairs].reverse().map((pair) => {
                        const index = pairs.indexOf(pair);
                        return (
                          <article className="example-card" key={pair.id}>
                            <div className="example-top">
                              <span className="example-num">{pairIndexLabel(index)}</span>
                              {pair.trained ? <Tag tone="success">مدرَّب</Tag> : <Tag tone="silver">جديد</Tag>}
                              <Tag>{pair.source === 'self' ? 'تدريب ذاتي' : pair.source === 'file' ? 'ملف' : 'محادثة'}</Tag>
                              <time>{relativeTime(pair.t)}</time>
                              <button type="button" className="example-del" title="حذف المثال" onClick={() => removePair(pair.id)} disabled={project.status === 'training'}>
                                <Trash2 size={13} />
                              </button>
                            </div>
                            <div className="example-qa">
                              <div><b>س</b><p>{pair.q}</p></div>
                              <div><b className="a">ج</b><p>{pair.a}</p></div>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
