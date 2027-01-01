import {options,invalidShape,planner} from './architecture';
import { editable, inspect, record, recover, useCenter } from './mcpCenter';
import { api } from './bridge';
import { useAppStore } from '../store/useAppStore';
import { buildProjectPayload, initialNewProjectForm } from './training';
import { isLanguageTask, canResumeTraining } from '../shared/taskMetrics';
import { compatible, runJob, useLibrary } from './datasets';
import { getLocale } from '../i18n';
import { suggestModelId } from './modelIds';
import { uid } from '../shared/utils';
import type { DatasetMeta, Project, ImportResult } from '../shared/types';

const state = useAppStore.getState;
const list = () => api.datasets<DatasetMeta[]>('list');
const describe = (p:Project) => ({
  projectId:p.id, name:p.name, modelId:p.modelId, method:p.method, status:p.status,
  paused:!!p.paused, stopping:!!p.stop, hasModel:!!p.hasModel, datasetIds:p.cfg.datasetIds||[],
  epochs:p.cfg.epochs, batch:p.cfg.batch, step:p.step, total:p.total
});

const unsubscribe = api.onMcp?.(async ({key,name,args,scope}) => {
  const project=state().projects.find(x=>x.id===args.projectId);
  const training=name==='start_training'||name==='plan_training';
  const datasets=training?(args.datasetIds??project?.cfg.datasetIds):args.datasetId?[args.datasetId]:undefined;
  const mark=(status:string)=>record(key,name,project?.id,status,{
    epochs:training?args.epochs??project?.cfg.epochs??3:undefined,
    batch:training?args.batch??project?.cfg.batch??4:undefined,
    datasets:datasets?.filter(x=>/^ds-[a-f0-9]{12}$/.test(x)),
    count:args.questions?.length??args.count,action:args.action,rate:args.rate
  });
  mark('running');
  const execute=async()=>{
  const scoped=scope?state().projects.find(x=>x.id===scope):undefined;
  if(scope&&!scoped)return {error:'Selected project no longer available'};
  const visible=(d:DatasetMeta)=>!scoped||scoped.cfg.datasetIds?.includes(d.id);


  if (!state().ready || state().bootError) return {error:'Application not ready'};
  const en = getLocale()==='en';
  const approve = async (message:string) => {
    mark('pending');
    const allowed=await api.approveMcp?.(key,message,en?'Allow once':'سماح لمرة واحدة',en?'Cancel':'إلغاء');
    mark(allowed?'approved':'denied');
    return allowed;
  };
  const denied = {error:'Denied or expired'};
  if(name==='prepare_dataset'){
    const {repo,topic,count=30}=args;
    if(!!repo===!!topic || (repo&&!/^[\w.-]+\/[\w.-]+$/.test(repo))) return {error:'Provide one topic or a namespace/dataset ID'};
    if(useCenter.getState().proposal) return {error:'Review the existing dataset proposal first'};
    if(!await approve((en?'Prepare dataset for review':'تجهيز بيانات للمراجعة')+' · '+count+'\n'+(repo||topic)))return denied;
    useCenter.setState({proposal:{repo,topic,count}});
    return {status:'awaiting_user_review',location:'MCP Center',count};
  }
  if (name==='dataset_report') {
    const data=(await list()).find(item=>visible(item)&&item.id===args.datasetId);
    if (!data) return {error:'Unknown dataset'};
    const {id,name:title,kind,category,rows,size,status,invalid,duplicates,language,tokens}=data;
    return {id,name:title,kind,category,rows,size,status,invalid,duplicates,language,tokens,
      issues:data.report?.reasons?.map(({code,count})=>({code,count}))??[]};
  }
  if (name==='compare_projects') {
    const projects=state().projects;
    const rows=args.projectIds?.map(key=>{
      const item=projects.find(candidate=>candidate.id===key);
      if (!item) return null;
      const m=item.metrics;
      return {...describe(item),loss:item.loss.at(-1),validationLoss:m?.val_loss??item.ev?.loss,
        perplexity:m?.ppl??item.ev?.ppl,accuracy:m?.val_acc??item.ev?.accuracy,
        f1:m?.val_f1??item.ev?.f1,map50:item.ev?.map50,tokensPerSecond:m?.tps,elapsed:m?.elapsed};
    });
    if (!rows || rows.includes(null)) return {error:'Unknown project'};
    return {rows,evaluationSetsVerified:false};
  }
  if (name==='list_projects') return {projects:(scoped?[scoped]:state().projects).map(describe)};
  if (name==='list_datasets') return {datasets:(await list()).filter(visible).map(({id,name,kind,category,rows,size,status})=>({id,name,kind,category,rows,size,status}))};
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
  if(name==='add_examples'){
    const {questions,answers,name:title}=args;
    if(!title?.trim()||!questions?.length||answers?.length!==questions.length||!isLanguageTask(p.method)||p.status==='training')return {error:'Use equal question and answer counts on an idle text project'};
    if(!await approve(label+title+' · '+questions.length))return denied;
    if(current()!==p)return {error:'Project changed'};
    const records=questions.map((prompt,i)=>({prompt,response:answers[i]}));
    const res=await runJob<ImportResult>('create',{kind:'train',name:title.trim(),source:'ai',origin:'MCP',records});
    if(!res.dataset)return {error:'Dataset creation failed'};
    const latest=current();
    const linked=latest?.cfg===cfg&&latest.status!=='training';
    if(linked)state().patchProject(id,{cfg:{...cfg,datasetIds:[...(cfg.datasetIds||[]),res.dataset.id]}});
    await useLibrary.getState().refresh();
    return {datasetId:res.dataset.id,rows:res.dataset.rows,linked};
  }
  if(name==='inspect_model') return {projectId:id,...inspect(p)};
  if(name==='recovery_plan') return p.status==='failed'?recover(p):{error:'No failed run'};
  if(name==='configure_architecture'){
    if(!editable(p))return {error:'Requires an untrained scratch draft'};
    const shape={...options(cfg),...options(args)};
    if(args.attention&&args.kvHeads===undefined)shape.kvHeads=undefined;
    if(args.encoding&&args.vocabSize===undefined)shape.vocabSize=undefined;
    const error=invalidShape(shape);
    if(error)return {error};
    const estimate=planner(shape,await api.studio<import('../shared/types').Metrics>('hardware'),state().settings.device);
    if(!await approve(label+JSON.stringify(shape)+'\n≈ '+estimate.params+' parameters · '+estimate.memoryGB+' GB'+(estimate.warning?' · Insufficient memory. Reduce batch or context.':'')))return denied;
    if(current()!==p)return {error:'Project changed'};
    const next={...cfg,...shape,tokenizerPath:args.encoding?undefined:cfg.tokenizerPath};
    state().patchProject(id,{cfg:next,cfg0:{...next}});
    return {projectId:id,shape,estimate};
  }
  if(name==='set_learning_rate'){
    if(p.method!=='scratch'||p.status!=='training'||p.stop)return {error:'Requires active scratch training'};
    if(!await approve(label+(en?'New base learning rate':'معدل التعلم الأساسي الجديد')+' · '+args.rate))return denied;
    const active=current();
    if(active?.cfg!==cfg||active.status!=='training'||active.stop)return {error:'Run changed'};
    await api.studio('setLearningRate',{id,rate:args.rate});
    return {requested:args.rate,effective:'next optimizer step, subject to scheduling'};
  }
  if (name==='training_history') {
    const limit=args.limit??30;
    const series=p.metrics?.series;
    const samples=series?.length
      ? series.slice(-limit).map(({step,loss,val_loss,val_acc,lr})=>({step,loss,validationLoss:val_loss,accuracy:val_acc,lr}))
      : p.loss.slice(-limit).map(loss=>({loss}));
    return {projectId:id,status:p.status,samples};
  }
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
  if (name!=='plan_training' && name!=='start_training') return {error:'Unknown tool'};
  const blockers:string[]=[];
  if (p.method==='none'||p.status==='training'||p.status==='queued') blockers.push('Project cannot start in its current state');
  const ids=args.datasetIds??cfg.datasetIds??[];
  if(scoped&&ids.some(ds=>!cfg.datasetIds?.includes(ds)))return {error:'Select datasets linked to this project'};
  if (!isLanguageTask(p.method)&&args.datasetIds) blockers.push('Use existing media project data');
  const skipPrevious=args.datasetIds ? true : !!cfg.skipPrevious;
  if (!ids.length&&(skipPrevious||(!cfg.data?.length&&!cfg.pairs?.length))) blockers.push('Select training data first');
  const library=ids.length?await list():[];
  const selected=ids.map(ds=>library.find(d=>d.id===ds));
  selected.forEach((d,i)=>{
    if (!d) blockers.push('Missing dataset: '+ids[i]);
    else if (d.kind!=='train'||!compatible(d.category,p.method)) blockers.push('Incompatible training dataset: '+d.id);
  });
  const resume=canResumeTraining(p);
  if (p.hasModel&&!resume) blockers.push('Check model files before resuming');
  const next={...cfg,epochs:args.epochs??cfg.epochs??3,batch:args.batch??cfg.batch??4,
    datasetIds:ids,skipPrevious,resume,continuous:false};
  if (name==='plan_training') {
    const estimate=p.method==='scratch'&&cfg.layers&&cfg.hidden
      ? planner(next) : undefined;
    useCenter.setState(s=>({plans:{...s.plans,[id]:{projectId:id,epochs:next.epochs,batch:next.batch,datasetIds:ids,skipPrevious,blockers,rows:selected.reduce((n,d)=>n+(d?.rows??0),0)}}}));
    return {projectId:id,method:p.method,resume,epochs:next.epochs,batch:next.batch,continuous:false,
      datasetIds:ids,libraryRows:selected.reduce((n,d)=>n+(d?.rows??0),0),
      previousFiles:skipPrevious?0:cfg.data?.length??0,previousPairs:skipPrevious?0:cfg.pairs?.length??0,
      datasetsWithWarnings:selected.filter(d=>d?.status==='warnings').map(d=>d?.id),
      estimatedParameters:estimate?.params,estimatedMemoryGB:estimate?.memoryGB,
      metadataChecksPassed:!blockers.length,blockers};
  }
  if (blockers.length) return {error:blockers.join('; ')};
  const data=selected.map(d=>d?.name).join(', ');
  const decision=resume?(en?'Resume training':'استئناف التدريب'):(en?'Start training':'بدء التدريب');
  if (!await approve(label+decision+' · '+p.method+'\nEpochs '+next.epochs+' · Batch '+next.batch+'\n'+
    (skipPrevious?(en?'Library only':'بيانات المكتبة فقط'):(en?'Include previous inputs':'تضمين بيانات المشروع السابقة'))+'\n'+data)) return denied;
  if (current()!==p) return {error:'Project changed. Review and retry.'};
  state().patchProject(id,{cfg:next});
  const started=await state().startProject(id,true);
  const updated=current();
  if(!started||!updated||updated.status==='failed') {
    if(updated) state().patchProject(id,{cfg});
    return {error:'Training failed to start. See project log.'};
  }
  if(updated.status==='training'||updated.status==='queued'){
    const off=useAppStore.subscribe(s=>{
      const next=s.projects.find(x=>x.id===id);
      if(next?.status==='training'||next?.status==='queued')return;
      off();
      useCenter.setState(c=>({events:c.events.map(e=>e.key===key?
        {...e,summary:{...e.summary,outcome:next?.status??'removed'}}:e)}));
    });
  }
  return describe(updated);
  };
  try {
    const result=await execute();
    mark('error' in result ? result.error==='Denied or expired'?'denied':'failed':name==='start_training'?'started':'done');
    return result;
  } catch(e) {mark('failed');throw e}
});
if (import.meta.hot) import.meta.hot.dispose(()=>unsubscribe?.());
