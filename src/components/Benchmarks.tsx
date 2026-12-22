import { useState } from 'react';
import { api } from '../services/bridge';
import { errorMessage } from '../shared/utils';
import type { Project } from '../shared/types';
import { toast } from '../store/useUiStore';
import { Button, Card, Textarea } from './ui';

type Score = {id:string;loss:number;heads:number};
export function Benchmarks({projects}:{projects:Project[]}) {
  const [sample,setSample]=useState('');
  const [busy,setBusy]=useState(false);
  const [scores,setScores]=useState<Score[]>([]);
  const models=projects.filter(p=>p.method==='scratch' && p.hasModel && p.out && p.status!=='training');
  async function run(){
    setBusy(true);
    setScores([]);
    const results:Score[]=[];
    try {
      for(const p of models){
        try {
          const loss=await api.studio<number>('benchmark',{dir:p.out,text:sample.trim()});
          results.push({id:p.modelId,loss,heads:p.cfg.heads||1});
          setScores([...results].sort((a,b)=>a.loss-b.loss));
        } catch(e){toast(p.name+' · '+errorMessage(e),'error')}
      }
    } finally {setBusy(false)}
  }
  const lines=[['Model ID','Heads','Loss','PPL'],...scores.map(r=>[r.id,String(r.heads),r.loss.toFixed(4),Math.exp(r.loss).toFixed(2)])];
  async function save(png:boolean){
    const link=document.createElement('a');
    link.download='MADE-IN-AI-Benchmarks.'+(png?'png':'csv');
    if(png){
      const canvas=document.createElement('canvas');
      canvas.width=1350;canvas.height=170+lines.length*64;
      const c=canvas.getContext('2d')!;
      c.fillStyle='#0e1017';c.fillRect(0,0,canvas.width,canvas.height);
      const logo=new Image();logo.src='./icon.png';
      await logo.decode();c.drawImage(logo,40,32,68,68);
      c.fillStyle='#fff';c.font='bold 34px Segoe UI';c.fillText('MADE IN AI    /    Benchmarks',132,80);
      lines.forEach((row,i)=>{
        c.fillStyle=i%2?'#191d29':'#131621';c.fillRect(30,130+i*64,1290,60);
        c.fillStyle=i?'#fff':'#bcaaff';c.font='25px Segoe UI';
        row.forEach((v,j)=>c.fillText(v,[52,690,875,1090][j],170+i*64,[610,150,185,205][j]));
      });
      link.href=canvas.toDataURL();
    }else link.href='data:text/csv;charset=utf-8,'+encodeURIComponent('\uFEFF'+lines.map(r=>r.join(',')).join('\r\n'));
    link.click();
  }
  return <Card className="studio-stack">
    <strong>MADE IN AI · Benchmarks</strong>
    <p className="hint">قارن نماذج النص من الصفر على نص واحد لم تستخدمه للتدريب. نحسب الخسارة لكل بايت بمقاطع من 64 بايت. الأقل أفضل لهذا النص فقط.</p>
    <Textarea rows={2} disabled={busy} maxLength={2000} placeholder="نص الاختبار" value={sample} onChange={e=>{setSample(e.target.value);setScores([])}}/>
    <div className="profile-actions">
      <Button loading={busy} disabled={busy||!models.length||sample.trim().length<2} onClick={()=>void run()}>اختبار النماذج ({models.length})</Button>
      {!!scores.length && <><Button onClick={()=>void save(true)}>PNG</Button><Button onClick={()=>void save(false)}>CSV</Button></>}
    </div>
    {!!scores.length && <div style={{overflowX:'auto'}}><table className="eval-table" dir="ltr"><tbody>{lines.map((r,i)=><tr key={i}>{r.map((v,j)=><td key={j}>{v}</td>)}</tr>)}</tbody></table></div>}
  </Card>;
}
