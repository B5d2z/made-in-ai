import { getLocale } from '../i18n';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Boxes, Check, CircleAlert, CircleCheck, Copy, FileJson, FlaskConical, FolderOpen, Info, PlusCircle, Rocket, Terminal,
} from 'lucide-react';
import { Button, Card, CardHead, EmptyState, Field, Input, MethodBadge, Tag } from '../components/ui';
import type { Project } from '../shared/types';
import { cx, errorMessage, relativeTime } from '../shared/utils';
import { api } from '../services/bridge';
import { useAppStore } from '../store/useAppStore';
import { toast } from '../store/useUiStore';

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

function usageSnippet(project: Project): { code: string; note: string } {
  const out = project.out || '';
  const method = String(project.cfg.method || project.method);
  const base = typeof project.cfg.base === 'string' ? project.cfg.base : '';
  if (project.method === 'scratch') {
    return {
      code: `from trainer import answer, load_model\n\nmodel = load_model(r"${out}")\nprint(answer(model, {"text": "Hello", "max": 80}))`,
      note: 'نماذج «من الصفر» تستخدم معمارية GPT الداخلية للمحرّك (model.pt + meta.json) ولا تُحمَّل بـ transformers؛ استخدمها عبر التطبيق أو حمّل الأوزان في كود PyTorch خاص بك.',
    };
  }
  if (method === 'lora' || method === 'qlora' || method === 'dpo') {
    return {
      code: `from transformers import AutoTokenizer, AutoModelForCausalLM\nfrom peft import PeftModel\n\nbase = "${base}"\nout = r"${out}"\n\ntokenizer = AutoTokenizer.from_pretrained(base)\nmodel = AutoModelForCausalLM.from_pretrained(base)\nmodel = PeftModel.from_pretrained(model, out)\nmodel.eval()\n\nprompt = "مرحباً، كيف يمكنني مساعدتك؟"\ninputs = tokenizer(prompt, return_tensors="pt")\nprint(tokenizer.decode(model.generate(**inputs, max_new_tokens=120)[0], skip_special_tokens=True))`,
      note: 'مجلد التصدير يحتوي محوّل PEFT (adapter) فقط — حمّله فوق النموذج الأساسي نفسه المستخدم في التدريب.',
    };
  }
  return {
    code: `from transformers import AutoTokenizer, AutoModelForCausalLM\n\nout = r"${out}"\ntokenizer = AutoTokenizer.from_pretrained(out)\nmodel = AutoModelForCausalLM.from_pretrained(out)\nmodel.eval()\n\nprompt = "مرحباً، كيف يمكنني مساعدتك؟"\ninputs = tokenizer(prompt, return_tensors="pt")\nprint(tokenizer.decode(model.generate(**inputs, max_new_tokens=120)[0], skip_special_tokens=True))`,
    note: 'مجلد التصدير يحتوي النموذج كاملاً (أوزان + مُرمِّز + إعدادات) ويمكن تحميله مباشرة بـ transformers في أي مشروع Python.',
  };
}

