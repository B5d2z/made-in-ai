import {useEffect,useRef,useState} from 'react';
import {Check, Clock3, ShieldCheck, X} from 'lucide-react';
import {createPortal} from 'react-dom';
import {api} from '../services/bridge';
import {playCue} from '../services/sounds';
import {useAppStore} from '../store/useAppStore';
import {getLocale} from '../i18n';
import type {McpPrompt} from '../shared/types';
import {Button,Tag} from './ui';
import '../styles/approval.css';

const titles:Record<string,[string,string]>={
  create_project:['إنشاء مشروع','Create project'],start_training:['بدء التدريب','Start training'],
  control_training:['التحكم بالتدريب','Control training'],configure_architecture:['تعديل المعمارية','Change architecture'],
  set_learning_rate:['تغيير معدل التعلّم','Change learning rate'],ask_model:['إرسال سؤال للنموذج','Ask model'],
  unload_model:['فك تحميل النموذج','Unload model'],prepare_dataset:['تجهيز مقترح بيانات','Prepare dataset proposal'],
  add_examples:['إضافة أمثلة تدريب','Add training examples']
};

export function McpApproval(){
  const [request,set]=useState<McpPrompt|null>(null);
  const [now,tick]=useState(Date.now);
  const dialog=useRef<HTMLDialogElement>(null);
  const project=useAppStore(s=>s.projects.find(p=>p.id===request?.projectId)?.name);
  const en=getLocale()==='en';
  useEffect(()=>api.onMcpPrompt?.(next=>{
    tick(Date.now());set(next);
    if(next&&useAppStore.getState().settings.sound!=='off'){
      try{playCue('soft')}catch{ /* Audio may be unavailable. */ }
    }
  }),[]);
  useEffect(()=>{
    if(!request)return;
    const el=dialog.current!;
    el.showModal();
    const timer=window.setInterval(()=>tick(Date.now()),500);
    return ()=>{clearInterval(timer);el.close()};
  },[request]);
  if(!request)return null;
  const seconds=Math.max(0,Math.ceil((request.expires-now)/1000));
  const decide=(allowed:boolean)=>{
    api.decideMcp?.(request.key,allowed&&Date.now()<request.expires);
    set(null);
  };
  return createPortal(<dialog ref={dialog} className="modal mcp-approval" aria-labelledby="mcp-request" onCancel={e=>{e.preventDefault();decide(false)}}
    onKeyDown={e=>{if(e.key==='Escape')e.stopPropagation()}}>
    <div className="modal-head">
      <h3 id="mcp-request"><ShieldCheck size={20}/>{en?'MCP permission request':'طلب موافقة من MCP'}</h3>
      <Button icon={X} size="icon" variant="ghost" aria-label={en?'Close and deny':'إغلاق ورفض'} onClick={()=>decide(false)}/>
    </div>
    <div className="modal-body">
      <div className="approval-action"><strong>{titles[request.name]?.[en?1:0]??request.name}</strong><Tag tone="silver">{request.name}</Tag></div>
      {project&&<bdi>{project}</bdi>}
      <div dir="auto" className="approval-detail">{request.message}</div>
      <small className="hint"><Clock3 size={14}/> {en?'Automatically denied in':'رفض تلقائي بعد'} {seconds} {en?'s':'ثانية'}</small>
    </div>
    <div className="modal-foot">
      <Button icon={X} onClick={()=>decide(false)}>{en?'Deny':'رفض'}</Button>
      <Button icon={Check} variant="primary" disabled={!seconds} onClick={()=>decide(true)}>{en?'Allow once':'سماح لمرة واحدة'}</Button>
    </div>
  </dialog>,document.body);
}
