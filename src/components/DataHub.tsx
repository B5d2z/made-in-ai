import {createPortal} from 'react-dom';
import {FileText, History, Play, Database, BookOpen, ClipboardCheck, PenLine, FolderOpen, CloudDownload, TextCursorInput, Sparkles, Plus, Check, type LucideIcon} from 'lucide-react';
import {useState,useRef} from 'react';
import {api} from '../services/bridge';
import {useAppStore} from '../store/useAppStore';
import {toast} from '../store/useUiStore';
import {chatWithProvider,generatePairs} from '../services/providers';
import {uid,errorMessage,formatBytes} from '../shared/utils';
import {getLocale} from '../i18n';
import type {Project,DatasetReport} from '../shared/types';
import {Button,Modal,Input,Select,Switch,Textarea} from './ui';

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
 const [query,search]=useState('');
 if(['none','audio','image'].includes(p.method))return null;
 const selected=new Set(files);
 const other=files.filter(f=>!datasets.some(d=>d.path===f));
 const all=datasets.length>0&&datasets.every(d=>selected.has(d.path));
 const num=(n:number)=>n.toLocaleString('en-US');
 const matches=(v:string)=>v.toLowerCase().includes(query.trim().toLowerCase());
 const visible=datasets.filter(d=>matches(d.name));
 const extra=other.filter(matches);
 const row=(path:string,d?:DatasetReport)=>{
   const checked=selected.has(path);
   return <button type="button" key={path} title={path} className="train-file" aria-pressed={checked}
     onClick={()=>set(old=>old.includes(path)?old.filter(f=>f!==path):[...old,path])}>
     <span className="train-box">{checked&&<Check size={14}/>}</span>
     <FileText size={19}/>
     <span className="train-name"><b dir="auto">{d?.name||path.split(/[\\/]/).pop()}</b>
     <small>{d?<>{num(d.rows)} {lang('سجل','rows')}{d.size?<> · <bdi dir="ltr">{formatBytes(d.size)}</bdi></>:null}
     {!!d.invalid&&<em> · {num(d.invalid)} {lang('غير صالح','invalid')}</em>}</>:lang('من بيانات المشروع','Project file')}</small></span>
   </button>
 };
 return <><Button variant="primary" onClick={()=>{search('');set(p.cfg.data||[]);count(p.cfg.epochs||1);keep(!!p.hasModel);show(true)}}>{lang('تدريب النموذج','Train model')}</Button>
 {createPortal(<Modal open={open} onClose={()=>show(false)} width={620} icon={Database} title={lang('إعداد التدريب','Training setup')} footer={<>
 <small style={{marginInlineEnd:'auto'}}>{lang('الملفات المحددة','Selected files')} · {files.length}{!!p.cfg.pairs.length&&<> + {num(p.cfg.pairs.length)} {lang('مثال','examples')}</>}</small>
 <Button variant="ghost" onClick={()=>show(false)}>{lang('إلغاء','Cancel')}</Button>
 <Button variant="primary" icon={Play} disabled={!Number.isInteger(epochs)||epochs<1||(!files.length&&!p.cfg.pairs.length)} onClick={()=>{
 if(p.hasModel&&!resume&&!confirm(lang('بدء تدريب جديد بدلاً من الأوزان الحالية؟','Start with fresh weights?')))return;
 store.patchProject(p.id,{cfg:{...p.cfg,epochs,data:files,datasetIds:datasets.filter(d=>files.includes(d.path)).map(d=>d.id||d.path),resume,continuous:false}});show(false);void store.startProject(p.id)
 }}>{lang('بدء التدريب','Start training')}</Button></>}>
 <div className="train-picker">
 <div className="train-bar"><strong>{lang('ملفات التدريب','Training files')}</strong>
 {!!p.cfg.data?.length&&<Button size="sm" variant="ghost" icon={History} onClick={()=>{search('');set(p.cfg.data||[])}}>{lang('استعادة التحديد السابق','Restore previous selection')}</Button>}
 <Button size="sm" icon={Plus} onClick={async()=>{try{for(const path of await api.pickDatasets()){const d=await api.analyze(path);store.addDataset(d);set(old=>Array.from(new Set([...old,path])))}}catch(e){toast(errorMessage(e),'error')}}}>{lang('استيراد ملف جديد','Import file')}</Button>
</div>
 {datasets.length>5&&<Input type="search" value={query} placeholder={lang('بحث باسم الملف','Search files')} onChange={e=>search(e.target.value)}/>}
 <div className="train-list">{visible.map(d=>row(d.path,d))}{extra.map(f=>row(f))}
 {!visible.length&&!extra.length&&<small>{query?lang('لا توجد نتائج','No matches'):lang('استورد ملفًا لإضافته هنا','Import a file to add it here')}</small>}</div>
 {!!datasets.length&&!query&&<div className="train-bar"><small>{lang('سجلات المكتبة المحددة','Selected library rows')} · {num(datasets.reduce((n,d)=>n+(selected.has(d.path)?d.rows:0),0))}</small>
 <Button size="sm" variant="ghost" onClick={()=>set(all?[]:[...new Set([...files,...datasets.map(d=>d.path)])])}>{all?lang('إلغاء تحديد الكل','Clear all'):lang('تحديد الكل','Select all')}</Button></div>}
 <div className="train-settings">
 <label><span>{lang('عدد دورات التدريب','Epochs')}</span><Input type="number" min={1} value={epochs||''} onChange={e=>count(+e.target.value)}/></label>
 {p.hasModel&&<div><span>{lang('استئناف من آخر حفظ','Resume from checkpoint')}</span><Switch checked={resume} onChange={keep}/></div>}
 </div></div></Modal>,document.body)}</>

}

