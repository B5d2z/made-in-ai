import { ScratchSpeed } from '../components/ScratchSpeed';
import { logoPng } from '../services/logo';
import { Select } from '../components/Controls';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { DatasetPicker } from '../components/DatasetPicker';
import { ImageTrainingConfig } from '../components/ImageTrainingConfig';
import { AudioTrainingConfig } from '../components/AudioTrainingConfig';
import { DetectionTrainingConfig } from '../components/DetectionTrainingConfig';
import { Hardware } from '../components/Hardware';
import {
  ArrowLeft, ArrowRight, BookOpen, Check, CircleAlert, CircleCheck, FileJson, FolderOpen, Plus, Rocket, Save,
  Smile, Sparkles, Trash2, Upload, X,
} from 'lucide-react';
import {
  Button, Card, Field, Input, Segmented, Slider, Stepper, Switch, Tag, Textarea,
} from '../components/ui';
import {
  DIALECTS, DIALECT_PREVIEW, METHOD_CARDS, METHOD_LABEL, PERSONA_TRAITS, PROJECT_TYPE_CARDS,
} from '../shared/catalog';
import type { AudioDatasetInspection, DpoPair, HfMode, ImageDatasetInspection, MediaCapabilities, Project, ProjectType, ProviderState } from '../shared/types';
import { cx, errorMessage, uid } from '../shared/utils';
import { api } from '../services/bridge';
import { defaultTeach } from '../services/config';
import { modelIdError, suggestModelId } from '../services/modelIds';
import { effectiveModels, generatePairs, usableProviders } from '../services/providers';
import {
  applyProfile, deviceProfile, buildProjectPayload, estimateScratch, initialNewProjectForm, type FinetuneType, type NewProjectForm,
} from '../services/training';
import { useAppStore } from '../store/useAppStore';
import { toast, useUiStore } from '../store/useUiStore';

const STEPS = ['نوع المشروع والأساسيات', 'الإعدادات', 'البيانات والمراجعة'];

const FT_TYPE_HINT: Record<FinetuneType, string> = {
  lora: 'يدرّب طبقات مضافة صغيرة فوق النموذج الأساسي — الأخف والأسرع، ومناسب لمعظم الأجهزة.',
  qlora: 'تكميم 4-bit يقلّل استهلاك ذاكرة GPU (يتطلب بطاقة NVIDIA؛ وإلا يعود تلقائياً إلى LoRA).',
  full: 'يدرّب جميع أوزان النموذج — أعلى جودة لكنه يحتاج ذاكرة وجهازاً قويين.',
};

