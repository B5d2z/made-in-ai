import { useEffect, useState } from 'react';
import { ProjectTools } from '../components/ProjectTools';
import { useLibrary } from '../services/datasets';
import { Brain, ClipboardList, ChartNoAxesCombined, Check, Circle } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Activity, Database, Layers, Play, Settings, ShieldCheck, Wrench } from 'lucide-react';
import { Button, Card, CardHead, Field, Input, Select, Tag } from '../components/ui';
import { suggestModelId } from '../services/modelIds';
import { TrainModal, TrainMonitor, TrainingSample } from '../components/TrainPanel';
import { PauseTraining, SaveCheckpointButton } from '../components/ProjectTools';
import { DataWizard } from '../components/DataWizard';
import { McpCard } from '../components/McpCard';
import { useAppStore } from '../store/useAppStore';
import { toast } from '../store/useUiStore';
import { architecture, editable, inspect, record, recover, useCenter, validShape } from '../services/mcpCenter';
import { estimateScratch } from '../services/training';
import { api } from '../services/bridge';
import { getLocale } from '../i18n';
import { uid, errorMessage } from '../shared/utils';
import type { Project } from '../shared/types';
import '../styles/mcp.css';

const t=(ar:string,en:string)=>getLocale()==='en'?en:ar;
const labels:Record<string,string>={
  started:'بدأ',ready:'جاهز',stopped:'متوقف',removed:'محذوف',done:'اكتمل',denied:'رُفض',pending:'بانتظار الموافقة',approved:'موافق عليه',failed:'فشل',running:'قيد التنفيذ',
  possible_overfitting:'احتمال فرط التعلّم',high_vram:'استخدام مرتفع لذاكرة البطاقة',non_finite_loss:'قيمة خسارة غير صالحة',
  files:'راجع مسارات البيانات وأعد ربط الملفات المفقودة',environment:'افحص بيئة Python من الإعدادات',
  unstable:'راجع البيانات وخفّض معدل التعلّم',unknown:'راجع سجل المشروع لتحديد السبب'
};
function Shape({p,rows}:{p:Project;rows:number}){
  const [a,set]=useState(()=>architecture(p));
  const estimate=estimateScratch(a.layers,a.hidden,a.ctx,p.cfg.batch,p.cfg.encoding==='bpe'?4096:256);
  const suggestion=rows>=50000?{layers:8,hidden:512,heads:8,ctx:1024}:
    rows>=10000?{layers:6,hidden:256,heads:4,ctx:512}:{layers:4,hidden:128,heads:4,ctx:256};
  const titles={layers:t('الطبقات','Layers'),hidden:t('العرض','Hidden size'),heads:t('الرؤوس','Heads'),ctx:t('السياق','Context')};
  const enabled=editable(p);
  return <Card>
    <CardHead title={t('معمارية النموذج','Architecture')} icon={Layers} hint={!enabled?t('التعديل متاح قبل أول تدريب فقط','Editable before the first run'):undefined}/>
    {enabled&&<div className="row-actions">
      <Button size="sm" icon={Brain} onClick={()=>set(suggestion)}>{t('معاينة اقتراح','Preview suggestion')}</Button>
      <span className="hint">{rows?t('تقدير أولي حسب عدد السجلات','Starting point based on row count'):t('إعداد خفيف للتجربة','Lightweight starting point')} · <bdi>{suggestion.layers} × {suggestion.heads} heads · {suggestion.ctx} ctx</bdi></span>
    </div>}
    <div className="mc-grid">{(Object.keys(titles) as (keyof typeof titles)[]).map(k=>
      <Field key={k} label={titles[k]}><Input type="number" disabled={!enabled} value={a[k]||''} onChange={e=>set({...a,[k]:Number(e.target.value)})}/></Field>)}</div>
    <div className="mc-flow" dir="ltr"><b>Input · {a.ctx}</b><span>→</span><b>{a.layers} × {a.heads} heads</b><span>→</span><b>{a.hidden} hidden</b></div>
    <div className="row-actions">
      {validShape(a)?<span className="hint">≈ {estimate.params.toLocaleString()} {t('معامل','parameters')} · {estimate.memoryGB} GB</span>
      :<span role="alert">{t('الطبقات 1–48، الرؤوس 1–64، السياق 64–32768 والعرض 32–4096 ويقبل القسمة على الرؤوس','Layers 1–48, heads 1–64, context 64–32768, width 32–4096 divisible by heads')}</span>}
      {enabled&&<Button disabled={!validShape(a)} onClick={()=>{
        const cfg={...p.cfg,...a};
        useAppStore.getState().patchProject(p.id,{cfg,cfg0:{...cfg}});
        record(uid(),'configure_architecture',p.id,'done');
        toast(t('حُفظت المعمارية','Architecture saved'),'success');
      }}>{t('حفظ المعمارية','Save architecture')}</Button>}
    </div>
  </Card>
}

