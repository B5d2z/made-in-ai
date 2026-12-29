import { useState,useEffect } from 'react';
import { Cpu, Layers, SlidersHorizontal, Settings2 } from 'lucide-react';
import { fields,invalidShape,planner,resolveShape,type Config } from '../services/architecture';
import { getLocale } from '../i18n';
import { api } from '../services/bridge';
import { useAppStore } from '../store/useAppStore';
import { Button, Field, Input, Select, Switch } from './ui';
import type { Metrics } from '../shared/types';

const mb=(bytes?:number)=>bytes===undefined?'—':(bytes/1048576).toLocaleString(undefined,{maximumFractionDigits:1})+' MiB';
const t=(ar:string,en:string)=>getLocale()==='en'?en:ar;

export function ResourcePlan({cfg,patch}:{cfg:Config;patch?:(p:Config)=>void}){
  const [hw,set]=useState<Metrics>();
  const device=useAppStore(s=>s.settings.device);
  useEffect(()=>{
    let live=true;
    const refresh=()=>{if(!document.hidden&&api.studio)void api.studio<Metrics>('hardware').then(x=>{if(live)set(x)}).catch(()=>{if(live)set(undefined)})};
    refresh();
    const timer=setInterval(refresh,6000);
    return ()=>{live=false;clearInterval(timer)};
  },[]);
  const problem=invalidShape(cfg);
  if(problem)return <p role="alert" dir="auto">{problem}</p>;
  const p=planner(cfg,hw,device);
  return <section className="arch-budget">
    <strong><Cpu size={16}/> {t('تقدير الموارد','Resource estimate')}</strong>
    <div className="arch-grid">
      {[[t('المعاملات','Parameters'),p.paramsLabel],['FP32 · '+t('الأوزان','Weights'),mb(p.weights)],['RAM',mb(p.ram)+' / '+mb(p.freeRam)],['VRAM',mb(p.vram)+' / '+mb(p.freeVram)]].map(([label,value])=><div key={label}><small>{label}</small><b dir="ltr">{value}</b></div>)}
    </div>
    <small dir="ltr">Gradients {mb(p.gradients)} · Optimizer {mb(p.optimizer)} · Activations {mb(p.activations)} · Effective batch {p.effectiveBatch}</small>
    {!hw&&<small>{t('لم تتوفر قراءة الجهاز بعد','Hardware reading unavailable')}</small>}
    {p.warning&&<div role="alert">{t('قد لا تكفي الذاكرة المتاحة. قلّل السياق أو العرض أو حجم الدفعة.','Available memory may be insufficient. Reduce context, width or batch.')}
      {patch&&p.maxBatch!==null&&p.maxBatch>0&&p.maxBatch<(cfg.batch??8)&&<Button size="sm" onClick={()=>patch({batch:p.maxBatch!})}>Batch {p.maxBatch}</Button>}
    </div>}
  </section>;
}

