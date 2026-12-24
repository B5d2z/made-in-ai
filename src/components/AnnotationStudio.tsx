import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { FolderOpen, Plus, Save, Trash2, Undo2, X } from 'lucide-react';
import { Button, Field, Input, Select, Tag } from './ui';
import { api } from '../services/bridge';
import { errorMessage } from '../shared/utils';
import { toast } from '../store/useUiStore';

type Box = { cls: number; x1: number; y1: number; x2: number; y2: number; name?: string };
type ImageItem = { file: string; width: number; height: number; boxes: Box[] };

const COLORS = ['#7cc4ff', '#4ade9c', '#f5c35a', '#ff7d7d', '#b7a6ff', '#e6e9f0'];

export function AnnotationStudio({ folder, onFolder, onClose }: { folder: string; onFolder?: (folder: string) => void; onClose?: () => void }) {
  const [classes, setClasses] = useState<string[]>([]);
  const [images, setImages] = useState<ImageItem[]>([]);
  const [index, setIndex] = useState(0);
  const [cls, setCls] = useState(0);
  const [draft, setDraft] = useState<Box | null>(null);
  const [history, setHistory] = useState<ImageItem[][]>([]);
  const [preview, setPreview] = useState('');
  const [filter, setFilter] = useState<'all' | 'empty'>('all');
  const [query, setQuery] = useState('');
  const [className, setClassName] = useState('');
  const [busy, setBusy] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const startRef = useRef<{ x: number; y: number } | null>(null);

  const visible = useMemo(() => images
    .map((item, i) => ({ item, i }))
    .filter(({ item }) => (filter === 'all' || item.boxes.length === 0) && item.file.toLowerCase().includes(query.trim().toLowerCase())), [images, filter, query]);

  const current = images[index];

  const load = async (path: string) => {
    setBusy(true);
    try {
      const data = await api.studio<{ classes: string[]; images: ImageItem[]; format: string }>('loadDetect', { folder: path });
      setClasses(data.classes || []);
      setImages(data.images || []);
      setIndex(0);
      setHistory([]);
    } catch (err) {
      toast('تعذّر تحميل بيانات التوصيف: ' + errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (folder) void load(folder);
  }, [folder]);

  useEffect(() => {
    if (!current) { setPreview(''); return; }
    void api.studio<string>('readImageDataUrl', { file: current.file }).then(setPreview).catch(() => setPreview(''));
  }, [current?.file]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !current || !preview) return;
    const img = new Image();
    img.onload = () => {
      canvas.width = current.width || img.width;
      canvas.height = current.height || img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const drawBox = (box: Box, active = false) => {
        ctx.strokeStyle = COLORS[box.cls % COLORS.length];
        ctx.lineWidth = active ? 3 : 2;
        ctx.strokeRect(box.x1, box.y1, box.x2 - box.x1, box.y2 - box.y1);
        ctx.fillStyle = COLORS[box.cls % COLORS.length];
        ctx.font = '14px sans-serif';
        ctx.fillText(classes[box.cls] || String(box.cls), box.x1 + 4, Math.max(14, box.y1 - 4));
      };
      current.boxes.forEach((box) => drawBox(box));
      if (draft) drawBox(draft, true);
    };
    img.src = preview;
  }, [current, preview, draft, classes]);

  const pushHistory = () => setHistory((prev) => [...prev.slice(-30), images.map((item) => ({ ...item, boxes: item.boxes.map((box) => ({ ...box })) }))]);

  const updateBoxes = (boxes: Box[]) => {
    pushHistory();
    setImages((prev) => prev.map((item, i) => i === index ? { ...item, boxes } : item));
  };

  const canvasPoint = (event: MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * (canvas.width / rect.width),
      y: (event.clientY - rect.top) * (canvas.height / rect.height),
    };
  };

  const save = async () => {
    if (!folder) return;
    setBusy(true);
    try {
      await api.studio('saveDetect', { folder, classes, images });
      toast('حُفظ التوصيف بشكل منفصل عن الصور الأصلية.', 'success');
    } catch (err) {
      toast('تعذّر حفظ التوصيف: ' + errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowRight' || event.key === 'd') setIndex((i) => Math.min(images.length - 1, i + 1));
    if (event.key === 'ArrowLeft' || event.key === 'a') setIndex((i) => Math.max(0, i - 1));
    if ((event.ctrlKey || event.metaKey) && event.key === 'z') {
      const prev = history[history.length - 1];
      if (prev) { setImages(prev); setHistory((h) => h.slice(0, -1)); }
    }
    if (event.key === 'Delete' && current?.boxes.length) updateBoxes(current.boxes.slice(0, -1));
  };

  return (
    <div className="annotation-studio" tabIndex={0} onKeyDown={onKey}>
      <div className="row-actions">
        <Button icon={FolderOpen} onClick={async () => {
          const dir = await api.pickDir();
          if (!dir) return;
          onFolder?.(dir);
          await load(dir);
        }}>اختيار مجلد الصور</Button>
        <Button icon={Save} variant="primary" loading={busy} onClick={() => void save()} disabled={!folder}>حفظ التوصيف</Button>
        <Button icon={Undo2} onClick={() => {
          const prev = history[history.length - 1];
          if (prev) { setImages(prev); setHistory((h) => h.slice(0, -1)); }
        }}>تراجع</Button>
        {onClose && <Button icon={X} onClick={onClose}>إغلاق</Button>}
      </div>
      <div className="two-col">
        <Field label="الفئة الحالية" hint="اختر الفئة قبل رسم المربع. يمكن إضافة فئات جديدة دون تعديل الصور الأصلية.">
          <Select value={String(cls)} onChange={(e) => setCls(Number(e.target.value))}>
            {classes.map((name, i) => <option key={name} value={i}>{name}</option>)}
          </Select>
        </Field>
        <Field label="إضافة فئة" hint="اكتب اسم الفئة ثم اضغط إضافة. الأسماء المكررة لا تُضاف.">
          <div className="block-row">
            <Input
              value={className}
              onChange={(e) => setClassName(e.target.value)}
              placeholder="اسم الفئة"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  const name = className.trim();
                  if (!name || classes.includes(name)) return;
                  setClasses((prev) => [...prev, name]);
                  setClassName('');
                  setCls(classes.length);
                }
              }}
            />
            <Button icon={Plus} onClick={() => {
              const name = className.trim();
              if (!name) { toast('اكتب اسم الفئة أولاً.', 'info'); return; }
              if (classes.includes(name)) { toast('هذه الفئة موجودة مسبقاً.', 'info'); return; }
              setClasses((prev) => [...prev, name]);
              setClassName('');
              setCls(classes.length);
            }}>إضافة</Button>
          </div>
        </Field>
      </div>
      <div className="row-actions">
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="بحث في أسماء الملفات" />
        <Button size="sm" variant={filter === 'all' ? 'primary' : 'ghost'} onClick={() => setFilter('all')}>كل الصور</Button>
        <Button size="sm" variant={filter === 'empty' ? 'primary' : 'ghost'} onClick={() => setFilter('empty')}>غير الموصوفة</Button>
        <Tag>{images.filter((item) => item.boxes.length === 0).length} بلا توصيف</Tag>
        {classes.map((name, i) => <Tag key={name} tone="info">{name}: {images.reduce((n, item) => n + item.boxes.filter((box) => box.cls === i).length, 0)}</Tag>)}
      </div>
      <div className="annotation-layout">
        <div className="annotation-list">
          {visible.map(({ item, i }) => (
            <button type="button" key={item.file} className={i === index ? 'on' : ''} onClick={() => setIndex(i)}>
              {item.file.split(/[\\/]/).pop()} · {item.boxes.length}
            </button>
          ))}
        </div>
        <div className="annotation-canvas-wrap">
          {current ? (
            <canvas
              ref={canvasRef}
              className="annotation-canvas"
              onMouseDown={(event) => { startRef.current = canvasPoint(event); }}
              onMouseMove={(event) => {
                if (!startRef.current) return;
                const point = canvasPoint(event);
                setDraft({ cls, x1: startRef.current.x, y1: startRef.current.y, x2: point.x, y2: point.y });
              }}
              onMouseUp={() => {
                if (draft && Math.abs(draft.x2 - draft.x1) > 3 && Math.abs(draft.y2 - draft.y1) > 3) {
                  const box = {
                    cls,
                    x1: Math.min(draft.x1, draft.x2),
                    y1: Math.min(draft.y1, draft.y2),
                    x2: Math.max(draft.x1, draft.x2),
                    y2: Math.max(draft.y1, draft.y2),
                    name: classes[cls],
                  };
                  updateBoxes([...(current?.boxes || []), box]);
                }
                startRef.current = null;
                setDraft(null);
              }}
            />
          ) : <p className="hint">اختر مجلد صور أو مجموعة اكتشاف عناصر لبدء التوصيف.</p>}
        </div>
      </div>
      {current && (
        <div className="row-actions">
          {current.boxes.map((box, i) => (
            <Button key={i} size="sm" icon={Trash2} onClick={() => updateBoxes(current.boxes.filter((_, idx) => idx !== i))}>
              {classes[box.cls] || box.cls}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