function Samples({sample}:{sample?:string}){
  const [items,remember]=useState<string[]>([]);
  const [selected,pick]=useState('');
  useEffect(()=>{if(sample)remember(old=>[sample,...old.filter(x=>x!==sample)].slice(0,8))},[sample]);
  if(!sample)return null;
  return <Card>
    <CardHead title={t('عينات التدريب','Training samples')} icon={Database} hint={t('آخر 8 عينات أثناء فتح المركز · محلية فقط','Last 8 samples while open · local only')}/>
    <TrainingSample text={selected||sample} historical={!!selected}/>
    <div className="row-actions"><Button size="sm" variant={!selected?'primary':'soft'} onClick={()=>pick('')}>{t('مباشر','Live')}</Button>
    {items.slice(1).map((x,i)=><Button key={i} size="sm" variant={x===selected?'primary':'soft'} onClick={()=>pick(x)}>{i+1}</Button>)}</div>
  </Card>
}

function Workspace({p}:{p:Project}){
  const plan=useCenter(s=>s.plans[p.id]);
  const [draft,review]=useState<Project|null>(null);
  const [rate,change]=useState(String(p.metrics?.lr??p.cfg.lr??0.0003));
  const navigate=useNavigate();
  const active=p.status==='training', info=inspect(p), recovery=recover(p);
  const library=useLibrary();
  useEffect(()=>{void useLibrary.getState().refresh()},[p.id]);
  const linked=(!active&&!complete&&plan?plan.datasetIds:p.cfg.datasetIds)??[];
  const datasets=library.items.filter(d=>linked.includes(d.id));
  const rows=datasets.reduce((n,d)=>n+d.rows,0);
  const invalid=datasets.reduce((n,d)=>n+d.invalid,0);
  const duplicates=datasets.reduce((n,d)=>n+d.duplicates,0);
  const ready=!!(linked.length||p.cfg.data?.length||p.cfg.pairs?.length);
  const started=p.step>0||active||p.hasModel;
  const complete=p.status==='ready'&&!!p.hasModel;
  const done=t('مكتمل','Completed'), wait=t('لم يبدأ','Not started'),reviewLabel=t('يحتاج مراجعة','Review');
  const steps=[
    [Database,t('تحليل البيانات','Data analysis'),!ready?wait:!linked.length?t('مصادر محلية','Local inputs'):!library.loaded?t('جارٍ الفحص','Checking'):!library.ok||datasets.length!==linked.length||!rows||datasets.some(d=>d.status==="warnings")||invalid||duplicates?reviewLabel:done],
    [Brain,t('المعمارية','Architecture'),p.method==='scratch'&&!validShape(architecture(p))?reviewLabel:done],
    [ClipboardList,t('خطة التدريب','Training plan'),active||complete?done:plan?.blockers.length?reviewLabel:plan?t('بانتظار الموافقة','Awaiting approval'):t('إعداد','Configure')],
    [Play,t('التنفيذ','Execution'),complete?done:active?p.paused?t('مؤقت','Paused'):t('يعمل','Running'):p.status==='failed'?t('فشل','Failed'):started?t('متوقف','Stopped'):wait],
    [ChartNoAxesCombined,t('التقييم','Evaluation'),p.ev?done:wait]
  ] as const;
  const [stage,choose]=useState(active||p.status==='failed'?3:complete?4:plan?2:0);
  useEffect(()=>{if(active)choose(3)},[active]);
  useEffect(()=>{if(plan&&!active&&!complete)choose(2)},[plan]);
  const estimate=p.method==='scratch'?estimateScratch(architecture(p).layers,architecture(p).hidden,architecture(p).ctx,plan?.batch??p.cfg.batch,p.cfg.encoding==='bpe'?4096:256):null;
  const fork=()=>{
    const s=useAppStore.getState();
    const id=uid('p'),name=p.name+' · '+t('استعادة','Recovery');
    const cfg={...p.cfg,batch:recovery.suggestedBatch,resume:false,continuous:false};
    s.addProject({id,name,modelId:suggestModelId(name,s.projects),method:p.method,projectType:p.projectType,
      cfg,cfg0:structuredClone(cfg),rag:p.rag,status:'draft',step:0,total:0,phase:'',loss:[],log:[],ev:null,
      out:null,hasModel:false,created:Date.now(),updated:Date.now()});
    record(uid(),'recovery_draft',id,'done');
    navigate('/projects/'+id);
  };
  const changeRate=async()=>{
    const key=uid();
    try{
      await api.studio('setLearningRate',{id:p.id,rate:Number(rate)});
      record(key,'set_learning_rate',p.id,'done');
      toast(t('أرسل الطلب للخطوة التالية. راقب المعدل الفعلي في الرسم','Requested for next step. Check actual rate in chart'),'success');
    }catch(e){record(key,'set_learning_rate',p.id,'failed');toast(errorMessage(e),'error')}
  };
  return <>
    <Card>
      <CardHead title={p.name} icon={Activity} hint={p.method} actions={<Tag tone={active?'success':'silver'}>{p.status}</Tag>}/>
      <h3>{t('مسار تدريب النموذج','AI Training Workflow')}</h3>
      <div className="workflow">{steps.map(([Icon,name,status],i)=>
        <button key={i} type="button" aria-current={stage===i?'step':undefined} data-done={status===done} onClick={()=>choose(i)}>
          <Icon size={19}/><strong>{i+1} · {name}</strong>
          <small>{status===done?<Check size={13}/>:<Circle size={9}/>}{status}</small>
        </button>)}</div>
      <div className="mc-grid">{[
        [t('المعاملات','Parameters'),info.parameters?(info.estimated?'≈ ':'')+info.parameters.toLocaleString():'—'],
        [t('الخسارة','Loss'),info.loss?.toFixed(4)],[t('خسارة التحقق','Validation'),info.validation?.toFixed(4)],
        [t('الخطوة','Step'),p.step+' / '+(p.total||'—')]
      ].map(([k,v])=><div className="mc-stat" key={k}><small>{k}</small><strong dir="ltr">{v??'—'}</strong></div>)}</div>
      {info.warnings.map(w=><Tag key={w} tone="warning">{t(labels[w],w.replaceAll('_',' '))}</Tag>)}
      {stage===0&&<div className="wf-detail">
        <strong>{t('تقرير المكتبة','Library report')}</strong>
        {linked.length>0&&library.ok?<><p>{rows.toLocaleString()} {t('سجل','records')} · {invalid} {t('غير صالح','invalid')} · {duplicates} {t('مكرر','duplicates')}</p>
        {datasets.map(d=><Tag key={d.id} tone={d.status==='warnings'?'warning':'silver'}><bdi>{d.name}</bdi></Tag>)}
        {datasets.length!==linked.length&&<p>{t('بعض المجموعات غير متاحة','Some datasets are missing')}</p>}</>:<p>{t('اختر مجموعة من المكتبة لعرض تقرير الجودة','Select a library dataset to see its quality report')}</p>}
        <Button size="sm" onClick={()=>navigate('/datasets')}>{t('فتح المكتبة','Open library')}</Button>
      </div>}
      {stage===1&&p.method!=='scratch'&&<p className="hint">{t('المعمارية يحددها النموذج الأساسي','Architecture inherited from the base model')}</p>}
      {stage===2&&estimate&&<p className="hint">{t("ذاكرة تقديرية","Estimated memory")} · <bdi>{estimate.memoryGB} GB</bdi></p>}
      {stage===2&&<p dir="ltr" className="hint">LR {info.learningRate??'—'} · Batch {plan?.batch??p.cfg.batch??'—'} · Epochs {plan?.epochs??p.cfg.epochs??'—'}</p>}
      {stage===4&&<p dir="ltr" className="hint">PPL {p.ev?.ppl??p.metrics?.ppl??'—'} · Accuracy {p.ev?.accuracy??p.metrics?.val_acc??'—'} · F1 {p.ev?.f1??'—'}</p>}
      <div className="row-actions">
        {!active&&!(stage===2&&plan)&&p.method!=='none'&&<Button icon={Play} variant="primary" disabled={p.status==='queued'} onClick={()=>review(p)}>{t('تخطيط التدريب','Plan training')}</Button>}
        <Button onClick={()=>navigate('/projects/'+p.id)}>{t('فتح المشروع','Open project')}</Button>
      </div>
    </Card>
    {stage===1&&p.method==='scratch'&&<Shape rows={rows} key={JSON.stringify(architecture(p))} p={p}/>}
    {stage===4&&complete&&((p.cfg.base||p.cfg.student)&&!['audio','image','detect'].includes(p.method)?<ProjectTools project={p}/>:<Card><p>{t('لا تتوفر نسخة أساسية للمقارنة المباشرة. استخدم نتائج التقييم المحفوظة.','No baseline available. Compare saved evaluation results.')}</p><Button onClick={()=>navigate('/evals')}>Benchmarks</Button></Card>)}
    {stage===2&&plan&&!active&&<Card>
      <CardHead title={t('آخر خطة اقترحها المساعد','Last assistant plan')} icon={Layers}/>
      <div className="row-actions">{datasets.map(d=><Tag key={d.id}><bdi>{d.name}</bdi></Tag>)}</div>
      <p dir="ltr">Epochs {plan.epochs} · Batch {plan.batch} · {plan.rows.toLocaleString()} {t('سجل من المكتبة','library rows')}</p>
      {plan.blockers.map((b,i)=><p className="hint" key={i}>{b}</p>)}
      <Button disabled={!!plan.blockers.length||p.status==='queued'} onClick={()=>review({...p,cfg:{...p.cfg,...{epochs:plan.epochs,batch:plan.batch,datasetIds:plan.datasetIds,skipPrevious:plan.skipPrevious}}})}>{t('مراجعة الخطة','Review plan')}</Button>
    </Card>}
    {p.status==='failed'&&<Card>
      <CardHead icon={Wrench} title={t('اقتراح التعافي','Smart recovery')} hint={t('تشخيص تقديري من آخر رسائل السجل','Suggested from recent log entries')}/>
      <p>{t(recovery.issue==='memory'?(recovery.canRetry?'خفّض حجم الدفعة لتقليل الذاكرة':'حرّر الذاكرة أو اختر نموذجًا أصغر'):labels[recovery.issue],recovery.action)}</p>
      {recovery.canRetry&&<Button onClick={fork}>{t('مسودة استعادة جديدة','New recovery draft')} · Batch {recovery.suggestedBatch}</Button>}
      {recovery.issue==='environment'&&<Button onClick={()=>navigate('/settings')}>{t('الإعدادات','Settings')}</Button>}
      {recovery.issue==='files'&&<Button onClick={()=>navigate('/datasets')}>{t('مكتبة البيانات','Datasets')}</Button>}
    </Card>}
    {stage===3&&active&&<Card>
      <CardHead title={t('التحكم المباشر','Live controls')} icon={Settings}/>
      {!p.stop&&<div className="row-actions">
        <PauseTraining project={p}/><SaveCheckpointButton project={p}/>
        <Button variant="danger" onClick={()=>{if(confirm(t('إنهاء التدريب الحالي؟','Stop this run?')))void useAppStore.getState().stopProject(p.id)}}>{t('إيقاف','Stop')}</Button>
      </div>}
      {p.method==='scratch'&&!p.stop&&<div className="mc-rate">
        <Field label={t('معدل التعلّم الأساسي','Base learning rate')}><Input type="number" min={1e-7} max={0.01} step="any" value={rate} onChange={e=>change(e.target.value)}/></Field>
        <Button disabled={!(Number(rate)>=1e-7&&Number(rate)<=.01)} onClick={()=>void changeRate()}>{t('تطبيق في الخطوة التالية','Apply next step')}</Button>
      </div>}
    </Card>}
    {stage===3&&active&&<Samples sample={p.metrics?.sample}/>}
    {(stage===3||stage===4)&&(active||p.loss.length>0)&&<TrainMonitor project={p} hideSample/>}
    {draft&&!active&&<TrainModal project={draft} protect onClose={()=>review(null)}/>}
  </>
}

