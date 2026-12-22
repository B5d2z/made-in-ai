import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AudioLines, FolderOpen, Image, Play } from 'lucide-react';
import { Button, Card, Field, Input, Segmented, Slider, Switch } from '../components/ui';
import { Hardware } from '../components/Hardware';
import { api } from '../services/bridge';
import { defaultRag } from '../services/config';
import { suggestModelId } from '../services/modelIds';
import { uid } from '../shared/utils';
import { useAppStore } from '../store/useAppStore';

export function MediaTraining() {
  const navigate = useNavigate();
  const [kind, setKind] = useState<'image' | 'audio'>('image');
  const [name,setName] = useState('');
  const [folder,setFolder] = useState('');
  const [size,setSize] = useState(96);
  const [seconds,setSeconds] = useState(3);
  const [flip,setFlip] = useState(false);
  const [epochs,setEpochs] = useState(8);
  const [batch,setBatch] = useState(8);
  const [engine,setEngine] = useState<'torch' | 'accelerate'>('torch');
  const image = kind === 'image';
  const create = async () => {
    if (!folder || !name.trim()) return;
    const store = useAppStore.getState();
    const id = uid('p');
    const cfg = { method: kind, epochs, batch, size, seconds, flip, engine, lr: .001, data: [folder], pairs: [] };
    store.addProject({ id, name: name.trim(), modelId: suggestModelId(name, store.projects), method: kind,
      cfg, cfg0: cfg, status: 'queued', step: 0, total: 0, phase: '', loss: [], log: [], ev: null, out: null,
      rag: defaultRag(), created: Date.now(), updated: Date.now() });
    navigate('/projects/' + id);
    await store.startProject(id);
  };
  return <div className="page-inner">
    <div className="page-head"><div><h1>تدريب الصور والصوت</h1>
      <p className="sub">درّب مصنّفاً محلياً من الصفر. ضع ملفات كل فئة في مجلد فرعي باسمها ثم اختر المجلد الرئيسي.</p></div></div>
    <Card className="studio-stack">
      <Segmented value={kind} onChange={v => {setKind(v); setFolder('');}} options={[
        { value: 'image', label: 'تصنيف الصور', icon: Image }, { value: 'audio', label: 'تصنيف الصوت', icon: AudioLines },
      ]} />
      <div className="two-col">
        <Field label="اسم المشروع"><Input value={name} onChange={e => setName(e.target.value)} /></Field>
        <Field label="بيانات التدريب" hint={image ? 'JPG · PNG · WEBP · BMP' : 'WAV · FLAC · OGG'}>
          <Button icon={FolderOpen} onClick={async () => { const value = await api.pickDir(); if (value) setFolder(value); }}>اختيار المجلد</Button>
          <small className="hint" dir="auto">{folder}</small>
        </Field>
        <Slider label={image ? 'أبعاد الصورة' : 'دقة الطيف الصوتي'} value={size} min={32} max={256} step={16} onChange={setSize}/>
        {image ? <Field label="تنويع الصور بالقلب الأفقي"><Switch checked={flip} onChange={setFlip} label="قلب أفقي" /></Field>
          : <Slider label="طول المقطع بالثواني" min={1} max={30} value={seconds} onChange={setSeconds}/>}
        <Slider label="الدورات (Epochs)" value={epochs} min={1} max={100} onChange={setEpochs}/>
        <Slider label="حجم الدفعة (Batch Size)" min={1} max={64} value={batch} onChange={setBatch}/>
      </div>
      <div className="block-row"><Segmented value={engine} onChange={setEngine} options={[{ value:'torch', label:'PyTorch' }, { value:'accelerate', label:'HF Accelerate' }]} />
      <Button variant="primary" icon={Play} disabled={!name.trim() || !folder} onClick={() => void create()}>بدء التدريب</Button></div>
      <Hardware />
    </Card>
  </div>;
}
