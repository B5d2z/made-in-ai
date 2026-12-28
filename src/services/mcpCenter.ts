import { create } from 'zustand';
import type { Project } from '../shared/types';
import { estimateScratch } from './training';

export type Architecture={layers:number;hidden:number;heads:number;ctx:number};
export type Proposal={topic?:string;repo?:string;count:number};
export type Plan={projectId:string;epochs:number;batch:number;datasetIds:string[];skipPrevious:boolean;blockers:string[];rows:number};
export type Summary={epochs?:number;batch?:number;datasets?:string[];count?:number;action?:string;rate?:number;outcome?:string};
type Entry={summary?:Summary;key:string;name:string;projectId?:string;at:number;status:string};
type Center={events:Entry[];plans:Record<string,Plan>;proposal?:Proposal};
export const useCenter=create<Center>(()=>({events:[],plans:{}}));
export function record(key:string,name:string,projectId?:string,status='running',summary?:Summary){
  useCenter.setState(s=>({events:[{key,name,projectId,at:s.events.find(e=>e.key===key)?.at??Date.now(),status,summary},...s.events.filter(x=>x.key!==key)].slice(0,100)}));
}
export function architecture(p:Project):Architecture{
  const {layers=6,hidden=256,heads=4,ctx=256}=p.cfg;
  return {layers,hidden,heads,ctx};
}
export function editable(p:Project){
  return p.method==='scratch'&&p.status==='draft'&&!p.hasModel&&!p.out&&!('growFrom' in p.cfg && p.cfg.growFrom);
}
export function validShape(a:Architecture){
  return [[a.layers,1,48],[a.hidden,32,4096],[a.heads,1,64],[a.ctx,64,32768]]
    .every(([x,min,max])=>Number.isInteger(x)&&x>=min&&x<=max)&&a.hidden%a.heads===0;
}
export function inspect(p:Project){
  const m=p.metrics, a=architecture(p);
  const estimate=p.method==='scratch'?estimateScratch(a.layers,a.hidden,a.ctx,p.cfg.batch):undefined;
  const loss=p.loss.at(-1), validation=m?.val_loss??p.ev?.loss;
  const history=(m?.series||[]).filter(x=>x.val_loss!=null).slice(-3);
  const warnings:string[]=[];
  if(loss!=null&&!Number.isFinite(loss)) warnings.push('non_finite_loss');
  if(history.length===3&&history[2].loss<history[0].loss&&history[2].val_loss!>history[1].val_loss!&&history[1].val_loss!>history[0].val_loss!) warnings.push('possible_overfitting');
  if(m?.vram_total&&m.vram&&m.vram/m.vram_total>.9) warnings.push('high_vram');
  return {method:p.method,architecture:estimate?a:undefined,parameters:m?.params??estimate?.params,
    estimated:m?.params==null&&!!estimate,trainable:m?.trainable_params,loss,validation,
    learningRate:m?.lr??p.cfg.lr,checkpointStep:m?.last_checkpoint_step,warnings};
}
export function recover(p:Project){
  const log=p.log.slice(-15).join(' ').toLowerCase();
  const batch=p.cfg.batch??1;
  const issue=/out of memory|cuda oom|memoryerror|نفاد الذاكرة/.test(log)?'memory':
    /no such file|filenotfound|محذوف|مساره/.test(log)?'files':
    /no module named|modulenotfound|importerror/.test(log)?'environment':
    /nan\b|non.finite/.test(log)?'unstable':'unknown';
  const suggestedBatch=issue==='memory'?Math.max(1,Math.floor(batch/2)):batch;
  const actions={memory:batch>1?'Reduce batch size':'Free memory or use a smaller model',files:'Relink missing inputs',environment:'Check the Python environment',unstable:'Review data and reduce learning rate',unknown:'Review the project log'};
  return {issue,action:actions[issue],suggestedBatch,canRetry:issue==='memory'&&batch>1&&!p.stop&&p.status==='failed'};
}