type Key=keyof typeof fields;
const levels=[Layers,SlidersHorizontal,Settings2];
export function ArchitectureEditor({cfg,patch}:{cfg:Config;patch:(p:Config)=>void}){
  const [level,set]=useState(0);
  const a=resolveShape(cfg);
  const number=(key:Key,label:string,auto=false)=>{
    const field=fields[key];
    const value=cfg[key]??(auto?'':a[key]??('default' in field?field.default:''));
    return <Field key={key} label={label}><Input dir="ltr" type="number" step={field.type==='integer'?1:'any'}
      placeholder={String(a[key]??'')} value={String(value)} onChange={e=>patch({[key]:!e.target.value&&auto?undefined:Number(e.target.value)})}/></Field>;
  };
  const select=(key:Key,label:string)=>{
    const field=fields[key];
    if(!('enum' in field))return null;
    return <Field key={key} label={label}><Select value={String(cfg[key]??(key==='precision'&&cfg.fp16?'fp16':field.default))}
      onChange={e=>patch({[key]:e.target.value,...(key==='attention'?{kvHeads:undefined}:{}),
        ...(key==='encoding'?{vocabSize:undefined,tokenizerPath:undefined}:{}),...(key==='precision'?{fp16:e.target.value==='fp16'}:{})})}>
      {field.enum.map(x=><option key={x} value={x}>{x.toUpperCase()}</option>)}</Select></Field>;
  };
  return <section className="arch-editor">
    <div className="row-actions">{levels.map((Icon,i)=><Button key={i} icon={Icon} size="sm" variant={level===i?'primary':'soft'} onClick={()=>set(i)}>
      {[t('مبسّط','Simple'),t('متقدم','Advanced'),t('خبير','Expert')][i]}</Button>)}</div>
    {level===0&&<div className="row-actions">{[[3,128,4,256],[6,256,4,512],[8,512,8,1024]].map(([layers,hidden,heads,ctx],i)=>
      <Button key={i} size="sm" onClick={()=>patch({layers,hidden,heads,ctx,kvHeads:undefined,headDim:undefined,intermediate:undefined,attention:'mha'})}>
        {[t('تجربة','Tiny'),t('متوازن','Balanced'),t('موسّع','Large')][i]} · {layers}L / {hidden}D</Button>)}</div>}
    <div dir="ltr" className="hint">{a.layers} layers · {a.hidden} hidden · {a.heads} Q / {a.kvHeads} KV × {a.headDim} · FFN {a.intermediate} · {a.ctx} ctx</div>
    <div className="arch-grid">
      {level>0&&<>
        {number('layers',t('الطبقات','Layers'))}{number('hidden','Hidden size')}{number('ctx',t('السياق','Context'))}
        {select('attention','Attention')}{number('heads','Attention heads')}
        {a.attention==='gqa'&&number('kvHeads','KV heads')}
        {number('headDim','Head dimension',true)}{number('intermediate','FFN intermediate',true)}
        {select('activation','Activation')}{select('norm','Normalization')}{select('position','Position')}
        {number('dropout','Dropout')}
        <Switch label="Bias" checked={a.bias!==false} onChange={bias=>patch({bias})}/>
        <Switch label="Weight tying" checked={!!a.tieWeights} onChange={tieWeights=>patch({tieWeights})}/>
      </>}
      {number('batch',t('الدفعة','Batch'))}{number('epochs',t('الدورات','Epochs'))}
      {select('encoding','Tokenizer')}
      {a.encoding!=='bytes'&&!cfg.tokenizerPath&&number('vocabSize',t('المفردات المستهدفة','Target vocabulary'),true)}
      {level===2&&<>
        {number('lr','Learning rate')}{number('accumulation','Gradient accumulation')}
        {select('optimizer','Optimizer')}{select('lr_scheduler','Scheduler')}{number('warmup_steps','Warmup steps')}
        {cfg.performance!=='auto'&&select('precision','Precision')}
        {number('seed','Seed')}{number('validationRatio','Validation (0–1)')}{number('testRatio','Test (0–1)')}
        <Switch label="Gradient checkpointing" checked={!!cfg.gradient_checkpointing} onChange={gradient_checkpointing=>patch({gradient_checkpointing})}/>
      </>}
    </div>
    {a.encoding==='bpe'&&<div className="row-actions"><Button size="sm" onClick={async()=>{
      if(cfg.tokenizerPath){patch({tokenizerPath:undefined,vocabSize:undefined});return}
      const [path]=await api.pickFiles(['json']);
      if(path)patch({tokenizerPath:path});
    }}>{cfg.tokenizerPath?t('إلغاء الربط','Unlink'):t('ربط مُرمّز المختبر','Link Lab tokenizer')}</Button><bdi>{cfg.tokenizerPath}</bdi></div>}
    <ResourcePlan cfg={cfg} patch={patch}/>
  </section>;
}
