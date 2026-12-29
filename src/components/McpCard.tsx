import { useEffect, useState } from 'react';
import { Copy, Plug, Power } from 'lucide-react';
import { api } from '../services/bridge';
import { getLocale } from '../i18n';
import { toast } from '../store/useUiStore';
import { Button, Card, CardHead, Segmented, Tag } from './ui';

export function McpCard({project}:{project?:{id:string;name:string}}={}) {
  const en=getLocale()==='en';
  const [tested,setTested]=useState(false);
  const [server,setServer]=useState<Awaited<ReturnType<NonNullable<typeof api.mcp>>>>({running:false,control:false,url:'',scope:null as string|null|undefined});
  const [mode,setMode]=useState<'read'|'control'>('read');
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  async function manage(action:'start'|'stop'|'status'|'copy'|'test') {
    if (!api.mcp) return;
    setTested(false);setBusy(true);
    setError('');
    try {
      const next=await api.mcp(action,mode==='control');
      setServer({...next,scope:next.scope});
      setTested(action==='test'&&next.running);
      setMode(next.control?'control':'read');
      if (action==='copy'&&next.running) toast(en?'Private MCP configuration copied':'نُسخت إعدادات الاتصال الخاصة','success');
    } catch {
      setError(en?'MCP unavailable. Check local port 38471.':'تعذّر الاتصال بخادم MCP. تأكد من توفر المنفذ 38471.');
    } finally { setBusy(false); }
  }
  useEffect(()=>{void manage('status')},[]);
  useEffect(()=>{
    if(!server.running||busy)return;
    const timer=setInterval(()=>void api.mcp?.('status').then(setServer).catch(()=>setError('MCP offline')),4000);
    return ()=>clearInterval(timer);
  },[server.running,busy]);
  const stats=server.stats;
  if (!api.mcp) return null;
  return <Card>
    <CardHead icon={Plug} title={en?'Local MCP server':'خادم MCP المحلي'}
      hint={en?'Connect a trusted AI assistant while MADE IN AI is open.':'اربط مساعد ذكاء اصطناعي موثوقًا أثناء تشغيل MADE IN AI.'}
      actions={<Tag tone={server.running?'success':'neutral'}>{server.running?(en?'Listening':'يستمع للاتصالات'):(en?'Off':'متوقف')}</Tag>}/>
    <div className="mia-mcp">
      {!server.running && <Segmented<'read'|'control'> value={mode} onChange={setMode} options={[
        {value:'read',label:en?'Read only':'قراءة فقط'},
        {value:'control',label:en?'Ask before actions':'تحكم بموافقتي'}
      ]}/>}
      <div className="hint">{server.scope?(en?'Project tools are approved for this session. Stop the server to revoke.':'أدوات هذا المشروع مفوّضة في الجلسة الحالية. أوقف الخادم لإلغاء التفويض.'):mode==='read'
        ? (en?'Share project names, dataset metadata, hardware and training metrics.':'مشاركة أسماء المشاريع ومعلومات مجموعات البيانات والجهاز ومؤشرات التدريب.')
        : (en?'Also allow project creation, training controls and model queries. Each action needs your approval.':'السماح أيضًا بإنشاء المشاريع والتحكم بالتدريب وسؤال النماذج. يتطلب كل إجراء موافقتك.')}</div>
      <details className="hub-extra">
        <summary>{en?'Plan and compare with MCP':'التخطيط والمقارنة عبر MCP'}</summary>
        <p className="hint">{en?'Available in read-only mode. Try asking your assistant':'متاح في وضع القراءة فقط. جرّب أن تطلب من مساعدك'}</p>
        <ul>
          <li>{en?'Check my datasets for duplicates and warnings.':'راجع التكرارات والتنبيهات في مجموعات البيانات.'}</li>
          <li>{en?'Preview a three-epoch run with a batch size of four.':'اعرض خطة تدريب لثلاث دورات بدفعة من أربعة أمثلة.'}</li>
          <li>{en?'Show the last 30 training measurements.':'اعرض آخر 30 قراءة للتدريب.'}</li>
          <li>{en?'Compare recorded results across my projects.':'قارن النتائج المسجلة لمشاريعي.'}</li>
        </ul>
      </details>
      {server.running&&server.control&&project&&!server.scope&&<Button onClick={async()=>{
        if(!confirm((en?'Allow MCP to manage training and add data without further prompts until server stop? ':'تفويض المساعد بإدارة التدريب وإضافة البيانات دون تأكيدات حتى إيقاف الخادم؟ ')+project.name))return;
        try{const s=await api.mcp!('scope',project.id);setServer({...s,scope:s.scope})}catch{setError(en?'Wait for pending work':'انتظر انتهاء الطلب الحالي')}
      }}>{en?'Delegate this project':'تفويض هذا النموذج'} · {project.name}</Button>}
      {server.scope&&<Tag tone="warning">{en?'Delegated until server stops':'تفويض حتى إيقاف الخادم'} · {project?.id===server.scope?project.name:server.scope}</Tag>}
      {server.running&&stats&&<section className="mcp-diagnostics">
        <strong>{stats.clientSeen?(en?'Last successful client request':'آخر طلب عميل ناجح')+' · '+new Date(stats.clientSeen).toLocaleTimeString():(en?'No confirmed client activity':'لم يُرصد طلب ناجح من عميل')}</strong>
        <span>{en?'Last request':'آخر طلب'} · <bdi>{stats.last?new Date(stats.last).toLocaleTimeString():'—'}</bdi></span>
        <span>{en?'Succeeded':'ناجحة'} {stats.ok} · {en?'Failed':'فاشلة'} {stats.failed}</span>
        <span>{en?'Active':'قيد التنفيذ'} {stats.active} · {en?'Queued':'في الانتظار'} {stats.queued}</span>
        {stats.lastError&&<span>{en?'Last error':'آخر خطأ'} · <bdi>{stats.lastError}</bdi></span>}
        <Button size="sm" disabled={busy} onClick={()=>void manage('test')}>{en?'Test local connection':'اختبار الاتصال المحلي'}</Button>
        {tested&&<span role="status">{en?'Local discovery passed':'نجح اختبار الخادم المحلي'}</span>}
      </section>}
      {server.running && <>
        <div className="mia-mcp-address"><code dir="ltr">{server.url}</code>
          <Button size="sm" icon={Copy} disabled={busy} onClick={()=>void manage('copy')}>{en?'Copy configuration':'نسخ إعداد الاتصال'}</Button>
        </div>
        <small className="hint">{en?'The copied JSON includes a private session token. Paste it only into your MCP client. Restarting the server changes the token.':'يحتوي JSON المنسوخ على رمز جلسة خاص. الصقه في عميل MCP فقط. يتغير الرمز عند إعادة تشغيل الخادم.'}</small>
      </>}
      {error && <span role="alert">{error}</span>}
      <div><Button icon={Power} loading={busy} variant={server.running?'danger':'primary'} onClick={()=>void manage(server.running?'stop':'start')}>
        {server.running?(en?'Stop server':'إيقاف الخادم'):(en?'Start server':'تشغيل الخادم')}
      </Button></div>
    </div>
  </Card>;
}