export function Deploy() {
  const navigate = useNavigate();
  const projects = useAppStore((state) => state.projects);
  const exportProject = useAppStore((state) => state.exportProject);

  const usable = useMemo(
    () => projects
      .filter((project) => project.status === 'ready' && project.out && project.hasModel)
      .sort((a, b) => b.updated - a.updated),
    [projects],
  );

  const [selectedId, setSelectedId] = useState(() => usable[0]?.id || '');
  const [apiPort, setApiPort] = useState(8765);
  const [apiRunning, setApiRunning] = useState(false);
  useEffect(() => {
    if (!usable.length) { if (selectedId) setSelectedId(''); return; }
    if (!usable.some((project) => project.id === selectedId)) setSelectedId(usable[0].id);
  }, [usable, selectedId]);

  const selected = usable.find((project) => project.id === selectedId) || usable[0] || null;
  const english = getLocale()==='en';
  const command = `$body = @{dir='${(selected?.out||'').replaceAll("'", "''")}';text='Hello'} | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:${apiPort}/generate' -ContentType 'application/json; charset=utf-8' -Body $body -Headers @{Authorization=('Bearer ' + ([System.Net.NetworkCredential]::new('', (Read-Host 'API token' -AsSecureString)).Password))}`;
  useEffect(()=>{
    const refresh=()=>void api.localApi('status').then(s=>{setApiRunning(s.running);if(s.port)setApiPort(s.port)}).catch(()=>setApiRunning(false));
    refresh();
    window.addEventListener('focus',refresh);
    return ()=>window.removeEventListener('focus',refresh);
  },[]);
  const snippet = selected ? usageSnippet(selected) : null;

  const copy = async (text: string, label: string) => {
    const ok = await copyText(text);
    if (ok) toast(`تم نسخ ${label}.`, 'success'); else toast('تعذّر النسخ إلى الحافظة.', 'error');
  };

  const openFolder = async (project: Project) => {
    try {
      await api.libOpen(project.out || project.dir || '');
    } catch {
      toast('تعذّر فتح المجلد.', 'error');
    }
  };

  const handleExport = async (project: Project) => {
    await exportProject(project.id);
  };

  const handleFormatExport = async (project: Project, format: 'safetensors' | 'onnx' | 'torchscript' | 'export') => {
    if (!project.out) return;
    try {
      if (format === 'onnx') {
        const caps = await api.studio<{ onnx?: boolean }>('optionalDeps').catch(() => ({ onnx: false }));
        if (!caps.onnx) {
          toast('تصدير ONNX يحتاج حزمة اختيارية. يمكن تثبيتها الآن لهذا الجهاز ثم إعادة التصدير.', 'info');
          const installed = await api.envInstallOptional(['onnx', 'onnxscript']);
          if (!installed) {
            toast('تعذّر تثبيت حزمة ONNX الاختيارية. ثبّتها لاحقاً ثم أعد المحاولة.', 'error');
            return;
          }
          toast('تم تثبيت حزمة ONNX الاختيارية.', 'success');
        }
      }
      const dest = await api.pickDir();
      if (!dest) return;
      const result = await api.studio<{ path: string }>('exportLm', { dir: project.out, dest, format });
      toast('تم التصدير إلى: ' + result.path, 'success');
    } catch (error) {
      toast('تعذّر التصدير: ' + errorMessage(error), 'error');
    }
  };

  return (
    <div className="page-inner deploy-page">
      <div className="page-head">
        <div>
          <h1>النشر والتصدير</h1>
          <p className="sub">انسخ النموذج المدرَّب (الأوزان والمُرمِّز والإعدادات) إلى أي مجلد خارج التطبيق لاستخدامه في مشاريعك أو مشاركته مع فريقك.</p>
        </div>
        <div className="head-actions">
          <Button icon={Boxes} onClick={() => navigate('/models')}>عرض النماذج</Button>
        </div>
      </div>

      {usable.length === 0 ? (
        <Card className="fill-card">
          <EmptyState
            icon={Rocket}
            title="لا توجد نماذج جاهزة للتصدير"
            text="أكمل تدريب مشروع أولاً. بعد اكتمال التدريب يصبح النموذج قابلاً للاختبار والتصدير بصيغة transformers (أو GGUF عبر llama.cpp)."
            action={(
              <div className="row-actions center">
                <Button variant="primary" icon={PlusCircle} onClick={() => navigate('/new')}>إنشاء مشروع جديد</Button>
                <Button onClick={() => navigate('/projects')}>عرض المشاريع</Button>
              </div>
            )}
          />
        </Card>
      ) : (
        <div className="deploy-layout">
          <div className="deploy-main">
            <Card className="deploy-list-card" pad={false}>
              <div className="deploy-list-head">
                <div className="ds-card-title">
                  <span className="card-head-icon"><Rocket size={15} /></span>
                  <h3>النماذج الجاهزة</h3>
                  <span className="card-head-hint">{usable.length} نموذج · اختر نموذجاً لتصديره</span>
                </div>
              </div>
              <div className="deploy-list">
                {usable.map((project) => {
                  const active = selected?.id === project.id;
                  const base = typeof project.cfg.base === 'string' ? project.cfg.base : '';
                  return (
                    <article className={cx('deploy-row', active && 'active')} key={project.id}>
                      <button type="button" className="deploy-row-main" onClick={() => setSelectedId(project.id)}>
                        <span className="deploy-row-ico"><Boxes size={18} /></span>
                        <span className="deploy-row-text">
                          <span className="deploy-row-title">
                            <b>{project.name}</b>
                            <MethodBadge method={project.method} />
                            <Tag tone="success"><CircleCheck size={11} /> جاهز</Tag>
                          </span>
                          <span className="deploy-row-sub ltr">{base || '—'}</span>
                          <span className="deploy-row-meta">
                            <span>Loss <b dir="ltr">{project.ev ? project.ev.loss.toFixed(4) : '—'}</b></span>
                            {['image', 'audio'].includes(project.method) ? (
                              <span>الدقة <b dir="ltr">{project.ev?.accuracy != null ? `${(project.ev.accuracy * 100).toFixed(1)}%` : '—'}</b></span>
                            ) : project.method === 'detect' ? (
                              <span>mAP50 <b dir="ltr">{project.ev?.map50 != null ? project.ev.map50.toFixed(3) : '—'}</b></span>
                            ) : (
                              <span>Perplexity <b dir="ltr">{project.ev ? project.ev.ppl.toFixed(2) : '—'}</b></span>
                            )}
                            <span>خطوات <b dir="ltr">{project.total || project.step || '—'}</b></span>
                            <span>اكتمل {relativeTime(project.updated)}</span>
                          </span>
                        </span>
                      </button>
                      <div className="deploy-row-actions">
                        <Button variant="primary" size="sm" icon={Rocket} onClick={() => void handleExport(project)}>تصدير</Button>
                        {!['image', 'audio', 'detect'].includes(project.method) && (
                          <>
                            <Button size="sm" title="سيُطلب اختيار مجلد الوجهة" onClick={() => void handleFormatExport(project, 'safetensors')}>SafeTensors</Button>
                            <Button size="sm" title="سيُطلب اختيار مجلد الوجهة" onClick={() => void handleFormatExport(project, 'torchscript')}>TorchScript</Button>
                            <Button size="sm" onClick={() => void handleFormatExport(project, 'export')}>PyTorch Export · PT2</Button>
                            <Button size="sm" title="سيُطلب اختيار مجلد الوجهة" onClick={() => void handleFormatExport(project, 'onnx')}>ONNX</Button>
                          </>
                        )}
                        <Button size="sm" icon={FolderOpen} onClick={() => void openFolder(project)}>فتح المجلد</Button>
                        <Button size="sm" variant="ghost" icon={Copy} onClick={() => void copy(project.out || '', 'مسار النموذج')} title="نسخ مسار النموذج" aria-label="نسخ مسار النموذج" />
                        <Button size="sm" variant="ghost" icon={FlaskConical} onClick={() => navigate((['image', 'audio'].includes(project.method) ? '/projects/' : '/test?model=') + project.id)} title="اختبار النموذج" aria-label="اختبار النموذج" />
                      </div>
                      {active && project.out && (
                        <div className="deploy-row-path">
                          <FileJson size={13} />
                          <code className="ltr" dir="ltr" title={project.out}>{project.out}</code>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </Card>

            {selected && snippet && (
              <Card className="deploy-usage">
                <CardHead
                  title="مثال استخدام النموذج المصدَّر"
                  icon={Terminal}
                  hint={<span className="ltr">{selected.modelId}</span>}
                  actions={<Button size="sm" variant="ghost" icon={Copy} onClick={() => void copy(snippet.code, 'الكود')}>نسخ الكود</Button>}
                />
                <pre className="deploy-code ltr"><code>{snippet.code}</code></pre>
                <p className="deploy-note"><Info size={13} /> {snippet.note}</p>
              </Card>
            )}
          </div>

          <aside className="deploy-side">
            <Card>
              <CardHead title="واجهة API محلية" icon={Terminal} hint="127.0.0.1 فقط" />
              <p className="hint">شغّل خادماً محلياً يستقبل POST /generate مع text وdir. لا يستمع على الشبكة الخارجية.</p>
              <Field label="المنفذ"><Input disabled={apiRunning} type="number" min={1024} max={65535} value={apiPort} onChange={(e) => setApiPort(Number(e.target.value) || 8765)} /></Field>
              <div className="row-actions">
                <Button variant="primary" disabled={apiRunning} onClick={async () => {
                  try {
                    const status = await api.localApi('start', { port: apiPort });
                    setApiRunning(status.running); if(status.port)setApiPort(status.port);
                    toast(`واجهة API تعمل على المنفذ ${status.port}.`, 'success');
                  } catch (error) {
                    toast(errorMessage(error), 'error');
                  }
                }}>تشغيل</Button>
                <Button disabled={!apiRunning} onClick={async () => {
                  const status = await api.localApi('stop');
                  setApiRunning(status.running);
                }}>إيقاف</Button>
              </div>
              {apiRunning && <>
                <p className="hint">{english?'Keep the token private. It changes on restart. Copy the PowerShell example first, then copy the token and paste it at the prompt.':'رمز الجلسة خاص ويتغير عند إعادة التشغيل. انسخ مثال PowerShell أولًا، ثم انسخ الرمز والصقه عند طلبه.'}</p>
                <div className="row-actions">
                  <Button size="sm" icon={Copy} onClick={async()=>{
                    try { await api.localApi('copyToken'); toast(english?'Token copied':'نُسخ رمز الجلسة','success'); }
                    catch {setApiRunning(false);toast('API offline','error');}
                  }}>{english?'Copy token':'نسخ رمز الجلسة'}</Button>
                  {selected?.out && <Button size="sm" variant="ghost" icon={Terminal} onClick={()=>void copy(command,'PowerShell')}>{english?'Copy PowerShell example':'نسخ مثال PowerShell'}</Button>}
                </div>
              </>}
            </Card>
            <Card>
              <CardHead title="كيف يعمل التصدير؟" icon={Rocket} />
              <ol className="deploy-steps">
                <li>
                  <span className="deploy-step-num">1</span>
                  <div><b>اختر النموذج</b><span>حدّد النموذج الجاهز من القائمة (LoRA، QLoRA، Full FT، تقطير، أو من الصفر).</span></div>
                </li>
                <li>
                  <span className="deploy-step-num">2</span>
                  <div><b>اضغط «تصدير»</b><span>اختر مجلد الوجهة، وسيُنسخ مجلد النموذج كاملاً إليه دون حذف النسخة الأصلية.</span></div>
                </li>
                <li>
                  <span className="deploy-step-num">3</span>
                  <div><b>استخدمه خارج التطبيق</b><span>حمّله بـ transformers (أو PEFT لمحوّلات LoRA) كما في المثال المجاور.</span></div>
                </li>
              </ol>
            </Card>

            <Card>
              <CardHead title="ماذا يتضمن مجلد التصدير؟" icon={FileJson} />
              <ul className="deploy-includes">
                <li><Check size={13} /> أوزان النموذج أو محوّل LoRA/QLoRA</li>
                <li><Check size={13} /> ملفات المُرمِّز (Tokenizer) والإعدادات</li>
                <li><Check size={13} /> ملف <code className="ltr">meta.json</code> بوصف النموذج وطريقته</li>
                <li><Check size={13} /> إعدادات التدريب المستخدمة</li>
              </ul>
            </Card>

            <Card className="deploy-gguf">
              <CardHead title="التحويل إلى GGUF" icon={Boxes} />
              <p>
                لتشغيل النموذج عبر <b>Ollama</b> أو <b>llama.cpp</b> على أجهزة محدودة الذاكرة، صدّر النموذج أولاً ثم حوّل المجلد إلى GGUF باستخدام
                {' '}<code className="ltr">llama.cpp/convert_hf_to_gguf.py</code>. أما محوّلات LoRA فتُدمج مع النموذج الأساسي قبل التحويل.
              </p>
            </Card>

            <div className="eval-tip">
              <CircleAlert size={14} />
              <p>مشاريع RAG فقط لا تملك أوزاناً جديدة لتصديرها؛ يمكنك اختبارها من صفحة «اختبار النموذج» أو نسخ ملفات معرفتها من صفحة المكتبة.</p>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
