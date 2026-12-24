import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppStore } from '../store/useAppStore';
import { uid } from '../shared/utils';
import type { Project } from '../shared/types';
import { suggestModelId } from '../services/modelIds';
import { estimateScratch } from '../services/training';
import { Button, Field, Card, Input } from './ui';

export function Grow({project:p}:{project:Project}) {
  const [open,setOpen] = useState(false);
  const nav = useNavigate();
  const base = {layers:p.cfg.layers||1, hidden:p.cfg.hidden||64, heads:p.cfg.heads||1, ctx:p.cfg.ctx||64};
  const [arch,setArch] = useState(base);
  const labels = {layers:'الطبقات',hidden:'البعد الخفي',heads:'الرؤوس',ctx:'طول السياق'};
  const limits = {layers:128,hidden:8192,heads:128,ctx:32768};
  const keys = Object.keys(base) as (keyof typeof base)[];
  const valid = keys.every(k=>Number.isInteger(arch[k]) && arch[k]>=base[k] && arch[k]<=limits[k]) && keys.some(k=>arch[k]>base[k]) && arch.hidden%arch.heads===0;
  const run = async () => {
    const store = useAppStore.getState();
      const id=uid('p'), name=p.name+' · '+arch.layers+'L '+arch.hidden+'D '+arch.heads+'H';
      const cfg={...p.cfg,...arch,growFrom:p.out,continuous:false,resume:false};
      store.addProject({...p,id,name,modelId:suggestModelId(name,store.projects),cfg,cfg0:undefined,dir:undefined,out:null,hasModel:false,created:Date.now(),updated:Date.now(),status:'draft',step:0,total:0,ev:null,loss:[],log:[]});
      nav('/projects/'+id);
      await store.startProject(id);
  };
  return <Card className="studio-stack">
    <div className="block-row">
      <div><strong>توسيع النموذج</strong><p className="hint">ينقل ما تعلمه هذا النموذج إلى نسخة أكبر في مشروع جديد، ويبقى الأصلي كما هو.</p></div>
      <Button size="sm" onClick={()=>setOpen(!open)}>{open ? 'إغلاق' : 'توسيع'}</Button>
    </div>
    {open && <>
      <div className="two-col">{keys.map(k=><Field key={k} label={labels[k]+' · '+base[k]}>
        <Input type="number" min={base[k]} max={limits[k]} value={arch[k]||''} onChange={e=>setArch({...arch,[k]:Number(e.target.value)})}/>
      </Field>)}</div>
      <p className="hint">{valid ? 'ذاكرة تقريبية '+estimateScratch(arch.layers,arch.hidden,arch.ctx,p.cfg.batch).memoryGB+' GB · يبقى المشروع الأصلي محفوظًا. تغيير الرؤوس قد يغيّر الأداء.' : 'زد بُعدًا واحدًا على الأقل دون تصغير البقية. يجب أن يقبل البعد الخفي القسمة على عدد الرؤوس.'}</p>
      <Button variant="primary" disabled={!valid} onClick={()=>void run()}>نقل الأوزان وتدريب نسخة موسعة</Button>
    </>}
  </Card>;
}
