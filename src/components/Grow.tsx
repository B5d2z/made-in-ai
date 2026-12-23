import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppStore } from '../store/useAppStore';
import { uid } from '../shared/utils';
import type { Project } from '../shared/types';
import { suggestModelId } from '../services/modelIds';
import { estimateScratch } from '../services/training';
import { Button, Field, Card, Input, Switch } from './ui';

export function Grow({project:p}:{project:Project}) {
  const [repeat,setRepeat] = useState(false);
  const [open,setOpen] = useState(false);
  const nav = useNavigate();
  const base = {layers:p.cfg.layers||1, hidden:p.cfg.hidden||64, heads:p.cfg.heads||1, ctx:p.cfg.ctx||64};
  const [arch,setArch] = useState(base);
  const labels = {layers:'الطبقات',hidden:'البعد الخفي',heads:'الرؤوس',ctx:'طول السياق'};
  const limits = {layers:128,hidden:8192,heads:128,ctx:32768};
  const keys = Object.keys(base) as (keyof typeof base)[];
  const valid = keys.every(k=>Number.isInteger(arch[k]) && arch[k]>=base[k] && arch[k]<=limits[k]) && keys.some(k=>arch[k]>base[k]) && arch.hidden%arch.heads===0;
  const run = async (grow:boolean) => {
    const store = useAppStore.getState();
    if (grow) {
      const id=uid('p'), name=p.name+' · '+arch.layers+'L '+arch.hidden+'D '+arch.heads+'H';
      const cfg={...p.cfg,...arch,growFrom:p.out,continuous:repeat,resume:false};
      store.addProject({...p,id,name,modelId:suggestModelId(name,store.projects),cfg,cfg0:undefined,dir:undefined,out:null,hasModel:false,created:Date.now(),updated:Date.now(),status:'draft',step:0,total:0,ev:null,loss:[],log:[]});
      nav('/projects/'+id);
      await store.startProject(id);
    } else {
      store.patchProject(p.id,{cfg:{...p.cfg,resume:true,continuous:repeat}});
      await store.startProject(p.id);
    }
  };
  return <Card className="studio-stack">
    <strong>آخر بيانات التدريب</strong>
    <p className="hint">{p.cfg.skipPrevious ? 0 : p.cfg.data.length} ملفات · {p.cfg.skipPrevious ? 0 : p.cfg.pairs.length} أمثلة محفوظة{p.cfg.datasetIds?.length ? ` · ${p.cfg.datasetIds.length} مجموعة` : ''}</p>
    <div className="profile-actions">
      <Switch checked={repeat} onChange={setRepeat} label="تدريب مستمر" /> حتى أوقفه
      <Button onClick={()=>void run(false)}>متابعة على آخر البيانات</Button>
      {p.method==='scratch' && <Button onClick={()=>setOpen(!open)}>Grow your AI</Button>}
    </div>
    {repeat && <p className="hint">أوقف التدريب لحفظ النموذج. تكرار البيانات قد يزيد الحفظ ويضعف الأداء على نصوص جديدة.</p>}
    {open && <>
      <div className="two-col">{keys.map(k=><Field key={k} label={labels[k]+' · '+base[k]}>
        <Input type="number" min={base[k]} max={limits[k]} value={arch[k]||''} onChange={e=>setArch({...arch,[k]:Number(e.target.value)})}/>
      </Field>)}</div>
      <p className="hint">{valid ? 'ذاكرة تقريبية '+estimateScratch(arch.layers,arch.hidden,arch.ctx,p.cfg.batch).memoryGB+' GB · يبقى المشروع الأصلي محفوظًا. تغيير الرؤوس قد يغيّر الأداء.' : 'زد بُعدًا واحدًا على الأقل دون تصغير البقية. يجب أن يقبل البعد الخفي القسمة على عدد الرؤوس.'}</p>
      <Button variant="primary" disabled={!valid} onClick={()=>void run(true)}>نقل الأوزان وتدريب نسخة موسعة</Button>
    </>}
  </Card>;
}
