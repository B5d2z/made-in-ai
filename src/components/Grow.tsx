import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppStore } from '../store/useAppStore';
import { uid } from '../shared/utils';
import type { Project } from '../shared/types';
import { suggestModelId } from '../services/modelIds';
import { invalidShape } from '../services/architecture';
import {ResourcePlan} from './ArchitectureEditor';
import { Button, Field, Card, Input } from './ui';

export function Grow({project:p}:{project:Project}) {
  const [open,setOpen] = useState(false);
  const nav = useNavigate();
  const base = {layers:p.cfg.layers||1, hidden:p.cfg.hidden||64, heads:p.cfg.heads||1, ctx:p.cfg.ctx||64};
  const [arch,setArch] = useState(base);
  const labels = {layers:'الطبقات',hidden:'البعد الخفي',heads:'الرؤوس',ctx:'طول السياق'};
  const next={...p.cfg,...arch,kvHeads:(p.cfg.attention??'mha')==='mha'?arch.heads:p.cfg.kvHeads};
  const error=invalidShape(next);
  const keys = Object.keys(base) as (keyof typeof base)[];
  const valid = keys.every(k=>Number.isInteger(arch[k]) && arch[k]>=base[k]) && keys.some(k=>arch[k]>base[k]) && !error;
  const run = async () => {
    const store = useAppStore.getState();
      const id=uid('p'), name=p.name+' · '+arch.layers+'L '+arch.hidden+'D '+arch.heads+'H';
      const cfg={...next,growFrom:p.out,continuous:false,resume:false};
      store.addProject({...p,id,name,testedAt:undefined,modelId:suggestModelId(name,store.projects),cfg,cfg0:undefined,dir:undefined,out:null,hasModel:false,created:Date.now(),updated:Date.now(),status:'draft',step:0,total:0,ev:null,loss:[],log:[]});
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
        <Input type="number" min={base[k]} value={arch[k]||''} onChange={e=>setArch({...arch,[k]:Number(e.target.value)})}/>
      </Field>)}</div>
      <ResourcePlan cfg={next}/>
      <p className="hint">{valid?'يبقى المشروع الأصلي محفوظًا. تغيير الرؤوس قد يغيّر الأداء.':'زد بُعدًا واحدًا على الأقل دون تصغير البقية.'}</p>
      <Button variant="primary" disabled={!valid} onClick={()=>void run()}>نقل الأوزان وتدريب نسخة موسعة</Button>
    </>}
  </Card>;
}
