import { api } from './bridge';
import { useAppStore } from '../store/useAppStore';
import { buildProjectPayload, initialNewProjectForm } from './training';
import { isLanguageTask, canResumeTraining } from '../shared/taskMetrics';
import { compatible } from './datasets';
import { getLocale } from '../i18n';
import { suggestModelId } from './modelIds';
import { uid } from '../shared/utils';
import type { DatasetMeta, Project } from '../shared/types';

const state = useAppStore.getState;
const list = () => api.datasets<DatasetMeta[]>('list');
const describe = (p:Project) => ({
  projectId:p.id, name:p.name, modelId:p.modelId, method:p.method, status:p.status,
  paused:!!p.paused, stopping:!!p.stop, hasModel:!!p.hasModel, datasetIds:p.cfg.datasetIds||[],
  epochs:p.cfg.epochs, batch:p.cfg.batch, step:p.step, total:p.total
});

const unsubscribe = api.onMcp?.(async ({key,name,args}) => {
  if (!state().ready || state().bootError) return {error:'Application not ready'};
  const en = getLocale()==='en';
  const approve = (message:string) => api.approveMcp?.(key,message,en?'Allow once':'سماح لمرة واحدة',en?'Cancel':'إلغاء');
  const denied = {error:'Denied or expired'};
  if (name==='list_projects') return {projects:state().projects.map(describe)};
  if (name==='list_datasets') return {datasets:(await list()).map(({id,name,kind,category,rows,size,status})=>({id,name,kind,category,rows,size,status}))};
  if (name==='hardware') {
    const {device,gpu,ram,free,cpu,cores,torch} = await api.hwInfo();
    return {device,gpu,ram,free,cpu,cores,torch};
  }
  if (name==='create_project' && args.name) {
    if (/[\r\n\t]/.test(args.name)) return {error:'Use a single-line project name'};
    const form = initialNewProjectForm();
    form.method='scratch';
    form.name=args.name.trim();
    const built=buildProjectPayload(form);
    if (!built.ok) return {error:'Invalid project'};
    if (!await approve((en?'Create a text model draft':'إنشاء مسودة نموذج نصي من الصفر')+'\n'+form.name)) return denied;
    const id=uid('p'), now=Date.now();
    const project:Project={id,modelId:suggestModelId(form.name,state().projects),name:form.name,projectType:form.projectType,
      method:'scratch',cfg:built.cfg,cfg0:structuredClone(built.cfg),rag:built.rag,status:'draft',
      step:0,total:0,phase:'',loss:[],log:[],ev:null,out:null,hasModel:false,created:now,updated:now};
    state().addProject(project);
    return describe(project);
  }
  if (name==='unload_model') {
    if (!await approve(en?'Unload the active chat model?':'فك تحميل نموذج الدردشة الحالي؟')) return denied;
    return {unloaded:await api.chatUnload()};
  }
  const current=()=>state().projects.find(item=>item.id===args.projectId);
  const p=current();
  if (!p) return {error:'Unknown project'};
  const {id,cfg}=p;
  const label=p.name+' ('+id+')\n';
  if (name==='training_status') {
    const m=p.metrics;
    return {...describe(p),loss:p.loss.at(-1),validationLoss:m?.val_loss??p.ev?.loss,ppl:m?.ppl??p.ev?.ppl,
      epoch:m?.epoch,tokens:m?.tokens,tokensPerSecond:m?.tps,elapsed:m?.elapsed,eta:m?.eta,
      ram:m?.ram,vram:m?.vram,lastCheckpointStep:m?.last_checkpoint_step};
  }
  if (name==='ask_model' && args.text) {
    if (!isLanguageTask(p.method)||!p.hasModel||!p.out||p.status==='training') return {error:'Text model unavailable'};
    if (!await approve(label+(en?'Send to local model':'إرسال للنموذج المحلي')+'\n'+args.text)) return denied;
    if(current()!==p) return {error:'Project changed'};
    return {text:await api.chatGen({dir:p.out,text:args.text,system:cfg.system,max:256})};
  }
  if (name==='control_training') {
    if (p.status!=='training'||p.stop) return {error:'No active run'};
    const actionLabel=({pause:'إيقاف مؤقت',resume:'متابعة التدريب',checkpoint:'طلب حفظ نقطة',stop:'إيقاف التدريب'} as Record<string,string>)[args.action||''];
    if (!await approve(label+(en?'Training action · '+args.action:actionLabel))) return denied;
    const latest=current();
    if (latest?.status!=='training'||latest.stop||latest.cfg!==cfg) return {error:'Run changed'};
    if (args.action==='checkpoint') {
      await api.studio('saveCheckpoint',{id});
      return {checkpointRequested:true};
    }
    if (args.action==='stop') {
      state().patchProject(id,{stop:true,paused:false});
      try { await api.stopTrain(id); }
      catch { state().patchProject(id,{stop:false,paused:latest.paused});return {error:'Stop failed'}; }
      return {stopRequested:true};
    }
    const paused=await api.studio<boolean>('pause',{id,paused:args.action==='pause'});
    if(current()?.status==='training') state().patchProject(id,{paused});
    return {paused};
  }
  if (name!=='start_training'||p.method==='none'||p.status==='training'||p.status==='queued') return {error:'Cannot start this project'};
  const ids=args.datasetIds??cfg.datasetIds??[];
  const media=!isLanguageTask(p.method);
  if(media&&args.datasetIds) return {error:'Use existing media project data'};
  const skipPrevious=args.datasetIds ? true : !!cfg.skipPrevious;
  if (!ids.length&&(skipPrevious||(!cfg.data?.length&&!cfg.pairs?.length))) return {error:'Select training data first'};
  const library=ids.length?await list():[];
  const selected=ids.map(ds=>library.find(d=>d.id===ds));
  if(selected.some(d=>!d||d.kind!=='train'||!compatible(d.category,p.method))) return {error:'Missing or incompatible training data'};
  const resume=canResumeTraining(p);
  if (p.hasModel&&!resume) return {error:'Check model files before resuming'};
  const next={...cfg,epochs:args.epochs??cfg.epochs??3,batch:args.batch??cfg.batch??4,
    datasetIds:ids,skipPrevious,resume,continuous:false};
  const data=selected.map(d=>d?.name).join(', ');
  const decision=resume?(en?'Resume training':'استئناف التدريب'):(en?'Start training':'بدء التدريب');
  if (!await approve(label+decision+' · '+p.method+'\nEpochs '+next.epochs+' · Batch '+next.batch+'\n'+
    (skipPrevious?(en?'Library only':'بيانات المكتبة فقط'):(en?'Include previous inputs':'تضمين بيانات المشروع السابقة'))+'\n'+data)) return denied;
  if (current()!==p) return {error:'Project changed. Review and retry.'};
  state().patchProject(id,{cfg:next});
  await state().startProject(id,true);
  const updated=current();
  if(!updated||updated.status==='failed') {
    if(updated) state().patchProject(id,{cfg});
    return {error:'Training failed to start. See project log.'};
  }
  return describe(updated);
});
if (import.meta.hot) import.meta.hot.dispose(()=>unsubscribe?.());
