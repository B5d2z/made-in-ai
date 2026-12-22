import {useState,useRef} from 'react';
import {api} from '../services/bridge';
import {useAppStore} from '../store/useAppStore';
import {toast} from '../store/useUiStore';
import {chatWithProvider,generatePairs} from '../services/providers';
import {uid,errorMessage,formatBytes} from '../shared/utils';
import {getLocale} from '../i18n';
import type {Project,DatasetReport} from '../shared/types';
import {Button,Card,Field,Input,Select,Switch,Textarea} from './ui';

const lang=(a:string,b:string)=>getLocale()==='en'?b:a;
const training=(d:DatasetReport)=>!d.kind||d.kind==='train';
const details=(d:DatasetReport)=>[d.name,d.rows+' rows',d.size?formatBytes(d.size):'',d.kind||'train',d.source||'file',d.added?new Date(d.added).toLocaleDateString():'',d.invalid?d.invalid+' invalid':'✓'].filter(Boolean).join(' · ');
function download(name:string,text:string){
 const link=document.createElement('a'),url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
}
export function TrainingPanel({project:p}:{project:Project}){
 const datasets=useAppStore(s=>s.datasets).filter(training);
 const [files,set]=useState<string[]>(p.cfg.data||[]);
 const [open,show]=useState(false);
 const [epochs,count]=useState(p.cfg.epochs||1);
 const [resume,keep]=useState(!!p.hasModel);
 const store=useAppStore.getState();
 if(['none','audio','image'].includes(p.method))return null;
 return <><Button variant="primary" onClick={()=>show(!open)}>{lang('تدريب النموذج','Train model')}</Button>
 {open&&<dialog open className="card studio-stack" style={{position:'fixed',inset:0,margin:'auto',zIndex:99,width:'min(580px,90vw)',maxHeight:'80vh',overflow:'auto',background:'#14161e',color:'inherit',padding:24,border:'1px solid #444',borderRadius:18}}>
 <strong>{lang('مكتبة البيانات','Data library')}</strong>
 {datasets.map(d=><label key={d.path}><Switch checked={files.includes(d.path)} onChange={v=>set(v?[...files,d.path]:files.filter(x=>x!==d.path))}/> {details(d)}</label>)}
 {files.filter(f=>!datasets.some(d=>d.path===f)).map(f=><Button key={f} onClick={()=>set(files.filter(x=>x!==f))}>× {f}</Button>)}
 <Button onClick={()=>set(p.cfg.data||[])}>{lang('بيانات المشروع السابقة','Previous data')}</Button>
 <Button onClick={async()=>{try{for(const path of await api.pickDatasets()){const d=await api.analyze(path);store.addDataset(d);set(old=>Array.from(new Set([...old,path])))}}catch(e){toast(errorMessage(e),'error')}}}>{lang('استيراد ملف جديد','Import file')}</Button>
 <Field label="Epochs"><Input type="number" min={1} value={epochs} onChange={e=>count(+e.target.value)}/></Field>
 {p.hasModel&&<label><Switch checked={resume} onChange={keep}/> {lang('استئناف','Resume')}</label>}
 <div className="profile-actions"><Button onClick={()=>show(false)}>{lang('إلغاء','Cancel')}</Button>
 <Button variant="primary" disabled={!Number.isInteger(epochs)||epochs<1||(!files.length&&!p.cfg.pairs.length)} onClick={()=>{
 if(p.hasModel&&!resume&&!confirm(lang('بدء تدريب جديد بدلاً من الأوزان الحالية؟','Start with fresh weights?')))return;
 store.patchProject(p.id,{cfg:{...p.cfg,epochs,data:files,datasetIds:datasets.filter(d=>files.includes(d.path)).map(d=>d.id||d.path),resume,continuous:false}});show(false);void store.startProject(p.id)
 }}>{lang('بدء التدريب','Start training')}</Button></div></dialog>}</>
}