export default function McpCenter(){
  const projects=useAppStore(s=>s.projects);
  const {events,proposal}=useCenter();
  const summary=(s:typeof events[number]['summary'])=>s?[
    s.epochs&&t('دورات ','Epochs ')+s.epochs,s.batch&&t('دفعة ','Batch ')+s.batch,s.datasets?.join(', '),
    s.action,s.count&&t('عدد ','Count ')+s.count,s.rate&&'LR '+s.rate,s.outcome&&t(labels[s.outcome]||s.outcome,s.outcome)
  ].filter(Boolean).join(' · '):'';
  const [id,set]=useState('');
  const [wizard,open]=useState(false);
  const [topic,topicSet]=useState('');
  const [count,num]=useState(30);
  const navigate=useNavigate();
  const p=projects.find(x=>x.id===id)??projects.find(x=>x.status==='training')??projects[0];
  return <div className="page-inner mc-center">
    <div className="page-head"><div><h1>{t('مركز نشاط MCP','MCP Activity Center')}</h1><p className="sub">{t('من إعداد البيانات إلى تقييم النموذج','From dataset preparation to model evaluation')}</p></div>
      {p&&<Select value={p.id} onChange={e=>set(e.target.value)}>{projects.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</Select>}
    </div>
    <div className="mc-layout">
      <div className="mc-stack">
        {p?<Workspace key={p.id} p={p}/>:<Card><CardHead icon={Layers} title={t('ابدأ مشروعك الأول','Start your first project')} hint={t('أنشئ مشروعًا لمراجعة البيانات وتخطيط التدريب ومتابعة النتائج هنا.','Create a project to review data, plan training and follow results here.')}/><Button variant="primary" onClick={()=>navigate('/new')}>{t('مشروع جديد','New project')}</Button></Card>}
        <Card>
          <CardHead title={t('إنشاء البيانات بالذكاء الاصطناعي','AI Dataset Builder')} icon={Database} hint={t('راجع المصدر والمزوّد قبل التوليد أو التنزيل','Review the source and provider before generation or download')}/>
          {proposal?<p dir="auto">{proposal.repo||proposal.topic} · {proposal.count}</p>:<div className="mc-rate">
            <Field label={t('الموضوع','Topic')}><Input value={topic} onChange={e=>topicSet(e.target.value)} maxLength={500}/></Field>
            <Field label={t('عدد الأمثلة','Examples')}><Input type="number" min={1} max={2000} value={count} onChange={e=>num(Number(e.target.value))}/></Field>
          </div>}
          <div className="row-actions"><Button disabled={!proposal&&(!topic.trim()||!Number.isInteger(count)||count<1||count>2000)} onClick={()=>open(true)}>{t('مراجعة وتجهيز البيانات','Review dataset')}</Button>
            {proposal&&<Button variant="ghost" onClick={()=>useCenter.setState({proposal:undefined})}>{t('تجاهل المقترح','Dismiss proposal')}</Button>}
            <Button variant="ghost" onClick={()=>navigate('/datasets')}>Hugging Face</Button>
          </div>
        </Card>
      </div>
      <div className="mc-stack">
        <McpCard project={p}/>
        <Card><CardHead title={t('طلبات الجلسة','Session activity')} icon={ShieldCheck} actions={<Button size="sm" variant="ghost" onClick={()=>useCenter.setState({events:[]})}>{t('مسح','Clear')}</Button>}/>
          {!events.length&&<p className="hint">{t('ستظهر طلبات المساعد هنا دون نصوص التدريب أو الرموز الخاصة.','Assistant requests appear here without training text or tokens.')}</p>}
          <div className="mc-events">{events.map(e=><Button key={e.key} variant="ghost" disabled={!projects.some(x=>x.id===e.projectId)} onClick={()=>set(e.projectId!)}>
            <span dir="ltr">{e.name}<small>{new Date(e.at).toLocaleTimeString()} · {projects.find(x=>x.id===e.projectId)?.name||'MCP'}</small><small dir="auto">{summary(e.summary)}</small></span>
            <Tag tone={e.summary?.outcome==='failed'||e.status==='failed'?'danger':e.status==='done'||e.summary?.outcome==='ready'?'success':'warning'}>{t(labels[e.summary?.outcome||e.status]||e.status,e.summary?.outcome||e.status)}</Tag>
          </Button>)}</div>
        </Card>
      </div>
    </div>
    {wizard&&<DataWizard kind="train" proposal={proposal??{topic,count}} onClose={()=>open(false)} onDone={()=>{useCenter.setState({proposal:undefined});open(false)}}/>}
  </div>
}
