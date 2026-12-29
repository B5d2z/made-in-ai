import spec from '../../backend/architecture.json';
import type { ProjectCfg, Metrics } from '../shared/types';

export type Config = Partial<ProjectCfg>;
export const fields = spec.fields;
type Key = keyof typeof fields;
export const keys=Object.keys(fields) as Key[];
export function options(input:Config) {
  return Object.fromEntries(keys.filter(k=>input[k]!==undefined).map(k=>[k,input[k]])) as Config;
}

export function resolveShape(input:Config){
  const a={...spec.defaults,...options(input)};
  const h=a.hidden, n=a.heads, enc=a.encoding??'bytes';
  return {...a,attention:a.attention??'mha',headDim:a.headDim??h/n,kvHeads:a.kvHeads??(a.attention==='mqa'?1:n),
    intermediate:a.intermediate??spec.ffnMultiplier*h, vocabSize:a.vocabSize??spec.vocab[enc],encoding:enc};
}

export function invalidShape(input:Config):string|null {
  const a=resolveShape(input);
  for(const key of keys){
    const v=a[key], f=fields[key];
    if(v===undefined)continue;
    if(('enum' in f&&!f.enum.includes(String(v)))||(f.type==='boolean'&&typeof v!=='boolean')||
       ('minimum' in f&&(!Number.isFinite(v)||Number(v)<f.minimum))||
       ('maximum' in f&&(!Number.isSafeInteger(v)||Number(v)>f.maximum))||
       ('exclusiveMinimum' in f&&(!Number.isFinite(v)||Number(v)<=f.exclusiveMinimum))||
       ('exclusiveMaximum' in f&&Number(v)>=f.exclusiveMaximum))
      return key==='headDim'?'Set a whole headDim or choose hidden divisible by heads':'Invalid '+key;
  }
  if((a.validationRatio??.1)+(a.testRatio??.1)>=1)return 'Validation + test must be below 1';
  if(a.position==='rope'&&a.headDim%2)return 'RoPE requires an even headDim';
  if(a.attention==='gqa'?(a.kvHeads>=a.heads||a.heads%a.kvHeads):a.kvHeads!==(a.attention==='mqa'?1:a.heads))
    return 'KV heads · MHA = heads · MQA = 1 · GQA = smaller divisor of heads';
  if(a.vocabSize<spec.minVocab[a.encoding]||a.vocabSize>(a.encoding==='bytes'?256:spec.maxVocab))return 'Invalid vocabulary size for '+a.encoding;
  return null;
}

export function planner(input:Config,hw?:Metrics,device='auto'){
  const a=resolveShape(input);
  const {hidden:h,ctx:t,layers:l,intermediate:f,vocabSize:v,heads:n,batch}=a;
  const q=n*a.headDim,kv=a.kvHeads*a.headDim,up=f*(a.activation==='swiglu'?2:1);
  const b=Number(a.bias!==false), norm=h*(1+(a.norm==='rmsnorm'?0:b));
  const block=(h+b)*(q+2*kv+up)+h*(q+f+2*b)+2*norm;
  const params=h*v*(a.tieWeights?1:2)+(a.position==='rope'?0:h*t)+l*block+norm;
  const bytes=(a.precision??(a.fp16?'fp16':'fp32'))==='fp32'?4:2;
  const retained=a.gradient_checkpointing?1:l;
  const per=t*(4*l*h+retained*bytes*(6*h+4*q+2*up+2*n*t)+v*12);
  const weights=params*4, gradients=weights, optimizer=a.optimizer==='sgd'?0:params*8;
  const fixed=weights+gradients+optimizer+2*params;
  const total=fixed+batch*per, gb=1024**3;
  const gpu=device==='cpu'?undefined:hw?.gpus.find(g=>device.endsWith(':'+g.index))??hw?.gpus[0];
  const hybrid=device.startsWith('hybrid');
  const freeRam=hw?Math.max(0,hw.ram-hw.used-Math.max(gb,hw.ram*.07)):undefined;
  const freeVram=gpu?Math.min(gpu.total*.82,gpu.total-gpu.used)*1024**2:undefined;
  const ram=gpu?(hybrid?fixed:weights):total;
  const vram=gpu?total-(hybrid?optimizer:0):0;
  const available=freeVram??freeRam;
  const maxBatch=available===undefined?null:Math.max(0,Math.floor((available*.8-fixed+(hybrid?optimizer:0))/per));
  const warning=!!hw&&(ram>freeRam!*(gpu?1:.8)||vram>(freeVram??0)*.8);
  return {params,weights,gradients,optimizer,activations:batch*per,ram,vram,freeRam,freeVram,warning,maxBatch,
    effectiveBatch:batch*(a.accumulation??1),paramsLabel:params.toLocaleString(),memoryGB:(total/gb).toFixed(2),
    tokensLabel:(params*20).toLocaleString()};
}