export function DataHub(){
 const all=useAppStore(s=>s.datasets),providers=useAppStore(s=>s.providers),add=useAppStore(s=>s.addDataset);
 const [step,next]=useState(0),[kind,type]=useState('train'),[source,src]=useState(''),[name,title]=useState(''),[paths,files]=useState<string[]>([]);
 const [text,write]=useState(''),[repo,hf]=useState(''),[info,meta]=useState<any>(),[split,pick]=useState(0),[preview,display]=useState<any>();
 const [prompt,q]=useState(''),[answer,a]=useState(''),[fallback,alt]=useState(''),[skip,ignore]=useState(false),[dedup,unique]=useState(true);
 const [provider,choose]=useState(''),[model,setModel]=useState(''),[n,num]=useState(10),[query,search]=useState(''),[bank,select]=useState(''),[offset,page]=useState(0);
 const [deleted,remove]=useState<number[]>([]);
 const [items,list]=useState<any[]>([]),[busy,status]=useState(''),job=useRef(''),cancel=useRef(false);
 const banks=all.filter(d=>!training(d)),current=banks.find(d=>d.path===bank);
 const example=kind==='train'?'{"prompt":"Hello","response":"Hi!"}':'{"question":"What is AI?"}';
 const call=(op:string,extra:any={})=>api.studio<any>('library',{op,job:job.current,kind,name,source,paths,text,repo:source==='hf'?repo:'',...info?.splits?.[split],prompt,answer,fallback,skip,dedup,...extra});
 async function act(fn:()=>Promise<void>){
 if(job.current)return;const id=uid('job');job.current=id;cancel.current=false;status('…');
 const timer=setInterval(()=>void api.studio<string>('job',{job:id}).then(v=>{if(v&&job.current===id)status(v)}).catch(()=>{}),700);
 try{await fn()}catch(e){toast(errorMessage(e),'error')}finally{clearInterval(timer);job.current='';status('')}
 }
 const button=(label:string,fn:()=>Promise<void>)=><Button disabled={!!busy} onClick={()=>void act(fn)}>{label}</Button>;
 const showPage=async(pos:number)=>{list(await call('page',{paths:[bank],offset:pos,query,repo:''}));page(pos)};
 const providerUI=<><Select value={provider} onChange={e=>{choose(e.target.value);setModel(providers[e.target.value]?.selectedModel||'')}}><option value="">{lang('المزود','Provider')}</option>{Object.values(providers).filter(p=>p.connected).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</Select><Input value={model} onChange={e=>setModel(e.target.value)} placeholder="Model ID"/><Input type="number" min={1} max={1000} value={n} onChange={e=>num(Math.min(1000,Math.max(1,+e.target.value)))}/></>;
 function reset(){files([]);write('');hf('');meta(null);pick(0);display(null);q('');a('');title('');src('')}
 return <Card className="studio-stack">
 <div className="profile-actions"><Button variant="primary" onClick={()=>{reset();next(1)}}>{lang('إضافة بيانات','Add data')}</Button><Button onClick={()=>{reset();next(4)}}>{lang('بنوك الأسئلة','Question banks')} · {banks.length}</Button>
 {step>0&&<Button disabled={!!busy} onClick={()=>next(step===4?0:step-1)}>{lang('رجوع','Back')}</Button>}</div>
 {busy&&<div>{busy} <Button onClick={()=>{cancel.current=true;void api.studio('job',{job:job.current,cancel:true})}}>{lang('إلغاء العملية','Cancel job')}</Button></div>}
 {step===1&&<div className="profile-actions">{[['train','بيانات تدريب','Training data'],['bank','بنك أسئلة','Questions'],['test','بنك اختبار مستقل','Test only'],['manual','إنشاء يدوي','Manual']].map(([v,ar,en])=><Button key={v} onClick={()=>{type(v==='manual'?'train':v);next(2)}}>{lang(ar,en)}</Button>)}</div>}
 {step===2&&<div className="profile-actions">{[['file','ملف من الجهاز','Local file'],['hf','Hugging Face','Hugging Face'],['text','إدخال نص','Direct input'],['ai','توليد بالذكاء الاصطناعي','AI generation']].map(([v,ar,en])=><Button key={v} onClick={()=>{reset();src(v);next(3)}}>{lang(ar,en)}</Button>)}</div>}
 {step===3&&<>
 <Input placeholder={lang('اسم المجموعة','Dataset name')} value={name} onChange={e=>title(e.target.value)}/>
 <p className="hint">JSON · JSONL · CSV · Parquet · TXT — {kind==='train'?lang('نص أو سؤال وإجابة','Text or prompt and response'):lang('سؤال لكل سطر','One question per line')}</p>
 <code dir="ltr">{example}</code><div className="profile-actions"><Button onClick={()=>void navigator.clipboard.writeText(example)}>{lang('نسخ المثال','Copy example')}</Button><Button onClick={()=>download('sample.jsonl',example)}>JSONL ↓</Button><Button onClick={()=>download('sample.txt','What is AI?')}>TXT ↓</Button></div>
 {source==='file'&&<>{button(lang('اختيار ملفات','Choose files'),async()=>{const p=await api.pickFiles(['json','jsonl','txt','csv','parquet']);files(p);if(p.length)display(await call('preview',{paths:p}))})}<small>{paths.join(' · ')}</small></>}
 {source==='hf'&&<><Input placeholder="owner/dataset" value={repo} onChange={e=>{hf(e.target.value);meta(null);pick(0)}}/>{button(lang('معلومات المجموعة','Dataset info'),async()=>meta(await call('info')))}
 {info&&<><p>{info.description}</p><small>{String(info.license||'—')} · {formatBytes(info.size||0)}</small><Select value={String(split)} onChange={e=>pick(+e.target.value)}>{info.splits.map((s:any,i:number)=><option key={i} value={i}>{s.config} / {s.split}</option>)}</Select>{button(lang('معاينة','Preview'),async()=>display(await call('preview')))}</>}</>}
 {['ai','text'].includes(source)&&<Textarea rows={5} value={text} placeholder={example} onChange={e=>write(e.target.value)}/>}
 {source==='ai'&&<>{providerUI}{button(lang('توليد','Generate'),async()=>{const result=await generatePairs({providers,providerId:provider,model,topic:text,count:n,stopped:()=>cancel.current});write(result.map(r=>JSON.stringify(kind==='train'?r:{question:r.prompt})).join('\n'))})}</>}
 {preview&&<pre style={{whiteSpace:'pre-wrap',maxHeight:210,overflow:'auto'}} dir="auto">{JSON.stringify(preview,null,2).slice(0,5000)}</pre>}
 {preview?.sample?.[0]&&<small dir="auto">{Object.keys(preview.sample[0]).map(k=>'{'+k+'}').join(' · ')}</small>}
 <strong>Dataset Converter</strong>
 <Input placeholder="Prompt · {word} {title}" value={prompt} onChange={e=>q(e.target.value)}/>
 {kind==='train'&&<Input placeholder="Response · {definition}" value={answer} onChange={e=>a(e.target.value)}/>}
 <Input placeholder={lang('قيمة بديلة','Fallback')} value={fallback} onChange={e=>alt(e.target.value)}/>
 <label><Switch checked={skip} onChange={ignore}/> {lang('تجاوز السجلات الفارغة وغير الصالحة','Skip empty and invalid rows')}</label>
 <label><Switch checked={dedup} onChange={unique}/> {lang('إزالة التكرار','Deduplicate')}</label>
 <div className="profile-actions"><Button onClick={()=>localStorage.setItem('mia-template',JSON.stringify({prompt,answer,fallback}))}>{lang('حفظ القالب','Save template')}</Button>
 <Button onClick={()=>{const t=JSON.parse(localStorage.getItem('mia-template')||'{}');q(t.prompt||'');a(t.answer||'');alt(t.fallback||'')}}>{lang('استعادة القالب','Load template')}</Button>
 {button(lang('معاينة التحويل','Preview conversion'),async()=>display(await call('convert')))}
 {button(lang('استيراد أو استئناف','Import or resume'),async()=>{const d=await call('save');add(d);reset();next(0);toast(details(d),'success')})}</div>
 </>}
 {step===4&&<>
 <Select value={bank} onChange={e=>{select(e.target.value);files([]);display(null);remove([]);list([]);search('');page(0)}}><option value="">—</option>{banks.map(d=><option key={d.path} value={d.path}>{details(d)}</option>)}</Select>
 {current&&<>
 <Input placeholder={lang('بحث','Search')} value={query} onChange={e=>search(e.target.value)}/>
 <div className="profile-actions">{button(lang('عرض','Show'),()=>showPage(0))}{offset>0&&button('−25',()=>showPage(offset-25))}{items.length===25&&button('+25',()=>showPage(offset+25))}
 {button(lang('سؤال عشوائي','Random question'),async()=>list(await call('random',{paths:[bank],limit:1})))}
  {button(lang('تصدير JSONL','Export JSONL'),async()=>{const dest=await api.pickDir();if(dest)await api.studio('exportData',{bank,dest})})}
 <Button onClick={()=>void navigator.clipboard.writeText(bank)}>{lang('نسخ مسار JSONL','Copy JSONL path')}</Button></div>
 {items.map((r,i)=><div key={i} className="input-action"><Input value={r.question} onChange={e=>list(items.map((x,j)=>j===i?{...x,question:e.target.value}:x))}/><Button onClick={()=>{remove([...deleted,r._id]);list(items.filter((_,j)=>j!==i))}}>×</Button></div>)}
 <Textarea placeholder={lang('إضافة أسئلة','Add questions')} value={text} onChange={e=>write(e.target.value)}/>
 {banks.filter(d=>d.kind===current.kind&&d.path!==bank).map(d=><label key={d.path}><Switch checked={paths.includes(d.path)} onChange={v=>files(v?[...paths,d.path]:paths.filter(x=>x!==d.path))}/> {d.name}</label>)}
 {button(lang('حفظ نسخة ودمج المحدد','Save copy and merge selected'),async()=>{const d=await call('save',{kind:current.kind,name:current.name+' +',paths:[bank,...paths],replace:items,deleted,base:bank});add(d);select(d.path);remove([]);list([]);files([]);write('')})}
 {providerUI}
 {button(current.kind==='test'?lang('اختبار فقط','Test only'):lang('توليد بيانات التدريب','Generate training data'),async()=>{
 const sample=await call('random',{paths:[bank],limit:n});const pairs=[];
 for(const row of sample){if(cancel.current)break;status(String(pairs.length+1)+' / '+sample.length);const response=await chatWithProvider(providers,{provider,model,messages:[{role:'user',content:row.question}],system:'',max:512,temperature:.5});pairs.push({prompt:row.question,response})}
 if(current.kind==='test')display(pairs);
 else if(pairs.length){add(await call('save',{paths:[],text:pairs.map(x=>JSON.stringify(x)).join('\n'),kind:'train',name:current.name+' AI'}));next(0)}
 })}
 {preview&&<pre style={{whiteSpace:'pre-wrap',maxHeight:300,overflow:'auto'}}>{JSON.stringify(preview,null,2).slice(0,10000)}</pre>}
 </>}
 </>}
 </Card>
}
