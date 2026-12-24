import { useEffect, useState } from 'react';
import { Cpu, KeyRound, Volume2 } from 'lucide-react';
import { api } from '../services/bridge';
import { playCue, playTrainingSound, trainingSound } from '../services/sounds';
import type { Metrics } from '../shared/types';
import { formatBytes, errorMessage } from '../shared/utils';
import { useAppStore, flushConfig } from '../store/useAppStore';
import { toast } from '../store/useUiStore';
import { Button, Card, CardHead, Field, Input, Select } from './ui';

export function Hardware({ settings = false }: { settings?: boolean }) {
  const [sample, setSample] = useState<Metrics>();
  const [key, setKey] = useState('');
  const config = useAppStore(state => state.settings);
  const [releasing,setReleasing]=useState(false);
  const update = useAppStore(state => state.updateSettings);
  const hasKey = useAppStore(state => state.providers['Hugging Face']?.hasKey);
  const sound = trainingSound(config);
  const device = config.device || 'auto';
  const gpu = sample?.gpus.find(item => device.endsWith(':' + item.index)) ?? sample?.gpus[0];
  useEffect(() => {
    let live = true;
    let timer = 0;
    const poll = async () => {
      if (!document.hidden && api.studio) {
        try { const value = await api.studio<Metrics>('hardware'); if (live) setSample(value); }
        catch { if (live) setSample(undefined); }
      }
      if (live) timer = window.setTimeout(poll, 4000);
    };
    void poll();
    return () => { live = false; clearTimeout(timer); };
  }, []);
  const save = async (remove = false) => {
    try {
      if (remove) await api.deleteSecret('Hugging Face');
      else if (!key.trim() || !await api.saveSecret('Hugging Face', key.trim())) throw Error('تعذّر حفظ المفتاح');
      useAppStore.setState(state => ({ providers: { ...state.providers, 'Hugging Face': {
        ...state.providers['Hugging Face'], hasKey: !remove, keyHint: remove ? '' : '••••',
        ...(remove ? { connected: false, verified: false } : {}),
      } } }));
      setKey('');
      toast(remove ? 'تم حذف المفتاح' : 'تم حفظ المفتاح بأمان', 'success');
    } catch (e) { toast(errorMessage(e), 'error'); }
  };
  const bars = sample && <div className="mia-metrics">
    <Meter name="RAM" pct={100 * sample.used / sample.ram} value={formatBytes(sample.used)} />
    {gpu && <>
      <Meter name="GPU" pct={gpu.load} value={gpu.load + '%'} />
      <Meter name="VRAM" pct={gpu.used * 100 / gpu.total} value={gpu.used + ' / ' + gpu.total + ' MB'} />
    </>}
  </div>;
  if (!settings) return bars;
  return <>
    <Card className="studio-stack">
      <CardHead title="المعالجة والذاكرة" icon={Cpu} />
      <Field label="جهاز التدريب والتشغيل" hint="يسري الاختيار عند بدء تدريب جديد أو إعادة تشغيل التطبيق. الوضع المشترك ينقل خطوات التحديث إلى المعالج ويُوزّع أوزان النماذج المتوافقة حسب الذاكرة.">
        <Select value={device} onChange={e => { update({ device: e.target.value }); void flushConfig(); }}>
          <option value="auto">تلقائي</option>
          <option value="cpu">CPU</option>
          {sample?.gpus.map(item => <option key={item.index} value={'cuda:' + item.index}>{item.name} · {item.total} MB</option>)}
          {sample?.gpus.map(item => <option key={'h'+item.index} value={'hybrid:' + item.index}>CPU + {item.name}</option>)}
        </Select>
      </Field>
      {bars}
      <Button loading={releasing} disabled={releasing} onClick={async()=>{
        if(!window.confirm('إيقاف التدريب بعد حفظ التقدم وفك النماذج المحمّلة؟ سيبقى التطبيق مفتوحًا.'))return;
        setReleasing(true);
        try{await api.studio('release',{});toast('تم تحرير موارد التدريب والتشغيل','success')}
        catch(e){toast(errorMessage(e),'error')}
        finally{setReleasing(false)}
      }}>{releasing?'جارٍ الحفظ والتفريغ…':'تفريغ موارد التطبيق · GPU / RAM / CPU'}</Button>
      <Field label="صوت اكتمال التدريب">
        <div className="input-action">
          <Select value={config.sound || 'chime'} onChange={e => update({ sound: e.target.value })}>
            <option value="chime">رنين</option><option value="soft">هادئ</option><option value="pulse">نبض</option><option value="off">بدون صوت</option>
          </Select>
          <Button icon={Volume2} onClick={() => playCue(config.sound)}>تجربة</Button>
        </div>
      </Field>
      <Field label="صوت أثناء التدريب">
        <div className="input-action">
          <Select value={sound} onChange={e => update({ trainingSound: e.target.value, pulse: e.target.value !== 'off' })}>
            <option value="monitor">جهاز المراقبة الطبي</option>
            <option value="mellow">نغمة دافئة</option>
            <option value="drop">قطرة ماء</option>
            <option value="duet">رنين مزدوج</option>
            <option value="pulse">النبض الأصلي</option>
            <option value="off">بدون صوت</option>
          </Select>
          <Button icon={Volume2} disabled={sound === 'off'} onClick={() => { playTrainingSound(sound); }}>تجربة</Button>
        </div>
      </Field>
    </Card>
    <Card className="studio-stack">
      <CardHead title="Hugging Face" icon={KeyRound} hint="احصل على موافقة ناشر النموذج أولاً، ثم احفظ توكن القراءة المشفّر على هذا الجهاز." />
      <div className="input-action">
        <Input type="password" autoComplete="off" dir="ltr" placeholder={hasKey ? '••••••••' : 'hf_…'} value={key} onChange={e => setKey(e.target.value)} />
        <Button disabled={!key.trim()} onClick={() => void save()}>حفظ</Button>
        {hasKey && <Button onClick={() => void save(true)}>حذف</Button>}
      </div>
    </Card>
  </>;
}

function Meter({ name, pct, value }: { name: string; pct: number; value: string }) {
  return <div dir="ltr"><span>{name} <b>{value}</b></span><div className="progress"><i style={{ width: Math.min(100, pct) + '%' }} /></div></div>;
}