export function DataHub(){
 const all=useAppStore(s=>s.datasets),providers=useAppStore(s=>s.providers),add=useAppStore(s=>s.addDataset);
 const [step,next]=useState(0),[kind,type]=useState('train'),[source,src]=useState(''),[name,title]=useState(''),[paths,files]=useState<string[]>([]);
 const [text,write]=useState(''),[repo,hf]=useState(''),[info,meta]=useState<any>(),[split,pick]=useState(0),[preview,display]=useState<any>();
 const [prompt,q]=useState(''),[answer,a]=useState(''),[fallback,alt]=useState(''),[skip,ignore]=useState(false),[dedup,unique]=useState(true);
 const [provider,choose]=useState(''),[model,setModel]=useState(''),[n,num]=useState(10),[query,search]=useState(''),[bank,select]=useState(''),[offset,page]=useState(0);
 const [deleted,remove]=useState<number[]>([]);
 const [items,list]=useState<any[]>([]),[busy,status]=useState(''),job=useRef(''),cancel=useRef(false);
 const [problem,report]=useState('');
 const banks=all.filter(d=>!training(d)),current=banks.find(d=>d.path===bank);
 const example=kind==='train'?'{"prompt":"Hello","response":"Hi!"}':'{"question":"What is AI?"}';
 const call=(op:string,extra:any={})=>api.studio<any>('library',{op,job:job.current,kind,name,source,paths,text,repo:source==='hf'?repo:'',...info?.splits?.[split],prompt,answer,fallback,skip,dedup,...extra});
 async function act(fn:()=>Promise<void>){
 if(job.current)return;report('');const id=uid('job');job.current=id;cancel.current=false;status('…');
 const timer=setInterval(()=>void api.studio<string>('job',{job:id}).then(v=>{if(v&&job.current===id)status(v)}).catch(()=>{}),700);
 try{await fn()}catch(e){report(errorMessage(e))}finally{clearInterval(timer);job.current='';status('')}
 }
 const button=(label:string,fn:()=>Promise<void>)=><Button disabled={!!busy} onClick={()=>void act(fn)}>{label}</Button>;
 const showPage=async(pos:number)=>{list(await call('page',{paths:[bank],offset:pos,query,repo:''}));page(pos)};
 const providerUI=<><Select value={provider} onChange={e=>{choose(e.target.value);setModel(providers[e.target.value]?.selectedModel||'')}}><option value="">{lang('المزود','Provider')}</option>{Object.values(providers).filter(p=>p.connected).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</Select><Input value={model} onChange={e=>setModel(e.target.value)} placeholder="Model ID"/><Input type="number" min={1} max={1000} value={n} onChange={e=>num(Math.min(1000,Math.max(1,+e.target.value)))}/></>;
 function reset(){files([]);write('');hf('');meta(null);pick(0);display(null);q('');a('');title('');src('')}
 const [generated,markGenerated]=useState(false);
 const kinds: [string,LucideIcon,string,string][]=[
  ['train',Database,lang('مجموعة تدريب','Training dataset'),lang('نصوص أو أمثلة سؤال وإجابة','Text or prompt and response pairs')],
  ['bank',BookOpen,lang('بنك أسئلة','Question bank'),lang('أسئلة لتوليد أمثلة التدريب','Generate training examples from questions')],
  ['test',ClipboardCheck,lang('بنك اختبار','Test bank'),lang('أسئلة مستقلة لا تدخل في التدريب','Evaluate without adding training data')],
  ['manual',PenLine,lang('إنشاء يدوي','Create manually'),lang('اكتب بيانات التدريب مباشرة','Write your own training records')]
 ];
 const sources: typeof kinds=[
  ['file',FolderOpen,lang('من الجهاز','Local files'),'JSONL · JSON · CSV · TXT · Parquet'],
  ['hf',CloudDownload,'Hugging Face',lang('استيراد بالرابط أو المعرّف','Import by URL or dataset ID')],
  ['text',TextCursorInput,lang('إدخال نص','Paste text'),lang('اكتب أو الصق سجلاً في كل سطر','One record per line')],
  ['ai',Sparkles,lang('توليد بالذكاء الاصطناعي','Generate with AI'),lang('حدّد الموضوع والمزوّد والعدد','Choose a topic, provider and count')]
 ];
 const steps=[lang('النوع','Type'),lang('المصدر','Source'),lang('التفاصيل','Details')];
 const close=()=>{if(!busy)next(0)};
 const start=(page:number)=>{reset();markGenerated(false);report('');ignore(false);unique(true);alt('');select('');list([]);remove([]);search('');page===4&&type('bank');next(page)};
 const canSave=source==='file'?paths.length>0:source==='hf'?!!info?.splits?.[split]:!!text.trim()&&(source!=='ai'||generated);
 const save=async()=>{const d=await call('save');add(d);reset();next(0);toast(details(d),'success')};
 const choice=(v:string)=>{
   report('');
   if(step===1){
     if(kind!==v){reset();markGenerated(false)}
     type(v==='manual'?'train':v);
     if(v==='manual'){src('text');next(3)}else next(2);
   }else{
     if(source!==v){reset();markGenerated(false)}
     src(v);next(3);
   }
 };
 return <>
 <Button icon={BookOpen} onClick={()=>start(4)}>{lang('بنوك الأسئلة','Question banks')} · {banks.length}</Button>
 <Button variant="primary" icon={Plus} onClick={()=>start(1)}>{lang('إضافة بيانات','Add data')}</Button>
 {createPortal(<Modal open={step>0} onClose={close} width={700} icon={step===4?BookOpen:Database}
 title={step===4?lang('بنوك الأسئلة','Question banks'):lang('إضافة بيانات','Add data')}
 footer={<>
 {busy?<><span role="status">{busy}</span><Button onClick={()=>{cancel.current=true;void api.studio('job',{job:job.current,cancel:true})}}>{lang('إلغاء العملية','Cancel job')}</Button></>:<>
 {step===3&&<Button variant="primary" disabled={!canSave} onClick={()=>void act(save)}>{source==='hf'?lang('استيراد أو استئناف','Import or resume'):lang('إضافة إلى المكتبة','Add to library')}</Button>}
 {step===4&&<Button icon={Plus} onClick={()=>{start(1);type('bank');next(2)}}>{lang('بنك جديد','New bank')}</Button>}
 <span style={{flex:1}}/>
 {step>1&&step<4&&<Button onClick={()=>{report('');next(step-1)}}>{lang('رجوع','Back')}</Button>}
 <Button variant="ghost" onClick={close}>{lang('إغلاق','Close')}</Button>
 </>}
 </>}>
 {step<4&&<div className="hub-steps">{steps.map((label,i)=><button type="button" key={label} aria-current={step===i+1?'step':undefined} disabled={!!busy||i+1>=step} onClick={()=>{report('');next(i+1)}}>
 <b>{step>i+1?<Check size={14}/>:i+1}</b>
 {i===0&&step>1?kinds.find(k=>k[0]===kind)?.[2]:i===1&&step===3?sources.find(k=>k[0]===source)?.[2]:label}
 </button>)}</div>}
 {problem&&<div className="alert alert-danger" role="alert">{problem}</div>}
 <div className="studio-stack" key={step}>
 {(step===1||step===2)&&<>
 <strong>{step===1?lang('ما الذي تريد إضافته؟','What would you like to add?'):lang('من أين تريد جلب البيانات؟','Where is your data?')}</strong>
 <div className="hub-options">{(step===1?kinds:sources).map(([v,Icon,label,hint])=>
 <Button key={v} className="hub-choice" onClick={()=>choice(v)}><Icon size={21}/><strong>{label}</strong><small>{hint}</small></Button>)}</div>
 </>}
 {step===3&&<>
 <Input placeholder={lang('اسم المجموعة','Dataset name')} value={name} onChange={e=>title(e.target.value)}/>
 <p className="hint">JSON · JSONL · CSV · Parquet · TXT — {kind==='train'?lang('نص أو سؤال وإجابة','Text or prompt and response'):lang('سؤال لكل سطر','One question per line')}</p>
 <details className="hub-extra"><summary>{lang("أمثلة الصيغ والتحميل","Examples and downloads")}</summary><code dir="ltr">{example}</code><div className="profile-actions"><Button onClick={()=>void navigator.clipboard.writeText(example)}>{lang('نسخ المثال','Copy example')}</Button><Button onClick={()=>download('sample.jsonl',example)}>JSONL ↓</Button><Button onClick={()=>download('sample.txt','What is AI?')}>TXT ↓</Button></div></details>
 {source==='file'&&<>{button(lang('اختيار ملفات','Choose files'),async()=>{const p=await api.pickFiles(['json','jsonl','txt','csv','parquet']);files(p);if(p.length)display(await call('preview',{paths:p}))})}<small>{paths.join(' · ')}</small></>}
 {source==='hf'&&<><Input placeholder="owner/dataset" value={repo} onChange={e=>{hf(e.target.value);meta(null);pick(0)}}/>{button(lang('معلومات المجموعة','Dataset info'),async()=>meta(await call('info')))}
 {info&&<><p>{info.description}</p><small>{String(info.license||'—')} · {formatBytes(info.size||0)}</small><Select value={String(split)} onChange={e=>pick(+e.target.value)}>{info.splits.map((s:any,i:number)=><option key={i} value={i}>{s.config} / {s.split}</option>)}</Select>{button(lang('معاينة','Preview'),async()=>display(await call('preview')))}</>}</>}
 {['ai','text'].includes(source)&&<Textarea rows={5} value={text} placeholder={source==="ai"&&!generated?lang("موضوع التوليد","Topic"):example} onChange={e=>write(e.target.value)}/>}
 {source==='ai'&&<>{providerUI}{button(lang('توليد','Generate'),async()=>{const result=await generatePairs({providers,providerId:provider,model,topic:text,count:n,stopped:()=>cancel.current});markGenerated(result.length>0);write(result.map(r=>JSON.stringify(kind==='train'?r:{question:r.prompt})).join('\n'))})}</>}
 {preview&&<pre style={{whiteSpace:'pre-wrap',maxHeight:210,overflow:'auto'}} dir="auto">{JSON.stringify(preview,null,2).slice(0,5000)}</pre>}
 {preview?.sample?.[0]&&<small dir="auto">{Object.keys(preview.sample[0]).map(k=>'{'+k+'}').join(' · ')}</small>}
 <details className="hub-extra"><summary>{lang("تحويل الأعمدة والقوالب","Column mapping and templates")}</summary><div className="studio-stack">
 <Input placeholder="Prompt · {word} {title}" value={prompt} onChange={e=>q(e.target.value)}/>
 {kind==='train'&&<Input placeholder="Response · {definition}" value={answer} onChange={e=>a(e.target.value)}/>}
 <Input placeholder={lang('قيمة بديلة','Fallback')} value={fallback} onChange={e=>alt(e.target.value)}/>
 <label><Switch checked={skip} onChange={ignore}/> {lang('تجاوز السجلات الفارغة وغير الصالحة','Skip empty and invalid rows')}</label>
 <label><Switch checked={dedup} onChange={unique}/> {lang('إزالة التكرار','Deduplicate')}</label>
 <div className="profile-actions"><Button onClick={()=>localStorage.setItem('mia-template',JSON.stringify({prompt,answer,fallback}))}>{lang('حفظ القالب','Save template')}</Button>
 <Button onClick={()=>{const t=JSON.parse(localStorage.getItem('mia-template')||'{}');q(t.prompt||'');a(t.answer||'');alt(t.fallback||'')}}>{lang('استعادة القالب','Load template')}</Button>
 {button(lang('معاينة التحويل','Preview conversion'),async()=>display(await call('convert')))}
 </div></div></details>
 </>}
 {step===4&&<>
 {!banks.length&&<p className="hint">{lang("أنشئ أول بنك أسئلة للبدء.","Create your first question bank to begin.")}</p>}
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
 </div></Modal>,document.body)}
 </>
}
