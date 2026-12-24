import { useState } from 'react';
import { FolderOpen, ScanSearch } from 'lucide-react';
import { DETECT_ARCH_CARDS } from '../shared/catalog';
import type { NewProjectForm } from '../services/training';
import { api } from '../services/bridge';
import { errorMessage } from '../shared/utils';
import { toast } from '../store/useUiStore';
import { AnnotationStudio } from './AnnotationStudio';
import { Button, Field, Input, Select, Tag } from './ui';

type Inspection = {
  format: string;
  classes: string[];
  images: number;
  boxes: number;
  unlabeled: string[];
  classCounts: Record<string, number>;
  issues: Array<{ file: string; reason: string }>;
  duplicates: unknown[];
  corrupted: unknown[];
};

export function DetectionTrainingConfig({
  step, form, patchMedia, patchControls,
}: {
  step: 1 | 2;
  form: NewProjectForm;
  patchMedia: (value: Partial<NewProjectForm['media']>) => void;
  patchControls: (value: Partial<NewProjectForm['controls']>) => void;
}) {
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const m = form.media;

  const inspect = async (folder: string) => {
    try {
      const data = await api.studio<Inspection>('inspectDetect', { folder });
      setInspection(data);
      if (data.classes?.length) patchMedia({ classNames: data.classes, detectFormat: data.format });
    } catch (err) {
      toast('تعذّر فحص مجموعة الاكتشاف: ' + errorMessage(err), 'error');
    }
  };

  if (step === 1) {
    return (
      <>
        <div className="arch-grid">
          {DETECT_ARCH_CARDS.map((card) => (
            <button type="button" key={card.id} className={m.detectArch === card.id ? 'arch-card on' : 'arch-card'} onClick={() => patchMedia({ detectArch: card.id })}>
              <b>{card.title}</b>
              <i>{card.subtitle}</i>
              <span>{card.description}</span>
            </button>
          ))}
        </div>
        <div className="two-col">
          <Field label="أبعاد الصورة" hint="تصغير الصور يقلل استهلاك الذاكرة. 128 مناسب للأجهزة ذات 4GB.">
            <Input type="number" min={64} max={640} value={m.size} onChange={(e) => patchMedia({ size: Math.max(64, Number(e.target.value) || 128) })} />
          </Field>
          <Field label="طريقة التهيئة">
            <Select value={m.initMode} onChange={(e) => patchMedia({ initMode: e.target.value as NewProjectForm['media']['initMode'] })}>
              <option value="scratch">تدريب من الصفر</option>
              <option value="pretrained">أوزان جاهزة إن توفرت</option>
            </Select>
          </Field>
          <Field label="عدد الدورات"><Input type="number" min={1} value={m.epochs} onChange={(e) => patchMedia({ epochs: Math.max(1, Number(e.target.value) || 1) })} /></Field>
          <Field label="حجم الدفعة" hint="ابدأ بدفعة صغيرة على الأجهزة محدودة الذاكرة."><Input type="number" min={1} value={m.batch} onChange={(e) => patchMedia({ batch: Math.max(1, Number(e.target.value) || 1) })} /></Field>
          <Field label="معدل التعلم"><Input value={m.lr} onChange={(e) => patchMedia({ lr: e.target.value })} /></Field>
          <Field label="حد الثقة"><Input type="number" min={0.05} max={0.95} step={0.05} value={m.conf} onChange={(e) => patchMedia({ conf: Number(e.target.value) || 0.25 })} /></Field>
          <Field label="IoU لدمج المربعات"><Input type="number" min={0.1} max={0.9} step={0.05} value={m.iou} onChange={(e) => patchMedia({ iou: Number(e.target.value) || 0.45 })} /></Field>
          <Field label="التحقق / الاختبار %">
            <div className="block-row">
              <Input type="number" min={0} max={40} value={m.valSplit} onChange={(e) => patchMedia({ valSplit: Number(e.target.value) || 0 })} />
              <Input type="number" min={0} max={40} value={m.testSplit} onChange={(e) => patchMedia({ testSplit: Number(e.target.value) || 0 })} />
            </div>
          </Field>
        </div>
        <div className="two-col">
          <Field label="إيقاف مبكر (patience)" hint="يتوقف التدريب إذا لم يتحسن mAP50.">
            <Input type="number" min={0} value={form.controls.earlyStoppingPatience} onChange={(e) => patchControls({ earlyStoppingPatience: Math.max(0, Number(e.target.value) || 0) })} />
          </Field>
          <Field label="نقاط الحفظ المحتفظ بها">
            <Input type="number" min={1} value={form.controls.maxCheckpoints} onChange={(e) => patchControls({ maxCheckpoints: Math.max(1, Number(e.target.value) || 3) })} />
          </Field>
        </div>
      </>
    );
  }

  return (
    <>
      <Field label="مجلد مجموعة اكتشاف العناصر" hint="يدعم التوصيف الداخلي وYOLO وCOCO وPascal VOC. الصور الأصلية لا تُعدَّل.">
        <div className="block-row">
          <Input value={m.folder} onChange={(e) => patchMedia({ folder: e.target.value })} />
          <Button icon={FolderOpen} onClick={async () => {
            const dir = await api.pickDir();
            if (!dir) return;
            patchMedia({ folder: dir });
            await inspect(dir);
          }}>اختيار</Button>
          <Button icon={ScanSearch} onClick={() => m.folder && void inspect(m.folder)}>فحص</Button>
        </div>
      </Field>
      {inspection && (
        <div className="metric-strip four">
          <div><small>الصيغة</small><b>{inspection.format}</b></div>
          <div><small>الصور</small><b>{inspection.images}</b></div>
          <div><small>المربعات</small><b>{inspection.boxes}</b></div>
          <div><small>بلا توصيف</small><b>{inspection.unlabeled.length}</b></div>
        </div>
      )}
      {inspection && (
        <div className="row-actions">
          {Object.entries(inspection.classCounts || {}).map(([name, count]) => <Tag key={name}>{name}: {count}</Tag>)}
          {inspection.issues.length > 0 && <Tag tone="warning">{inspection.issues.length} تحديد غير صالح</Tag>}
        </div>
      )}
      <AnnotationStudio folder={m.folder} onFolder={(folder) => { patchMedia({ folder }); void inspect(folder); }} />
    </>
  );
}
