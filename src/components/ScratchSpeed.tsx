import {useState} from 'react';
import {Zap, Scale, Target, BrainCircuit, Gauge, Timer} from 'lucide-react';
import {Button, Switch, Segmented, Progress} from './ui';
import {getLocale} from '../i18n';
import {api,isNativeBridge} from '../services/bridge';
import {errorMessage} from '../shared/utils';
import type {ProjectCfg, ScratchOptions, TrainMetrics} from '../shared/types';
import '../styles/scratch-speed.css';

type Input=ScratchOptions & Partial<Pick<ProjectCfg,'layers'|'heads'|'hidden'|'batch'|'epochs'|'ctx'|'engine'>>;
type Trial={batch:number;fp16:boolean;tps:number};
type Result={device:string;best:Trial;trials:Trial[]};
const tr=(ar:string,en:string)=>getLocale()==='en'?en:ar;

export function ScratchSpeed({cfg,patch,locked=false}:{cfg:Input;patch:(value:ScratchOptions)=>void;locked?:boolean}){
  const [busy,setBusy]=useState(false);
  const [report,setReport]=useState<{key:string;data:Result}>();
  const [error,setError]=useState('');
  const mode=cfg.performance??'manual';
  const {layers,hidden,heads,batch,ctx,engine,encoding}=cfg;
  const request={layers,hidden,heads,batch,ctx,engine,encoding};
  const key=JSON.stringify(request);
  const data=report?.key===key?report.data:null;
  const modes=[
    {value:'fast',icon:Zap,label:tr('سريع','Fast'),hint:tr('تجربة مختصرة حتى 100 خطوة لكل مرحلة في الدورة. قد تتجاوز جزءًا من البيانات.','Preview up to 100 steps per stage per epoch. Some data may be skipped.')},
    {value:'balanced',icon:Scale,label:tr('متوازن','Balanced'),hint:tr('دفعة تناسب الذاكرة وسياق أقصر في الدورات الأولى، ثم السياق الكامل.','Memory-aware batches with shorter early contexts and full context later.')},
    {value:'quality',icon:Target,label:tr('جودة عالية','High quality'),hint:tr('السياق الكامل في كل دورة، مع ضبط الدفعة حسب الذاكرة.','Use full context throughout and adapt batch size to memory.')},
    {value:'auto',icon:BrainCircuit,label:tr('تلقائي','Auto'),hint:tr('يقيس السرعة قبل التدريب ويختار الدفعة والدقة الأسرع من التجارب الناجحة.','Measure throughput before training and use the fastest successful batch and precision.')}
  ] as const;
  async function measure(){
    setBusy(true);setReport(undefined);setError('');
    try{const data=await api.studio<Result>('scratchSpeed',request);setReport({key,data})}
    catch(e){setError(errorMessage(e))}
    finally{setBusy(false)}
  }
  return <div className="scratch-speed">
    <div className="ss-top"><strong>{tr('أداء التدريب','Training performance')}</strong>
      <Button variant="ghost" size="sm" icon={Gauge} loading={busy} disabled={!isNativeBridge||!batch} onClick={()=>void measure()}>{tr('قياس سريع','Quick benchmark')}</Button>
    </div>
    <div className="ss-modes">{modes.map(item=><Button key={item.value} icon={item.icon} aria-pressed={mode===item.value} variant={mode===item.value?'primary':'soft'} onClick={()=>patch({performance:item.value})}>{item.label}</Button>)}</div>
    <span className="hint">{modes.find(item=>item.value===mode)?.hint??tr('إعدادات المشروع اليدوية محفوظة حتى تختار وضعًا.','Existing manual settings remain until you choose a mode.')}</span>
    {locked?<small className="hint">{tr('يتبع الترميز نقطة الحفظ. تغيير الدفعة أو الوضع قد يعيد عدّ الخطوات.','Resume keeps the tokenizer. Changing batch or mode may reset step counts.')}</small>:
      <div className="ss-top"><span>{tr('ترميز النص','Tokenizer')}</span>
        <Segmented<'bpe'|'bytes'> value={encoding||'bytes'} onChange={encoding=>patch({encoding})} options={[{value:'bpe',label:'BPE · 4096'},{value:'bytes',label:'UTF-8'}]}/>
      </div>}
    {mode!=='auto'&&engine!=='accelerate'&&<div className="ss-top"><span>{tr('دقة مختلطة','Mixed precision')} · FP16 / CUDA</span><Switch label="FP16" checked={!!cfg.fp16} onChange={fp16=>patch({fp16})}/></div>}
    {error&&<span role="alert">{error}</span>}
    {data&&<div className="ss-results">
      <strong dir="ltr">{data.device.toUpperCase()} · Batch {data.best.batch} · {data.best.fp16?'FP16':'FP32'} · {data.best.tps.toLocaleString()} tok/s</strong>
      <small className="hint">{tr('تقدير ببيانات اصطناعية، دون تعديل أوزان المشروع.','Synthetic estimate. Project weights are unchanged.')}</small>
      {data.trials.map(x=><div className="ss-line" key={x.batch+String(x.fp16)}><span dir="ltr">{x.fp16?'FP16':'FP32'} × {x.batch}</span><Progress value={100*x.tps/Math.max(1,data.best.tps)}/><b>{x.tps.toLocaleString()}</b></div>)}
    </div>}
  </div>
}

export function TrainingProfile({profile:p}:{profile:NonNullable<TrainMetrics['profile']>}){
  const rows:[string,number][]=[[tr('التجهيز','Setup'),p.prepare_s],[tr('تحميل الدفعات','Batch loading'),p.batch_s],[tr('الحساب','Compute'),p.compute_s],[tr('التحقق','Validation'),p.validation_s],[tr('الحفظ','Saving'),p.save_s]];
  const total=rows.reduce((n,row)=>n+row[1],0)||1;
  return <details className="tm-more"><summary><Timer size={15}/> {tr('تحليل وقت التدريب','Training profiler')} · {p.precision} · {p.encoding}</summary>
    <div className="ss-results"><small dir="ltr">{p.mode} · Vocab {p.vocab.toLocaleString()}</small>
      {rows.map(([label,value])=><div key={label} className="ss-line"><span>{label}</span><Progress value={100*value/total}/><b dir="ltr">{value.toFixed(2)} s</b></div>)}
    </div></details>;
}