function ModelSourceField({ label, hint, value, onChange, mode }: {
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  mode: HfMode;
}) {
  const openHfPicker = useUiStore((state) => state.openHfPicker);
  const pickLocal = async () => {
    try {
      const dir = await api.pickDir();
      if (dir) onChange(dir);
    } catch (error) {
      toast('تعذّر اختيار المجلد: ' + errorMessage(error), 'error');
    }
  };
  return (
    <Field
      className="model-source"
      label={label}
      hint={hint}
      aside={(
        <span className="source-actions">
          <button
            type="button"
            className="btn btn-sm source-hub"
            onClick={() => openHfPicker({ mode, onPick: onChange, title: `اختيار ${label} من Hugging Face` })}
          >
            <Smile size={16} aria-hidden="true" /> من Hugging Face
          </button>
          <button type="button" className="btn btn-sm source-folder" onClick={() => void pickLocal()}>
            <FolderOpen size={16} aria-hidden="true" /> مجلد محلي
          </button>
        </span>
      )}
    >
      <Input
        dir="ltr"
        className="mono"
        placeholder="Qwen/Qwen2.5-7B-Instruct أو مسار مجلد محلي"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}

function PersonaEditor({ persona, onChange }: { persona: NewProjectForm['persona']; onChange: (patch: Partial<NewProjectForm['persona']>) => void }) {
  const toggleTrait = (trait: string) => {
    onChange({
      traits: persona.traits.includes(trait) ? persona.traits.filter((item) => item !== trait) : [...persona.traits, trait],
    });
  };
  return (
    <div className="extra-block">
      <div className="extra-head">
        <div>
          <b><Sparkles size={14} /> اللهجة والشخصية</b>
          <span>أضف توجيهاً دائماً للنموذج: لهجة، سمات أسلوب، ومستوى رسمية ودعابة.</span>
        </div>
        <Switch checked={persona.enabled} onChange={(value) => onChange({ enabled: value })} label="تفعيل اللهجة والشخصية" />
      </div>
      {persona.enabled && (
        <div className="extra-body">
          <div className="field">
            <span className="label">اللهجة</span>
            <div className="chips-row">
              {DIALECTS.map((dialect) => (
                <button type="button" key={dialect} className={cx('chip', persona.dialect === dialect && 'on')} onClick={() => onChange({ dialect })}>{dialect}</button>
              ))}
            </div>
          </div>
          <div className="field">
            <span className="label">سمات الأسلوب</span>
            <div className="chips-row">
              {PERSONA_TRAITS.map((trait) => (
                <button type="button" key={trait} className={cx('chip', persona.traits.includes(trait) && 'on')} onClick={() => toggleTrait(trait)}>{trait}</button>
              ))}
            </div>
          </div>
          <div className="two-col">
            <Slider label="الرسمية" value={persona.formality} min={0} max={100} step={5} unit="٪" onChange={(value) => onChange({ formality: value })} />
            <Slider label="الدعابة" value={persona.humor} min={0} max={100} step={5} unit="٪" onChange={(value) => onChange({ humor: value })} />
          </div>
          <div className="persona-preview">
            <Tag tone="info">معاينة</Tag>
            <span>{DIALECT_PREVIEW[persona.dialect] || 'أهلاً بك!'}</span>
          </div>
        </div>
      )}
    </div>
  );
}

export function NewProject() {
  const navigate = useNavigate();
  const location = useLocation();
  const providers = useAppStore((state) => state.providers);
  const addProject = useAppStore((state) => state.addProject);
  const startProject = useAppStore((state) => state.startProject);

  const hw = useAppStore(state => state.hwInfo);
  const loadHw = useAppStore(state => state.loadHwInfo);
  const [avatar, setAvatar] = useState('');
  const [birthday, setBirthday] = useState(new Date().toISOString().slice(0,10));
  const [step, setStep] = useState(0);
  const [form, setForm] = useState<NewProjectForm>(() => {
    const params = new URLSearchParams(location.search);
    const pt = params.get('type');
    if (pt === 'image_classification' || pt === 'audio_classification' || pt === 'text_llm' || pt === 'object_detection') {
      return initialNewProjectForm(pt);
    }
    return initialNewProjectForm('text_llm');
  });
  const wizardBody = useRef<HTMLDivElement>(null);
  useEffect(() => { if (step === 1 && !hw) void loadHw(); }, [step, hw, loadHw]);
  useEffect(() => { wizardBody.current?.scrollTo({ top: 0 }); }, [step]);
  const projects = useAppStore((state) => state.projects);
  const suggestion = useMemo(() => suggestModelId(form.name, projects), [form.name, projects]);
  const modelId = form.modelId.trim() || suggestion;
  const idError = modelIdError(modelId, projects);
  const [generated, setGenerated] = useState<Array<{ prompt: string; response: string }>>([]);
  const [genBusy, setGenBusy] = useState(false);
  const [genProgress, setGenProgress] = useState(0);
  const [genError, setGenError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [mediaCaps, setMediaCaps] = useState<MediaCapabilities | null>(null);
  const [imgInspection, setImgInspection] = useState<ImageDatasetInspection | null>(null);
  const [audInspection, setAudInspection] = useState<AudioDatasetInspection | null>(null);

  const patch = <K extends keyof NewProjectForm>(key: K, value: NewProjectForm[K]) => setForm((current) => ({ ...current, [key]: value }));
  const patchFt = (value: Partial<NewProjectForm['finetune']>) => setForm((current) => ({ ...current, finetune: { ...current.finetune, ...value } }));
  const patchScratch = (value: Partial<NewProjectForm['scratch']>) => setForm((current) => ({ ...current, scratch: { ...current.scratch, ...value } }));
  const patchDistill = (value: Partial<NewProjectForm['distill']>) => setForm((current) => ({ ...current, distill: { ...current.distill, ...value } }));
  const patchRl = (value: Partial<NewProjectForm['rl']>) => setForm((current) => ({ ...current, rl: { ...current.rl, ...value } }));
  const patchRag = (value: Partial<NewProjectForm['rag']>) => setForm((current) => ({ ...current, rag: { ...current.rag, ...value } }));
  const patchMedia = (value: Partial<NewProjectForm['media']>) => setForm((current) => ({ ...current, media: { ...current.media, ...value } }));
  const patchControls = (value: Partial<NewProjectForm['controls']>) => setForm((current) => ({ ...current, controls: { ...current.controls, ...value } }));
  const setProjectType = (projectType: ProjectType) => {
    setForm((current) => ({ ...current, projectType, media: { ...current.media, folder: '', classNames: [] } }));
    setImgInspection(null);
    setAudInspection(null);
    setGenError(null);
  };

  useEffect(() => {
    let active = true;
    void api.studio<MediaCapabilities>('mediaCaps').then((c) => { if (active) setMediaCaps(c); }).catch(() => {});
    return () => { active = false; };
  }, []);
  const isDetect = form.projectType === 'object_detection';
  const isMedia = form.projectType === 'image_classification' || form.projectType === 'audio_classification';
  const isImage = form.projectType === 'image_classification';
  const typeCard = PROJECT_TYPE_CARDS.find((item) => item.id === form.projectType) || PROJECT_TYPE_CARDS[0];
  const patchPersona = (value: Partial<NewProjectForm['persona']>) => setForm((current) => ({ ...current, persona: { ...current.persona, ...value } }));

  useEffect(() => {
    const preset = (location.state as { datasetId?: string } | null)?.datasetId;
    if (preset) {
      setForm((current) => ({ ...current, datasetIds: [...new Set([...current.datasetIds, preset])] }));
    }
  }, [location.state]);

  const payload = useMemo(() => buildProjectPayload(form, generated), [form, generated]);
  const usableList = useMemo(() => usableProviders(providers), [providers]);
  const docCount = form.ragDocs.length;
  const needsDocsInStep3 = !isMedia && !isDetect && form.method === 'rag';
  const scratchEstimate = useMemo(() => estimateScratch(form.scratch.layers, form.scratch.hidden, form.scratch.ctx, form.scratch.batch, form.scratch.encoding==='bpe'?4096:256), [form.scratch]);

  const setMethod = (method: NewProjectForm['method']) => {
    setForm((current) => ({ ...current, method }));
    setGenerated([]);
    setGenError(null);
  };

  const addDocs = async () => {
    try {
      const paths = await api.pickFiles(['pdf', 'txt', 'md']);
      if (paths.length) setForm((current) => ({ ...current, ragDocs: [...new Set([...current.ragDocs, ...paths])] }));
    } catch (error) {
      toast('تعذّر اختيار الملفات: ' + errorMessage(error), 'error');
    }
  };

  const toggleDpoPair = (index: number, key: keyof DpoPair, value: string) => {
    setForm((current) => ({
      ...current,
      dpoPairs: current.dpoPairs.map((pair, pairIndex) => (pairIndex === index ? { ...pair, [key]: value } : pair)),
    }));
  };

  const validDpoCount = form.dpoEnabled ? form.dpoPairs.filter((pair) => pair.prompt.trim() && pair.chosen.trim() && pair.rejected.trim()).length : 0;

  const generateDistill = async () => {
    if (genBusy) return;
    const dist = form.distill;
    if (!dist.teacherProviderId) { toast('اختر مزود API لنموذج المعلّم أولاً.', 'error'); return; }
    if (!dist.teacherModel) { toast('اختر نموذج المعلّم من قائمة نماذج المزود.', 'error'); return; }
    if (!dist.topic.trim()) { toast('اكتب موضوع التقطير أولاً.', 'error'); return; }
    setGenBusy(true);
    setGenError(null);
    setGenProgress(0);
    try {
      const pairs = await generatePairs({
        providers,
        providerId: dist.teacherProviderId,
        model: dist.teacherModel,
        topic: dist.topic,
        count: dist.count,
        onProgress: setGenProgress,
      });
      setGenerated(pairs);
      toast(`تم توليد ${pairs.length} مثالاً بواسطة ${dist.teacherModel}.`, 'success');
    } catch (error) {
      const message = errorMessage(error);
      setGenError(message);
      setGenerated([]);
      toast('تعذّر توليد الأمثلة: ' + message, 'error');
    } finally {
      setGenBusy(false);
      setGenProgress(0);
    }
  };

  const validateStep0 = (): boolean => {
    if(/[?؟]{3,}|\uFFFD/.test(form.name)){toast('اسم المشروع غير مقروء، أعد كتابته','error');return false;}
    if (!form.name.trim()) { toast('أدخل اسم المشروع أولاً.', 'error'); return false; }
    if (idError) { toast(idError, 'error'); return false; }
    return true;
  };

  const validateStep1 = (): string | null => {
    if (isMedia || isDetect) {
      const lr = Number.parseFloat(form.media.lr);
      if (!Number.isFinite(lr) || lr <= 0) return 'معدل التعلم غير صالح. مثال صحيح: 0.001';
      return null;
    }
    if (form.method === 'finetune') {
      const ft = form.finetune;
      if (!ft.base.trim()) return 'حدّد النموذج الأساسي (من Hugging Face أو مجلد محلي).';
      const lr = Number.parseFloat(ft.lr);
      if (!Number.isFinite(lr) || lr <= 0) return 'معدل التعلم غير صالح. مثال صحيح: 2e-4';
      if (form.ragEnabled && form.ragDocs.length === 0) return 'أضف ملف معرفة واحداً على الأقل لتفعيل RAG، أو أوقف الخيار.';
    }
    if (form.method === 'distill') {
      const dist = form.distill;
      if (!dist.student.trim()) return 'حدّد النموذج الطالب (من Hugging Face أو مجلد محلي).';
      if (dist.mode === 'local') {
        if (!dist.teacher.trim()) return 'حدّد نموذج المعلّم المحلي.';
        if (dist.teacher.trim() === dist.student.trim()) return 'يجب أن يختلف نموذج المعلّم عن نموذج الطالب.';
      } else {
        if (!dist.teacherProviderId) return 'اختر مزود API لنموذج المعلّم.';
        if (!dist.teacherModel) return 'اختر نموذج المعلّم من قائمة نماذج المزود.';
        if (generated.length === 0) return 'ولّد أمثلة التقطير أولاً بالضغط على «توليد الأمثلة» باستخدام المعلّم المحدد.';
      }
    }
    if (form.method === 'rag' && !form.rag.base.trim()) return 'حدّد النموذج الأساسي الذي سيعمل معه RAG.';
    if (form.method === 'rl') {
      if (!form.rl.base.trim()) return 'حدّد النموذج المدرَّب الذي سيُحسَّن بالتعلم المعزز.';
      const lr = Number.parseFloat(form.rl.lr);
      if (!Number.isFinite(lr) || lr <= 0) return 'معدل التعلم غير صالح. مثال صحيح: 1e-5';
    }
    return null;
  };

  const goNext = () => {
    if (step === 0) {
      if (!validateStep0()) return;
      setStep(1);
      return;
    }
    if (step === 1) {
      const error = validateStep1();
      if (error) { toast(error, 'error'); return; }
      setStep(2);
    }
  };

  const goPrev = () => setStep((value) => Math.max(0, value - 1));

  const createProject = async (forceDraft = false) => {
    if (creating) return;
    if (!validateStep0()) { setStep(0); return; }
    let built = buildProjectPayload(form, generated);
    if (!built.ok) {
      toast(built.error, 'error');
      return;
    }
    if (forceDraft) {
      if (!built.draft) { toast('هذه الطريقة تتطلب بيانات جاهزة ولا تدعم حفظها كمسودة فارغة.', 'info'); return; }
    }
    setCreating(true);
    try {
      const isDraft = built.draft;
      const now = Date.now();
      const id = uid('p');
      const cfg = built.cfg;
      if (forceDraft || isDraft) {
        cfg.data = [];
        cfg.datasetIds = [];
      }
      const project: Project = {
        id, avatar, birthday,
        modelId,
        name: form.name.trim(),
        description: form.description.trim(),
        projectType: form.projectType,
        category: typeCard.category,
        modalities: [...typeCard.modalities],
        method: String(cfg.method),
        cfg,
        cfg0: JSON.parse(JSON.stringify(cfg)),
        status: isDraft ? 'draft' : 'queued',
        step: 0, total: 0, phase: '', loss: [], log: [], ev: null, out: null,
        rag: built.rag,
        teach: defaultTeach(),
        hasModel: false,
        created: now, updated: now,
      };
      addProject(project);
      toast(isDraft ? 'حُفظ المشروع كمسودة. أضف بيانات التدريب لاحقاً ثم ابدأ.' : 'أُنشئ المشروع. جارٍ تجهيز التدريب…', 'success');
      navigate(`/projects/${id}`);
      if (!isDraft) {
        await startProject(id);
      }
    } catch (error) {
      toast('تعذّر إنشاء المشروع: ' + errorMessage(error), 'error');
    } finally {
      setCreating(false);
    }
  };

  const summary = useMemo(() => {
    const lines: Array<{ label: string; value: string }> = [];
    const methodKey = isDetect ? 'detect' : isMedia ? (isImage ? 'image' : 'audio') : form.method === 'distill' ? 'distill' : payload.ok ? String(payload.cfg.method) : form.method === 'rag' ? 'none' : form.method;
    const fallbackTitle = METHOD_CARDS.find((item) => item.id === form.method)?.title || form.method;
    lines.push({ label: 'الطريقة', value: METHOD_LABEL[methodKey] || fallbackTitle });
    if (isDetect) {
      lines.push({ label: 'مكتبة التدريب', value: 'PyTorch' });
      lines.push({ label: 'المعمارية', value: form.media.detectArch });
      lines.push({ label: 'أبعاد الصورة', value: `${form.media.size}px` });
      lines.push({ label: 'الدورات · batch', value: `${form.media.epochs} · ${form.media.batch}` });
      lines.push({ label: 'معدل التعلم', value: form.media.lr || '—' });
      lines.push({ label: 'حد الثقة / IoU', value: `${form.media.conf} / ${form.media.iou}` });
    } else if (isMedia) {
      lines.push({ label: 'مكتبة التدريب', value: form.engine === 'torch' ? 'PyTorch' : 'Accelerate' });
      lines.push({ label: 'المعمارية', value: isImage ? form.media.imageArch : form.media.audioArch });
      lines.push({ label: isImage ? 'أبعاد الصورة' : 'معدل العينات', value: isImage ? `${form.media.size}px` : `${form.media.sampleRate} Hz` });
      lines.push({ label: 'الدورات · batch', value: `${form.media.epochs} · ${form.media.batch}` });
      lines.push({ label: 'معدل التعلم', value: form.media.lr || '—' });
    } else if (form.method !== 'rag') {
      lines.push({ label: 'مكتبة التدريب', value: form.engine === 'torch' ? 'PyTorch' : 'Accelerate' });
      if (form.method !== 'scratch') lines.push({ label: 'السياق', value: String(form.context) });
    }
    if (!isMedia && !isDetect && form.method === 'finetune') {
      const ft = form.finetune;
      if (ft.base.trim()) lines.push({ label: 'النموذج الأساسي', value: ft.base.trim() });
      lines.push({ label: 'نوع التدريب', value: ft.type === 'full' ? 'Full FT' : ft.type === 'qlora' ? 'QLoRA' : 'LoRA' });
      if (ft.type !== 'full') lines.push({ label: 'Rank / Alpha', value: `${ft.rank} / ${ft.alpha}` });
      lines.push({ label: 'الدورات · batch', value: `${ft.epochs} · ${ft.batch}` });
      lines.push({ label: 'معدل التعلم', value: ft.lr || '—' });
    } else if (!isMedia && !isDetect && form.method === 'scratch') {
      lines.push({ label: 'المعمارية', value: `${form.scratch.layers} طبقات · ${form.scratch.hidden} خفية · ${form.scratch.heads} رؤوس` });
      lines.push({ label: 'السياق', value: `${form.scratch.ctx} رمز` });
      lines.push({ label: 'المعاملات (تقديري)', value: `${scratchEstimate.paramsLabel} · ~${scratchEstimate.memoryGB} GB` });
    } else if (!isMedia && !isDetect && form.method === 'rl') {
      const rl = form.rl;
      lines.push({ label: 'الخوارزمية', value: rl.algo === 'ppo' ? 'PPO' : 'GRPO' });
      if (rl.base.trim()) lines.push({ label: 'النموذج المدرَّب', value: rl.base.trim() });
      lines.push({ label: 'المجموعة · الرموز', value: `${rl.groupSize} · ${rl.maxNew}` });
      lines.push({ label: 'KL', value: String(rl.kl) });
      lines.push({ label: 'معدل التعلم', value: rl.lr || '—' });
    } else if (!isMedia && !isDetect && form.method === 'distill') {
      const dist = form.distill;
      lines.push({ label: 'نمط التقطير', value: dist.mode === 'local' ? 'محلي' : 'عبر API' });
      if (dist.mode === 'api') lines.push({ label: 'نوع التدريب', value: 'LoRA على الطالب' });
      lines.push({ label: 'المعلّم', value: dist.mode === 'local' ? (dist.teacher || '—') : (dist.teacherModel || '—') });
      if (dist.student.trim()) lines.push({ label: 'الطالب', value: dist.student.trim() });
      if (dist.mode === 'api') lines.push({ label: 'الأمثلة المولّدة', value: `${generated.length} مثال` });
    } else if (!isMedia && !isDetect) {
      if (form.rag.base.trim()) lines.push({ label: 'النموذج الأساسي', value: form.rag.base.trim() });
      lines.push({ label: 'الاسترجاع', value: `أفضل ${form.rag.topk} مقطعاً · ${form.rag.size} رمز` });
    }
    if (!isMedia && !isDetect && form.persona.enabled) lines.push({ label: 'الشخصية', value: `${form.persona.dialect} · ${form.persona.traits.join('، ') || 'طبيعي'}` });
    if (!isMedia && !isDetect && form.dpoEnabled && validDpoCount > 0) lines.push({ label: 'أزواج DPO', value: `${validDpoCount} زوج` });
    if (!isMedia && !isDetect && needExtrasRag(form)) lines.push({ label: 'RAG', value: `${form.ragDocs.length} ملف معرفة` });
    if (needsDocsInStep3 && docCount > 0) lines.push({ label: 'ملفات المعرفة', value: `${docCount} ملف` });
    lines.push({ label: 'بيانات التدريب', value: isMedia || isDetect ? (form.media.folder ? 'مجلد محدد' : 'غير محدد') : `${form.datasetIds.length} مجموعة` });
    return lines;
  }, [form, isMedia, isImage, isDetect, generated, payload, scratchEstimate, validDpoCount, docCount, needsDocsInStep3]);

  const methodCard = METHOD_CARDS.find((item) => item.id === form.method);
  const MethodIcon = methodCard?.icon || Sparkles;

  return (
    <div className="page-inner wizard-page">
      <div className="page-head">
        <div>
          <h1>مشروع جديد</h1>
          <p className="sub">اختر طريقة البناء واضبط الإعدادات ثم أضف بياناتك — ثلاث خطوات فقط.</p>
        </div>
        <Stepper steps={STEPS} current={step} />
      </div>

      <div className="wizard-layout">
        <Card className="wizard-card" pad={false}>
          <div className="wizard-body" ref={wizardBody}>
            {step === 0 && (
              <div className="wizard-pane">
                <div className="pane-head">
                  <h2>نوع المشروع والأساسيات</h2>
                  <p>اختر نوع النموذج أولاً، ثم سمِّ مشروعك واضبط طريقة البناء المناسبة.</p>
                </div>

                <div className="field">
                  <span className="label">نوع المشروع</span>
                  <div className="type-grid">
                    {PROJECT_TYPE_CARDS.map((card) => {
                      const Icon = card.icon;
                      const active = form.projectType === card.id;
                      return (
                        <button
                          type="button"
                          key={card.id}
                          className={cx('method-card', active && 'on')}
                          onClick={() => setProjectType(card.id)}
                          aria-pressed={active}
                        >
                          <span className="method-head">
                            <span className="method-ico"><Icon size={19} /></span>
                            <span className="method-title">
                              <b>{card.title}</b>
                              <i>{card.short}</i>
                            </span>
                            <span className={cx('method-check', active && 'on')}>{active && <Check size={13} />}</span>
                          </span>
                          <span className="method-desc">{card.description}</span>
                          <span className="method-badge">{card.badge}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="two-col">
                  <Field label="اسم المشروع" hint="اسم واضح يساعدك على التمييز بين مشاريعك.">
                    <Input
                      autoFocus
                      placeholder="مثال: مساعد خدمة العملاء — لهجة خليجية"
                      value={form.name}
                      onChange={(event) => patch('name', event.target.value)}
                    />
                  </Field>
                  <Field label="معرّف النموذج (Model ID)" error={idError}
                    hint="اتركه فارغًا لاستخدام المعرّف المقترح. يمكنك تغييره من تفاصيل المشروع.">
                    <Input id="project-model-id" dir={/[\u0600-\u06FF]/.test(form.modelId || suggestion) ? 'auto' : 'ltr'} className="mono" spellCheck={false}
                      aria-label="معرّف النموذج" aria-invalid={!!idError}
                      placeholder={suggestion} value={form.modelId}
                      onChange={(event) => patch('modelId', event.target.value)} />
                  </Field>
                </div>
                {!isMedia && !isDetect ? (
                  <>
                <div className="field">
                  <span className="label">طريقة البناء</span>
                  <div className="method-grid">
                    {METHOD_CARDS.map((method) => {
                      const Icon = method.icon;
                      const active = form.method === method.id;
                      return (
                        <button
                          type="button"
                          key={method.id}
                          className={cx('method-card', active && 'on')}
                          onClick={() => setMethod(method.id)}
                          aria-pressed={active}
                        >
                          <span className="method-head">
                            <span className="method-ico"><Icon size={19} /></span>
                            <span className="method-title">
                              <b>{method.title}</b>
                              <i>{method.short}</i>
                            </span>
                            <span className={cx('method-check', active && 'on')}>{active && <Check size={13} />}</span>
                          </span>
                          <span className="method-desc">{method.description}</span>
                          <span className="method-badge">{method.badge}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="info-strip">
                  <Sparkles size={15} />
                  <span>
                    تحتاج مساعدة في الاختيار؟ <b>Fine-tuning</b> يعلّم نموذجاً جاهزاً بأسلوبك وبياناتك (يتطلب نموذجاً أساسياً من Hugging Face)،
                    {' '}<b>من الصفر</b> يبني نموذجاً صغيراً خاصاً بك بلا نموذج أساسي، <b>التقطير</b> ينقل معرفة نموذج كبير إلى نموذج أصغر،
                    {' '}و <b>RAG</b> يجيب من ملفاتك مباشرة دون تدريب. يمكنك دائماً تعليم النموذج لاحقاً بالمحادثة.
                  </span>
                </div>
                  </>
                ) : (
                  <div className="info-strip">
                    <Sparkles size={15} />
                    <span>
                      {isDetect
                        ? 'يدرّب هذا المشروع نموذج اكتشاف عناصر يحدد مواقع الأشياء داخل الصورة. جهّز صوراً مع توصيف المربعات من محرر التوصيف.'
                        : isImage
                        ? 'يدرّب هذا المشروع مصنّف صور محلياً بـ PyTorch من الصفر. جهّز مجلداً رئيسياً يحتوي على مجلد فرعي لكل فئة باسمها، وستظهر نتائجه وتقييماته داخل صفحة المشروع.'
                        : 'يدرّب هذا المشروع مصنّفاً صوتياً محلياً عبر الطيف الترددي (STFT). جهّز مجلداً رئيسياً يحتوي على مجلد فرعي لكل فئة صوتية باسمها.'}
                    </span>
                  </div>
                )}

                <details className="extra-block">
                  <summary>خيارات إضافية (اختياري)</summary>
                  <div className="extra-body">
                    <div className="two-col">
                      <Field label="تاريخ ميلاد النموذج"><Input type="date" value={birthday} onChange={e => setBirthday(e.target.value)} /></Field>
                      <Field label="صورة النموذج (اختياري)">
                        <div className="profile-actions">
                          {avatar && <img className="model-avatar" src={avatar} alt="" />}
                          <label className="btn">اختيار صورة<input type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={async e => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            const url = URL.createObjectURL(file);
                            try { setAvatar(await logoPng(url)); } catch (err) { toast(errorMessage(err), 'error'); }
                            finally { URL.revokeObjectURL(url); }
                          }} /></label>
                          {avatar && <Button icon={X} aria-label="إزالة الصورة" onClick={() => setAvatar('')} />}
                        </div>
                      </Field>
                    </div>
                    <Field label="وصف مختصر (اختياري)">
                      <Input
                        placeholder="ما الهدف من هذا النموذج؟"
                        value={form.description}
                        onChange={(event) => patch('description', event.target.value)}
                      />
                    </Field>
                  </div>
                </details>
              </div>
            )}

            {step === 1 && (
              <div className="wizard-pane">
                <div className="pane-head">
                  <h2>{isMedia || isDetect ? <typeCard.icon size={18} /> : <MethodIcon size={18} />} إعدادات {isMedia || isDetect ? typeCard.title : methodCard?.title}</h2>
                  <p>{isMedia || isDetect ? typeCard.description : methodCard?.description}</p>
                </div>

                {isDetect ? (
                  <DetectionTrainingConfig step={1} form={form} patchMedia={patchMedia} patchControls={patchControls} />
                ) : isMedia ? (
                  <>
                    {isImage ? (
                      <ImageTrainingConfig
                        step={1}
                        form={form}
                        patchMedia={patchMedia}
                        patchControls={patchControls}
                        patchEngine={(value) => patch('engine', value)}
                        caps={mediaCaps}
                        inspection={imgInspection}
                        setInspection={setImgInspection}
                      />
                    ) : (
                      <AudioTrainingConfig
                        step={1}
                        form={form}
                        patchMedia={patchMedia}
                        patchControls={patchControls}
                        patchEngine={(value) => patch('engine', value)}
                        caps={mediaCaps}
                        inspection={audInspection}
                        setInspection={setAudInspection}
                      />
                    )}
                    <Hardware />
                  </>
                ) : (
                  <>

                <div className="training-tools">
                  <div className="block-row">
                    <span className="label">إعدادات جاهزة</span>
                    <div className="profile-actions">
                      <Button size="sm" variant="soft" icon={Sparkles} disabled={!hw} onClick={() => hw && setForm(applyProfile(form, deviceProfile(hw)))}>يناسب جهازي</Button>
                      <Button size="sm" onClick={() => setForm(applyProfile(form, 'light'))}>خفيف</Button>
                      <Button size="sm" onClick={() => setForm(applyProfile(form, 'medium'))}>متوسط</Button>
                      <Button size="sm" onClick={() => setForm(applyProfile(form, 'high'))}>متقدم</Button>
                    </div>
                  </div>
                  <p className="hint">اقتراح حسب الذاكرة المتاحة. راجع حجم النموذج قبل التشغيل، فالسياق الأطول يستهلك ذاكرة أكبر.</p>
                  {form.method !== 'rag' && (
                    <div className="block-row">
                      <span className="label">مكتبة التدريب</span>
                      <Segmented value={form.engine} onChange={value => patch('engine', value)}
                        options={[{ value: 'torch', label: 'PyTorch' }, { value: 'accelerate', label: 'HF Accelerate' }]} />
                    </div>
                  )}
                  {form.method !== 'scratch' && form.method !== 'rag' && (
                    <Slider label="طول السياق (Context)" value={form.context} min={64} max={32768} step={64} unit="رمز" onChange={value => patch('context', value)} hint="يُطبّق حد النموذج إذا كان أقل من القيمة المختارة." />
                  )}
                  {form.method === 'distill' && (
                    <Slider label="حجم الدفعة (Batch Size)" value={form.distill.batch} min={1} max={64} onChange={batch => patchDistill({ batch })} />
                  )}
                </div>

                {form.method === 'finetune' && (
                  <>
                    <div className="form-block flat">
                      <div className="block-row">
                        <span className="label">نوع التدريب</span>
                        <Segmented
                          value={form.finetune.type}
                          onChange={(value) => patchFt({ type: value })}
                          options={[
                            { value: 'lora', label: 'LoRA' },
                            { value: 'qlora', label: 'QLoRA' },
                            { value: 'full', label: 'Full FT' },
                          ]}
                        />
                      </div>
                      <p className="hint">{FT_TYPE_HINT[form.finetune.type]}</p>
                    </div>

                    <ModelSourceField
                      label="النموذج الأساسي"
                      value={form.finetune.base}
                      onChange={(value) => patchFt({ base: value })}
                      mode={form.finetune.type}
                      hint="معرّف نموذج من Hugging Face (مثل Qwen/Qwen2.5-7B-Instruct أو meta-llama/Llama-3.1-8B-Instruct) أو مسار مجلد نموذج منزّل على جهازك."
                    />

                    <div className="two-col">
                      <Slider label="الدورات (Epochs)" value={form.finetune.epochs} min={1} max={100} unit="دورة" onChange={(value) => patchFt({ epochs: value })} />
                      <Field label="معدل التعلم (Learning Rate)" hint="القيم الشائعة: 2e-4 لـ LoRA وQLoRA، و5e-5 لـ Full FT.">
                        <Input dir="ltr" className="mono" value={form.finetune.lr} onChange={(event) => patchFt({ lr: event.target.value })} placeholder="2e-4" />
                      </Field>
                      {form.finetune.type !== 'full' && (
                        <>
                          <Slider label="رتبة LoRA (Rank)" value={form.finetune.rank} min={4} max={512} step={4} onChange={(value) => patchFt({ rank: value })} hint="قيم أعلى = قدرة تعلم أكبر وذاكرة أكثر." />
                          <Slider label="معامل Alpha" value={form.finetune.alpha} min={8} max={1024} step={8} onChange={(value) => patchFt({ alpha: value })} hint="يُفضّل أن يساوي Alpha ضعف الرتبة تقريباً." />
                        </>
                      )}
                      <Slider label="حجم الدفعة (Batch Size)" value={form.finetune.batch} min={1} max={128} unit="عينة" onChange={(value) => patchFt({ batch: value })} hint="قلّل الحجم عند نقص الذاكرة." />
                      <div className="switch-field">
                        <div>
                          <span className="label">Gradient Checkpointing</span>
                          <p className="hint">يوفر ذاكرة GPU كبيرة أثناء التدريب مقابل وقت أطول قليلاً — مفيد للنماذج الكبيرة.</p>
                        </div>
                        <Switch checked={form.finetune.gradientCheckpointing} onChange={(value) => patchFt({ gradientCheckpointing: value })} label="Gradient Checkpointing" />
                      </div>
                    </div>

                    <PersonaEditor persona={form.persona} onChange={patchPersona} />

                    <div className="extra-block">
                      <div className="extra-head">
                        <div>
                          <b><BookOpen size={14} /> RAG: ربط ملفات معرفة</b>
                          <span>أضف ملفات PDF أو TXT أو MD ليجيب النموذج مستنداً إلى محتواها أثناء الاختبار.</span>
                        </div>
                        <Switch checked={form.ragEnabled} onChange={(value) => patch('ragEnabled', value)} label="تفعيل RAG" />
                      </div>
                      {form.ragEnabled && (
                        <div className="extra-body">
                          <DocsEditor docs={form.ragDocs} onAdd={() => void addDocs()} onRemove={(file) => patch('ragDocs', form.ragDocs.filter((item) => item !== file))} />
                          <div className="two-col">
                            <Slider label="عدد المقاطع المسترجعة (Top-K)" value={form.rag.topk} min={1} max={20} onChange={(value) => patchRag({ topk: value })} />
                            <Slider label="حجم المقطع" value={form.rag.size} min={128} max={4096} step={64} unit="رمز" onChange={(value) => patchRag({ size: value })} />
                          </div>
                        </div>
                      )}
                    </div>

                    <div className={cx('extra-block', form.finetune.type === 'full' && 'is-disabled')}>
                      <div className="extra-head">
                        <div>
                          <b><CircleCheck size={14} /> أزواج التفضيل (DPO)</b>
                          <span>
                            {form.finetune.type === 'full'
                              ? 'أزواج DPO متاحة مع LoRA وQLoRA فقط.'
                              : 'علّم النموذج تفضيل إجابة جيدة على إجابة سيئة لنفس السؤال (Prompt / Chosen / Rejected).'}
                          </span>
                        </div>
                        <Switch
                          checked={form.dpoEnabled && form.finetune.type !== 'full'}
                          disabled={form.finetune.type === 'full'}
                          onChange={(value) => setForm((current) => ({
                            ...current,
                            dpoEnabled: value,
                            dpoPairs: value && current.dpoPairs.length === 0
                              ? [{ prompt: '', chosen: '', rejected: '' }]
                              : current.dpoPairs,
                          }))}
                          label="تفعيل أزواج DPO"
                        />
                      </div>
                      {form.dpoEnabled && form.finetune.type !== 'full' && (
                        <div className="extra-body">
                          <div className="dpo-list">
                            {form.dpoPairs.map((pair, index) => (
                              <div className="dpo-item" key={index}>
                                <div className="dpo-top">
                                  <span>زوج {index + 1}</span>
                                  <button type="button" className="icon-btn" onClick={() => patch('dpoPairs', form.dpoPairs.filter((_, i) => i !== index))} title="حذف الزوج"><Trash2 size={13} /></button>
                                </div>
                                <Textarea rows={2} placeholder="السؤال / الموجّه (Prompt)" value={pair.prompt} onChange={(event) => toggleDpoPair(index, 'prompt', event.target.value)} />
                                <div className="two-col">
                                  <Textarea rows={2} placeholder="الإجابة المفضّلة (Chosen)" value={pair.chosen} onChange={(event) => toggleDpoPair(index, 'chosen', event.target.value)} />
                                  <Textarea rows={2} placeholder="الإجابة المرفوضة (Rejected)" value={pair.rejected} onChange={(event) => toggleDpoPair(index, 'rejected', event.target.value)} />
                                </div>
                              </div>
                            ))}
                          </div>
                          <Button size="sm" icon={Plus} onClick={() => patch('dpoPairs', [...form.dpoPairs, { prompt: '', chosen: '', rejected: '' }])}>إضافة زوج DPO</Button>
                          {form.dpoPairs.length > 0 && <span className="hint">الأزواج المكتملة: {validDpoCount} من {form.dpoPairs.length}</span>}
                        </div>
                      )}
                    </div>
                  </>
                )}

                {form.method === 'scratch' && (
                  <>
                    <ScratchSpeed cfg={{...form.scratch,engine:form.engine}} patch={patchScratch}/>
                    <div className="scratch-estimate">
                      <div><small>حجم النموذج (تقديري)</small><b>{scratchEstimate.paramsLabel}</b></div>
                      <div><small>ذاكرة تقديرية</small><b dir="ltr">~{scratchEstimate.memoryGB} GB</b></div>
                      <div><small>بيانات مطلوبة تقريباً</small><b dir="ltr">{scratchEstimate.tokensLabel} رمز</b></div>
                    </div>
                    <div className="two-col">
                      <Slider label="عدد الطبقات (Layers)" value={form.scratch.layers} min={2} max={48} onChange={(value) => patchScratch({ layers: value })} />
                      <Slider label="البعد الخفي (Hidden Size)" value={form.scratch.hidden} min={64} max={4096} step={64} onChange={(value) => patchScratch({ hidden: value })} />
                      <Slider label="عدد الرؤوس (Heads)" value={form.scratch.heads} min={1} max={64} onChange={(value) => patchScratch({ heads: value })} hint="يُعدَّل تلقائياً ليقبل القسمة على البعد الخفي." />
                      <Slider label="طول السياق (Context)" value={form.scratch.ctx} min={64} max={32768} step={64} unit="رمز" onChange={(value) => patchScratch({ ctx: value })} />
                      <Slider label="حجم الدفعة (Batch Size)" value={form.scratch.batch} min={1} max={64} onChange={batch => patchScratch({ batch })} />
                      <Slider label="الدورات (Epochs)" value={form.scratch.epochs} min={1} max={100} onChange={epochs => patchScratch({ epochs })} />
                    </div>
                    <div className="info-strip">
                      <Sparkles size={15} />
                      <span>التدريب من الصفر لا يحتاج نموذجاً أساسياً أو إنترنت: يُنشئ محرّك التدريب نموذج GPT صغيراً بمعماريتك ويتدرب على ملفات بياناتك (JSONL بصيغة prompt/response أو text).</span>
                    </div>
                    <PersonaEditor persona={form.persona} onChange={patchPersona} />
                  </>
                )}

                {form.method === 'distill' && (
                  <>
                    <div className="block-row">
                      <span className="label">نمط التقطير</span>
                      <Segmented
                        value={form.distill.mode}
                        onChange={(value) => { patchDistill({ mode: value }); setGenError(null); }}
                        options={[
                          { value: 'local', label: 'معلّم محلي' },
                          { value: 'api', label: 'معلّم عبر API' },
                        ]}
                      />
                    </div>
                    <p className="hint">
                      {form.distill.mode === 'local'
                        ? 'يُشغَّل المعلّم والطالب محلياً على جهازك؛ يجب أن يتشاركا نفس المُرمِّز (Tokenizer).'
                        : 'يُستخدم مزود API لتوليد أمثلة (سؤال/جواب) من نموذج معلّم كبير، ثم يُدرَّب نموذج الطالب المحلي (LoRA) على هذه الأمثلة.'}
                    </p>

                    {form.distill.mode === 'local' ? (
                      <>
                        <ModelSourceField label="نموذج المعلّم (Teacher)" value={form.distill.teacher} onChange={(value) => patchDistill({ teacher: value })} mode="distill" hint="نموذج كبير نسبياً، مثل Qwen/Qwen2.5-1.5B-Instruct." />
                        <ModelSourceField label="نموذج الطالب (Student)" value={form.distill.student} onChange={(value) => patchDistill({ student: value })} mode="distill" hint="نموذج أصغر بنفس عائلة المُرمِّز، مثل Qwen/Qwen2.5-0.5B-Instruct." />
                      </>
                    ) : (
                      <>
                        {usableList.length === 0 ? (
                          <div className="alert alert-warning">
                            <CircleAlert size={15} />
                            <span>لا يوجد مزود API جاهز بنماذج محددة. <Link to="/providers" className="link-inline">اربط مزوداً واختر نموذجاً</Link> أولاً.</span>
                          </div>
                        ) : (
                          <div className="two-col">
                            <ProviderTeacherFields
                              providers={providers}
                              providerId={form.distill.teacherProviderId}
                              model={form.distill.teacherModel}
                              onChange={(providerId, model) => patchDistill({ teacherProviderId: providerId, teacherModel: model })}
                            />
                          </div>
                        )}
                        <div className="distill-gen">
                          <div className="two-col">
                            <Field label="موضوع التوليد" hint="مثال: أساسيات التسويق الرقمي، أو أسئلة عملاء متجر ملابس.">
                              <Input
                                placeholder="عن أي موضوع يولّد المعلّم أمثلة التدريب؟"
                                value={form.distill.topic}
                                onChange={(event) => { patchDistill({ topic: event.target.value }); if (generated.length) setGenerated([]); }}
                                disabled={genBusy}
                              />
                            </Field>
                            <Slider label="عدد الأمثلة" value={form.distill.count} min={10} max={200} step={10} unit="مثال" onChange={(value) => patchDistill({ count: value })} disabled={genBusy} />
                          </div>
                          <div className="distill-gen-row">
                            <Button
                              variant="primary"
                              icon={Sparkles}
                              loading={genBusy}
                              disabled={genBusy || usableList.length === 0}
                              onClick={() => void generateDistill()}
                            >
                              {genBusy ? `جارٍ التوليد… ${genProgress}/${form.distill.count}` : 'توليد الأمثلة بواسطة المعلّم'}
                            </Button>
                            {generated.length > 0 && <Tag tone="success"><CircleCheck size={12} /> {generated.length} مثال جاهز للتدريب</Tag>}
                            {genBusy && (
                              <div className="inline-progress"><div className="progress"><i style={{ width: `${(genProgress / form.distill.count) * 100}%` }} /></div></div>
                            )}
                          </div>
                          {genError && <div className="alert alert-danger"><CircleAlert size={15} /><span>{genError}</span></div>}
                          {generated.length > 0 && (
                            <div className="gen-preview">
                              <div><b>س</b><span>{generated[0].prompt}</span></div>
                              <div><b className="a">ج</b><span>{generated[0].response}</span></div>
                              {generated.length > 1 && <small>+ {generated.length - 1} مثالاً آخر…</small>}
                            </div>
                          )}
                        </div>
                        <ModelSourceField label="نموذج الطالب المحلي (Student)" value={form.distill.student} onChange={(value) => patchDistill({ student: value })} mode="lora" hint="النموذج الذي ستدرّبه على أمثلة المعلّم، مثل Qwen/Qwen2.5-3B-Instruct." />
                      </>
                    )}

                    <div className="two-col">
                      <Slider label="حرارة المعلّم (Temperature)" value={form.distill.temp} min={1} max={10} step={0.5} format={(value) => value.toFixed(1)} onChange={(value) => patchDistill({ temp: value })} />
                      <Slider label="وزن تقارب التوزيع (KL)" value={form.distill.kl} min={10} max={100} step={5} unit="٪" onChange={(value) => patchDistill({ kl: value })} />
                      <Slider label="الدورات (Epochs)" value={form.distill.epochs} min={1} max={100} unit="دورة" onChange={(value) => patchDistill({ epochs: value })} />
                    </div>
                  </>
                )}

                {form.method === 'rl' && (
                  <>
                    <div className="block-row">
                      <span className="label">الخوارزمية</span>
                      <Segmented
                        value={form.rl.algo}
                        onChange={(value) => patchRl({ algo: value })}
                        options={[
                          { value: 'grpo', label: 'GRPO' },
                          { value: 'ppo', label: 'PPO' },
                        ]}
                      />
                    </div>
                    <p className="hint">
                      {form.rl.algo === 'ppo'
                        ? 'PPO يحدّث السياسة بنسبة مقصوصة ويقدّر قيمة الحالة، مع عقوبة KL مقابل النموذج المرجعي.'
                        : 'GRPO يولّد عدة إجابات لنفس المطالبة ويقارن مكافآتها داخل المجموعة دون نموذج قيمة منفصل.'}
                    </p>
                    <div className="block-row">
                      <span className="label">نوع النموذج المدرَّب</span>
                      <Segmented
                        value={form.rl.baseKind}
                        onChange={(value) => patchRl({ baseKind: value })}
                        options={[
                          { value: 'hf', label: 'نموذج جاهز / LoRA' },
                          { value: 'scratch', label: 'نموذج من الصفر' },
                        ]}
                      />
                    </div>
                    {form.rl.baseKind === 'hf' ? (
                      <ModelSourceField label="النموذج الأساسي" value={form.rl.base} onChange={(value) => patchRl({ base: value })} mode="lora" hint="نموذج Hugging Face أو مجلد محلي. يُحفظ نسخة مرجعية مجمّدة لحساب KL." />
                    ) : (
                      <Field label="مجلد نموذج من الصفر" hint="اختر مجلد المشروع الذي يحتوي model.pt بعد تدريب سابق.">
                        <div className="block-row">
                          <Input dir="ltr" className="mono" value={form.rl.base} onChange={(event) => patchRl({ base: event.target.value })} placeholder="مسار مجلد النموذج" />
                          <Button onClick={async () => { const dir = await api.pickDir(); if (dir) patchRl({ base: dir }); }}>اختيار المجلد</Button>
                        </div>
                      </Field>
                    )}
                    <div className="two-col">
                      <Field label="معدل التعلم"><Input dir="ltr" value={form.rl.lr} onChange={(event) => patchRl({ lr: event.target.value })} /></Field>
                      <Slider label="الدورات (Epochs)" value={form.rl.epochs} min={1} max={20} unit="دورة" onChange={(value) => patchRl({ epochs: value })} />
                      <Slider label="حجم المجموعة" value={form.rl.groupSize} min={2} max={8} onChange={(value) => patchRl({ groupSize: value })} hint="عدد الإجابات المولَّدة لكل مطالبة." />
                      <Slider label="أقصى رموز للإجابة" value={form.rl.maxNew} min={8} max={128} onChange={(value) => patchRl({ maxNew: value })} />
                      <Slider label="حرارة التوليد" value={form.rl.temperature} min={0.2} max={1.5} step={0.1} format={(value) => value.toFixed(1)} onChange={(value) => patchRl({ temperature: value })} />
                      <Slider label="معامل KL" value={form.rl.kl} min={0} max={0.5} step={0.01} format={(value) => value.toFixed(2)} onChange={(value) => patchRl({ kl: value })} hint="كلما زاد قلّ ابتعاد النموذج عن النسخة المرجعية." />
                    </div>
                    {form.rl.baseKind === 'hf' && (
                      <div className="two-col">
                        <Slider label="LoRA Rank" value={form.rl.rank} min={4} max={64} step={4} onChange={(value) => patchRl({ rank: value, alpha: value * 2 })} />
                        <Slider label="LoRA Alpha" value={form.rl.alpha} min={4} max={128} step={4} onChange={(value) => patchRl({ alpha: value })} />
                      </div>
                    )}
                    <div className="extra-block">
                      <div className="extra-head">
                        <div>
                          <b>مكافآت القواعد</b>
                          <span>تُحسب من نص الإجابة فقط: الطول، كلمة مطلوبة، تعبير نمطي، تطابق تام، أو بادئة/لاحقة.</span>
                        </div>
                        <Switch checked={form.rl.ruleLength} onChange={(value) => patchRl({ ruleLength: value })} label="مكافأة الطول" />
                      </div>
                      <div className="extra-body">
                        {form.rl.ruleLength && (
                          <div className="two-col">
                            <Slider label="أدنى طول" value={form.rl.minLen} min={0} max={200} onChange={(value) => patchRl({ minLen: value })} />
                            <Slider label="أقصى طول" value={form.rl.maxLen} min={8} max={800} onChange={(value) => patchRl({ maxLen: value })} />
                          </div>
                        )}
                        <div className="two-col">
                          <Field label="كلمة مطلوبة"><Input value={form.rl.ruleKeyword} onChange={(event) => patchRl({ ruleKeyword: event.target.value })} /></Field>
                          <Field label="تعبير نمطي"><Input dir="ltr" value={form.rl.ruleRegex} onChange={(event) => patchRl({ ruleRegex: event.target.value })} /></Field>
                          <Field label="تطابق تام"><Input value={form.rl.ruleExact} onChange={(event) => patchRl({ ruleExact: event.target.value })} /></Field>
                          <Field label="بادئة التنسيق"><Input value={form.rl.rulePrefix} onChange={(event) => patchRl({ rulePrefix: event.target.value })} /></Field>
                          <Field label="لاحقة التنسيق"><Input value={form.rl.ruleSuffix} onChange={(event) => patchRl({ ruleSuffix: event.target.value })} /></Field>
                        </div>
                      </div>
                    </div>
                    <Field label="نموذج مكافأة جاهز (اختياري)" hint="مجلد نموذج تصنيف تسلسل محلي. إن تُرك فارغاً يمكن تدريب نموذج مكافأة من أزواج التفضيل.">
                      <div className="block-row">
                        <Input dir="ltr" className="mono" value={form.rl.rewardModel} onChange={(event) => patchRl({ rewardModel: event.target.value })} />
                        <Button onClick={async () => { const dir = await api.pickDir(); if (dir) patchRl({ rewardModel: dir }); }}>اختيار المجلد</Button>
                      </div>
                    </Field>
                    <div className="extra-block">
                      <div className="extra-head">
                        <div>
                          <b>نموذج مكافأة من أزواج التفضيل</b>
                          <span>نفس صيغة DPO: مطالبة، إجابة مفضّلة، وإجابة مرفوضة. يُدرَّب نموذج مكافأة محلي قبل بدء GRPO أو PPO.</span>
                        </div>
                        <Switch
                          checked={form.dpoEnabled}
                          onChange={(value) => setForm((current) => ({
                            ...current,
                            dpoEnabled: value,
                            dpoPairs: value && current.dpoPairs.length === 0 ? [{ prompt: '', chosen: '', rejected: '' }] : current.dpoPairs,
                          }))}
                          label="تفعيل أزواج التفضيل"
                        />
                      </div>
                      {form.dpoEnabled && (
                        <div className="extra-body">
                          <div className="dpo-list">
                            {form.dpoPairs.map((pair, index) => (
                              <div className="dpo-item" key={index}>
                                <div className="dpo-top">
                                  <span>زوج {index + 1}</span>
                                  <button type="button" className="icon-btn" onClick={() => patch('dpoPairs', form.dpoPairs.filter((_, i) => i !== index))} title="حذف الزوج"><Trash2 size={13} /></button>
                                </div>
                                <Textarea rows={2} placeholder="السؤال / الموجّه (Prompt)" value={pair.prompt} onChange={(event) => toggleDpoPair(index, 'prompt', event.target.value)} />
                                <div className="two-col">
                                  <Textarea rows={2} placeholder="الإجابة المفضّلة (Chosen)" value={pair.chosen} onChange={(event) => toggleDpoPair(index, 'chosen', event.target.value)} />
                                  <Textarea rows={2} placeholder="الإجابة المرفوضة (Rejected)" value={pair.rejected} onChange={(event) => toggleDpoPair(index, 'rejected', event.target.value)} />
                                </div>
                              </div>
                            ))}
                          </div>
                          <Button size="sm" icon={Plus} onClick={() => patch('dpoPairs', [...form.dpoPairs, { prompt: '', chosen: '', rejected: '' }])}>إضافة زوج تفضيل</Button>
                        </div>
                      )}
                    </div>
                    <div className="info-strip">
                      <Sparkles size={15} />
                      <span>التعلم المعزز يبدأ من نموذج مدرَّب مسبقاً. أضف مطالبات في الخطوة التالية، ثم اختبر الناتج من صفحة اختبار النموذج أو الدردشة المحلية.</span>
                    </div>
                    <PersonaEditor persona={form.persona} onChange={patchPersona} />
                  </>
                )}

                {form.method === 'rag' && (
                  <>
                    <ModelSourceField label="النموذج الأساسي" value={form.rag.base} onChange={(value) => patchRag({ base: value })} mode="infer" hint="نموذج جاهز من Hugging Face أو مجلد محلي؛ لا يتم تدريبه، بل يُربط بملفات معرفتك (تضيفها في الخطوة التالية)." />
                    <div className="two-col">
                      <Slider label="عدد المقاطع المسترجعة (Top-K)" value={form.rag.topk} min={1} max={20} onChange={(value) => patchRag({ topk: value })} hint="كم مقطعاً من ملفاتك تُرفق مع كل سؤال." />
                      <Slider label="حجم المقطع" value={form.rag.size} min={128} max={4096} step={64} unit="رمز" onChange={(value) => patchRag({ size: value })} hint="أكبر = سياق أوسع لكن أبطأ." />
                    </div>
                    <div className="info-strip">
                      <BookOpen size={15} />
                      <span>RAG فقط لا يتطلب تدريباً: يُنشأ المشروع جاهزاً مباشرة بعد إضافة ملفات المعرفة، ويمكنك اختباره فوراً من صفحة «اختبار النموذج».</span>
                    </div>
                    <PersonaEditor persona={form.persona} onChange={patchPersona} />
                  </>
                )}
                {form.method !== 'rag' && (
                  <div className="extra-block">
                    <div className="extra-head">
                      <div>
                        <b>التحكم بالتدريب ونقاط الحفظ</b>
                        <span>خيارات الإيقاف المبكر وعدد نقاط الحفظ المحتفظ بها.</span>
                      </div>
                    </div>
                    <div className="three-col">
                      <Field label="الإيقاف المبكر (Patience)" hint="0 = معطّل.">
                        <Input type="number" min={0} max={50} value={form.controls.earlyStoppingPatience} onChange={(e) => patchControls({ earlyStoppingPatience: Math.max(0, Number(e.target.value) || 0) })} />
                      </Field>
                      <Field label="نقاط الحفظ المحتفظ بها" hint="الافتراضي 3.">
                        <Input type="number" min={1} max={20} value={form.controls.maxCheckpoints} onChange={(e) => patchControls({ maxCheckpoints: Math.max(1, Number(e.target.value) || 3) })} />
                      </Field>
                      <Field label="الحفظ كل N خطوة" hint="0 = تلقائي.">
                        <Input type="number" min={0} value={form.controls.checkpointSteps} onChange={(e) => patchControls({ checkpointSteps: Math.max(0, Number(e.target.value) || 0) })} />
                      </Field>
                    </div>
                  </div>
                )}
                  </>
                )}
              </div>
            )}

            {step === 2 && (
              <div className="wizard-pane">
                <div className="pane-head">
                  <h2>البيانات والمراجعة</h2>
                  <p>{isDetect ? 'اختر مجلد صور اكتشاف العناصر وراجع التوصيف ثم ملخص المشروع قبل الإنشاء.' : isMedia ? 'اختر مجلد بيانات الصور أو الصوت ثم راجع ملخص المشروع قبل الإنشاء.' : 'أضف بيانات التدريب (أو ملفات المعرفة لـ RAG) ثم راجع ملخص المشروع قبل الإنشاء.'}</p>
                </div>

                {needsDocsInStep3 && (
                  <div className="data-section">
                    <div className="data-head">
                      <div>
                        <b><BookOpen size={15} /> ملفات المعرفة (RAG) <span className="req">مطلوب</span></b>
                        <span>ملفات PDF أو TXT أو MD يجيب النموذج مستنداً إلى محتواها.</span>
                      </div>
                      <Button icon={Upload} onClick={() => void addDocs()}>إضافة ملفات معرفة</Button>
                    </div>
                    <DocsEditor docs={form.ragDocs} onAdd={() => void addDocs()} onRemove={(file) => patch('ragDocs', form.ragDocs.filter((item) => item !== file))} compact />
                  </div>
                )}

                {isDetect ? (
                  <DetectionTrainingConfig step={2} form={form} patchMedia={patchMedia} patchControls={patchControls} />
                ) : isMedia ? (
                  isImage ? (
                    <ImageTrainingConfig
                      step={2}
                      form={form}
                      patchMedia={patchMedia}
                      patchControls={patchControls}
                      patchEngine={(value) => patch('engine', value)}
                      caps={mediaCaps}
                      inspection={imgInspection}
                      setInspection={setImgInspection}
                    />
                  ) : (
                    <AudioTrainingConfig
                      step={2}
                      form={form}
                      patchMedia={patchMedia}
                      patchControls={patchControls}
                      patchEngine={(value) => patch('engine', value)}
                      caps={mediaCaps}
                      inspection={audInspection}
                      setInspection={setAudInspection}
                    />
                  )
                ) : form.method !== 'rag' && (
                  <div className="data-section">
                    <div className="data-head">
                      <div>
                        <b><FileJson size={15} /> بيانات التدريب</b>
                        <span>اختر مجموعة أو أكثر من المكتبة. بدون بيانات يمكن حفظ المشروع كمسودة.</span>
                      </div>
                    </div>
                    <DatasetPicker value={form.datasetIds} onChange={(ids) => patch('datasetIds', ids)} method={form.method === 'finetune' ? form.finetune.type : form.method} />
                  </div>
                )}

                <div className="review-grid">
                  <div className="review-card">
                    <div className="review-head"><span className="review-num">1</span><b>المشروع</b></div>
                    <div className="review-body">
                      <div><span>الاسم</span><b>{form.name.trim() || '—'}</b></div>
                      <div><span>معرّف النموذج</span><b dir="ltr" className="mono">{modelId}</b></div>
                      {form.description.trim() && <div><span>الوصف</span><b>{form.description.trim()}</b></div>}
                      <div><span>نوع المشروع</span><b>{typeCard.title} — {typeCard.short}</b></div>
                      {!isMedia && !isDetect && <div><span>الطريقة</span><b>{methodCard?.title} — {methodCard?.short}</b></div>}
                      {payload.ok && <div><span>نوع التدريب</span><b>{METHOD_LABEL[String(payload.cfg.method)] || payload.cfg.method}</b></div>}
                    </div>
                  </div>
                  <div className="review-card">
                    <div className="review-head"><span className="review-num">2</span><b>الإضافات</b></div>
                    <div className="review-body">
                      {!isMedia && !isDetect && <div><span>اللهجة والشخصية</span><b>{form.persona.enabled ? `${form.persona.dialect} · ${form.persona.traits.join('، ') || 'طبيعي'}` : 'غير مفعّلة'}</b></div>}
                      {!isMedia && !isDetect && (form.method === 'finetune' || form.method === 'rag') && (
                        <div><span>RAG</span><b>{form.method === 'rag' ? `${form.ragDocs.length} ملف معرفة` : form.ragEnabled ? `${form.ragDocs.length} ملف معرفة · Top-K ${form.rag.topk}` : 'غير مفعّل'}</b></div>
                      )}
                      {!isMedia && !isDetect && form.method === 'finetune' && (
                        <div><span>أزواج DPO</span><b>{form.dpoEnabled && form.finetune.type !== 'full' ? `${validDpoCount} زوج` : 'غير مفعّلة'}</b></div>
                      )}
                      {isDetect && <div><span>المعمارية</span><b>{form.media.detectArch}</b></div>}
                      {form.method === 'distill' && form.distill.mode === 'api' && (
                        <div><span>أمثلة المعلّم</span><b>{generated.length} مثال (سؤال/جواب)</b></div>
                      )}
                      <div><span>بيانات التدريب</span><b>{isMedia || isDetect ? (form.media.folder ? 'مجلد محدد' : 'غير محدد') : `${form.datasetIds.length} مجموعة`}</b></div>
                    </div>
                  </div>
                </div>

                {payload.ok ? (
                  <div className={cx('create-note', payload.draft ? 'draft' : 'run')}>
                    {payload.draft ? <Save size={16} /> : <Rocket size={16} />}
                    <div>
                      <b>{payload.draft ? 'سيُحفظ المشروع كمسودة' : 'المشروع جاهز للإنشاء والبدء'}</b>
                      <span>
                        {payload.draft
                          ? 'لم تُضف ملفات بيانات بعد. احفظ المشروع الآن، ثم أضف البيانات أو علّم النموذج بالمحادثة وابدأ التدريب لاحقاً.'
                          : form.method === 'rag'
                            ? 'RAG لا يحتاج تدريباً: سيكون المشروع جاهزاً للاختبار مباشرة مع ملفات معرفتك.'
                            : 'سيبدأ التدريب مباشرة بعد الإنشاء، ويمكنك متابعة التقدم وسجل التدريب من صفحة المشروع.'}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="create-note error">
                    <CircleAlert size={16} />
                    <div>
                      <b>يلزم استكمال الإعدادات</b>
                      <span>{payload.error}</span>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="wizard-foot">
            {step > 0 ? (
              <Button icon={ArrowRight} onClick={goPrev} disabled={creating}>السابق</Button>
            ) : (
              <Button variant="ghost" onClick={() => navigate('/projects')}>إلغاء</Button>
            )}
            <span className="spacer" />
            <span className="wizard-step-label">الخطوة {step + 1} من {STEPS.length}</span>
            {step < 2 ? (
              <Button variant="primary" iconEnd={ArrowLeft} onClick={goNext}>التالي</Button>
            ) : (
              <>
                {(form.method === 'finetune' || form.method === 'scratch' || form.method === 'rl') && !(payload.ok && payload.draft) ? (
                  <Button variant="ghost" icon={Save} onClick={() => void createProject(true)} disabled={creating || (payload.ok && !payload.draft)} title="متاح عندما لا توجد ملفات بيانات">حفظ كمسودة</Button>
                ) : null}
                <Button
                  variant="primary"
                  icon={payload.ok && payload.draft ? Save : Rocket}
                  loading={creating}
                  onClick={() => void createProject(payload.ok && payload.draft)}
                >
                  {payload.ok && payload.draft ? 'حفظ كمسودة' : 'إنشاء وبدء التدريب'}
                </Button>
              </>
            )}
          </div>
        </Card>

        <aside className="wizard-summary">
          <Card>
            <div className="summary-head">
              <span className="summary-ico"><MethodIcon size={18} /></span>
              <div>
                <small>ملخص المشروع</small>
                <h3>{form.name.trim() || 'مشروع بدون اسم'}</h3>
              </div>
            </div>
            <div className="summary-list">
              {summary.map((line) => (
                <div className="summary-row" key={line.label}>
                  <span>{line.label}</span>
                  <b className={/^[\x00-\x7F\s./:-]+$/.test(line.value) ? 'ltr' : undefined} title={line.value}>{line.value}</b>
                </div>
              ))}
            </div>
            <div className={cx('summary-state', payload.ok ? (payload.draft ? 'draft' : 'ok') : 'error')}>
              {payload.ok
                ? payload.draft ? 'سيُحفظ كمسودة — أضف بيانات لاحقاً' : 'جاهز للإنشاء والبدء'
                : payload.error}
            </div>
          </Card>

          <Card className="summary-tip">
            <b><Sparkles size={13} /> هل تعلم؟</b>
            <p>
              {form.method === 'finetune'
                ? 'يمكنك البدء بنموذج صغير مثل Qwen/Qwen2.5-0.5B-Instruct أو 1.5B لتجربة سريعة على جهازك، ثم الانتقال لنموذج أكبر لاحقاً.'
                : form.method === 'scratch'
                  ? 'النماذج الصغيرة (6 طبقات · 256 بعداً) تتدرّب في دقائق على المعالج وتصلح للتجربة والتعلّم.'
                  : form.method === 'rl'
                    ? 'ابدأ بنموذج صغير مدرَّب ومكافأة واضحة مثل كلمة مطلوبة أو طول محدد، ثم راقب متوسط المكافأة وKL أثناء التدريب.'
                  : form.method === 'distill'
                    ? 'أمثلة المعلّم عالية الجودة أهم من كثرتها؛ ابدأ بـ 40-60 مثالاً متنوعاً وراجعها في تبويب «الأمثلة» بعد الإنشاء.'
                    : 'RAG لا يعدّل أوزان النموذج؛ إذا أردت أن يتعلم النموذج أسلوب الإجابة نفسه فاختر Fine-tuning وأضف RAG كإضافة.'}
            </p>
          </Card>
        </aside>
      </div>
    </div>
  );
}

function needExtrasRag(form: NewProjectForm): boolean {
  return form.method === 'finetune' && form.ragEnabled;
}

function DocsEditor({ docs, onAdd, onRemove, compact }: { docs: string[]; onAdd: () => void; onRemove: (file: string) => void; compact?: boolean }) {
  return (
    <div className={cx('docs-editor', compact && 'compact')}>
      {docs.length === 0 ? (
        <div className="docs-empty">لم تُضف ملفات معرفة بعد. الصيغ المدعومة: PDF، TXT، MD.</div>
      ) : (
        <div className="docs-list">
          {docs.map((file) => (
            <span className="doc-chip" key={file} title={file}>
              <BookOpen size={13} />
              <span className="ltr">{file.split(/[\\/]/).pop()}</span>
              <button type="button" onClick={() => onRemove(file)} aria-label="إزالة الملف"><X size={12} /></button>
            </span>
          ))}
        </div>
      )}
      <Button size="sm" icon={Plus} onClick={onAdd}>{compact ? 'إضافة ملفات' : 'إضافة ملفات معرفة'}</Button>
    </div>
  );
}

function ProviderTeacherFields({ providers, providerId, model, onChange }: {
  providers: Record<string, ProviderState>;
  providerId: string;
  model: string;
  onChange: (providerId: string, model: string) => void;
}) {
  const usable = usableProviders(providers);
  const current = providerId ? providers[providerId] : undefined;
  const models = current ? effectiveModels(current) : [];
  const known = models.some((item) => item.id === model);
  return (
    <>
      <Field label="مزود API للمعلّم">
        <Select className="select" value={providerId} onChange={(event) => onChange(event.target.value, '')}>
          <option value="">— اختر المزود —</option>
          {usable.map((provider) => (
            <option key={provider.id} value={provider.id}>{provider.name}</option>
          ))}
        </Select>
      </Field>
      <Field label="نموذج المعلّم" hint={providerId && !models.length ? 'لا توجد نماذج محفوظة لهذا المزود.' : undefined}>
        <Select className="select" value={model} onChange={(event) => onChange(providerId, event.target.value)} disabled={!providerId}>
          <option value="">— اختر النموذج —</option>
          {!known && model && <option value={model}>{model}</option>}
          {models.map((item) => <option key={item.id} value={item.id}>{item.id}</option>)}
        </Select>
      </Field>
    </>
  );
}
