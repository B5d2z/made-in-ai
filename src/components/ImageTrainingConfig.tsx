import { useEffect, useState } from 'react';
import {
  AlertTriangle, Check, Copy, Eye, FolderOpen, Image as ImageIcon, Layers, RefreshCw, ShieldAlert, Sliders, Sparkles,
} from 'lucide-react';
import {
  IMAGE_ARCH_CARDS, MEDIA_LOSS_OPTIONS, MEDIA_OPTIMIZER_OPTIONS,
} from '../shared/catalog';
import type {
  ImageArch, ImageAugConfig, ImageAugPreview, ImageDatasetInspection, MediaCapabilities, MediaInitMode, MediaLossFn, MediaOptimizer,
} from '../shared/types';
import { cx, errorMessage, formatBytes } from '../shared/utils';
import { api } from '../services/bridge';
import { isPretrainedArch, validateSplitRatios, type NewProjectForm } from '../services/training';
import { toast } from '../store/useUiStore';
import { Button, Field, Input, Segmented, Select, Slider, Switch, Tag } from './ui';

type Props = {
  step: 1 | 2;
  form: NewProjectForm;
  patchMedia: (value: Partial<NewProjectForm['media']>) => void;
  patchControls: (value: Partial<NewProjectForm['controls']>) => void;
  patchEngine: (engine: 'torch' | 'accelerate') => void;
  caps: MediaCapabilities | null;
  inspection: ImageDatasetInspection | null;
  setInspection: (data: ImageDatasetInspection | null) => void;
};

export function ImageTrainingConfig({
  step,
  form,
  patchMedia,
  patchControls,
  patchEngine,
  caps,
  inspection,
  setInspection,
}: Props) {
  const [scanning, setScanning] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [previewData, setPreviewData] = useState<ImageAugPreview | null>(null);
  const [previewFile, setPreviewFile] = useState<string>('');

  const m = form.media;
  const aug = m.imageAug;
  const split = validateSplitRatios(m.valSplit, m.testSplit);
  const canPretrain = isPretrainedArch(m.imageArch) && !!caps?.torchvision;

  const patchAug = (next: Partial<ImageAugConfig>) => {
    const merged = { ...aug, ...next };
    patchMedia({ imageAug: merged, flip: !!merged.hFlip });
  };

  useEffect(() => {
    if (!previewFile && inspection?.classes?.length) {
      const first = inspection.classes.find((c) => c.samples.length > 0)?.samples[0] || '';
      if (first) setPreviewFile(first);
    }
  }, [inspection, previewFile]);

  const scanFolder = async (folderPath: string) => {
    if (!folderPath.trim()) return;
    setScanning(true);
    try {
      const report = await api.studio<ImageDatasetInspection>('inspectImageDataset', { folder: folderPath });
      setInspection(report);
      const names = report.classes.map((c) => c.name);
      patchMedia({ classNames: names });
      const firstSample = report.classes.find((c) => c.samples.length > 0)?.samples[0] || '';
      setPreviewFile(firstSample);
      setPreviewData(null);
    } catch (err) {
      toast('تعذّر فحص مجلد الصور: ' + errorMessage(err), 'error');
    } finally {
      setScanning(false);
    }
  };

  const pickFolder = async () => {
    try {
      const folder = await api.pickDir();
      if (folder) {
        patchMedia({ folder });
        await scanFolder(folder);
      }
    } catch (err) {
      toast('تعذّر اختيار المجلد: ' + errorMessage(err), 'error');
    }
  };

  const pickLocalWeights = async () => {
    try {
      const [file] = await api.pickFiles(['pt', 'pth']);
      if (file) patchMedia({ localWeights: file });
    } catch (err) {
      toast('تعذّر اختيار ملف الأوزان: ' + errorMessage(err), 'error');
    }
  };

  const runAugPreview = async (targetFile?: string) => {
    const file = targetFile || previewFile;
    if (!file) {
      toast('اختر مجلد الصور في الخطوة التالية أو حدّد صورة للمعاينة.', 'info');
      return;
    }
    setPreviewing(true);
    try {
      const res = await api.studio<ImageAugPreview>('previewImageAug', {
        file,
        size: m.size,
        channels: m.imageChannels,
        aug,
      });
      setPreviewData(res);
    } catch (err) {
      toast('تعذّر معاينة التنويع: ' + errorMessage(err), 'error');
    } finally {
      setPreviewing(false);
    }
  };

  const toggleClass = (className: string) => {
    const current = m.classNames;
    if (current.includes(className)) {
      if (current.length <= 2) {
        toast('يجب الإبقاء على فئتين على الأقل للتصنيف.', 'info');
        return;
      }
      patchMedia({ classNames: current.filter((n) => n !== className) });
    } else {
      patchMedia({ classNames: [...current, className] });
    }
  };

  if (step === 1) {
    return (
      <>
        <div className="training-tools">
          <div className="block-row">
            <span className="label">مكتبة التدريب</span>
            <Segmented
              value={form.engine}
              onChange={patchEngine}
              options={[{ value: 'torch', label: 'PyTorch' }, { value: 'accelerate', label: 'HF Accelerate' }]}
            />
          </div>
        </div>

        <div className="field">
          <span className="label">معمارية نموذج الصور</span>
          <div className="hint">اختر بنية الشبكة العصبية المناسبة لحجم بياناتك وموارد جهازك. المعماريات المدمجة تعمل بدون مكتبات إضافية.</div>
          <div className="arch-grid">
            {IMAGE_ARCH_CARDS.map((card) => {
              const active = m.imageArch === card.id;
              const disabled = !!card.requiresTorchvision && !caps?.torchvision;
              return (
                <button
                  type="button"
                  key={card.id}
                  disabled={disabled}
                  className={cx('arch-card', active && 'on', disabled && 'disabled')}
                  onClick={() => {
                    const nextInit: MediaInitMode = card.pretrained && m.initMode === 'pretrained' ? 'pretrained' : (m.initMode === 'local' ? 'local' : 'scratch');
                    patchMedia({ imageArch: card.id as ImageArch, initMode: nextInit });
                  }}
                >
                  <div className="arch-card-head">
                    <b>{card.title}</b>
                    <span className={cx('method-check', active && 'on')}>{active && <Check size={12} />}</span>
                  </div>
                  <small>{card.subtitle}</small>
                  <p>{card.description}</p>
                  {disabled && <Tag tone="warning">يتطلب torchvision</Tag>}
                </button>
              );
            })}
          </div>
        </div>

        <div className="two-col">
          <Field
            label="طريقة تهيئة الأوزان"
            hint="التدريب من الصفر يبني النموذج بالكامل على بياناتك، أو يمكنك نقل التعلم من أوزان جاهزة أو نقطة حفظ محلية."
          >
            <Segmented
              value={m.initMode}
              onChange={(val) => patchMedia({ initMode: val as MediaInitMode })}
              options={[
                { value: 'scratch', label: 'من الصفر' },
                ...(canPretrain ? [{ value: 'pretrained', label: 'نموذج أساسي جاهز' }] : []),
                { value: 'local', label: 'أوزان محلية (.pt)' },
              ]}
            />
          </Field>

          <Field
            label="القنوات اللونية"
            hint="RGB (3 قنوات) للصور الملونة، أو تدرج رمادي (قناة واحدة) للصور الطبية والمستندات لتسريع التدريب."
          >
            <Segmented
              value={String(m.imageChannels)}
              onChange={(val) => patchMedia({ imageChannels: Number(val) === 1 ? 1 : 3 })}
              options={[
                { value: '3', label: 'ملوّن (RGB · 3)' },
                { value: '1', label: 'رمادي (Gray · 1)' },
              ]}
            />
          </Field>
        </div>

        {m.initMode === 'local' && (
          <Field label="ملف الأوزان المحلية" hint="سيتم تحميل الأوزان المتوافقة كخطوة بداية قبل التدريب على بياناتك.">
            <div className="inline-row">
              <Input dir="ltr" className="mono" value={m.localWeights} onChange={(e) => patchMedia({ localWeights: e.target.value })} placeholder="/path/to/classifier.pt" />
              <Button variant="soft" icon={FolderOpen} onClick={() => void pickLocalWeights()}>استعراض</Button>
            </div>
          </Field>
        )}

        <div className="two-col">
          <Slider
            label="أبعاد الصورة (Image Size)"
            hint="الدقة الأكبر تلتقط تفاصيل أدق لكنها تستهلك ذاكرة ووقتاً أطول."
            value={m.size}
            min={32}
            max={384}
            step={16}
            unit="px"
            onChange={(size) => patchMedia({ size })}
          />
          <Slider
            label="الدورات (Epochs)"
            hint="عدد مرات مرور النموذج على كامل مجموعة التدريب."
            value={m.epochs}
            min={1}
            max={150}
            onChange={(epochs) => patchMedia({ epochs })}
          />
          <Slider
            label="حجم الدفعة (Batch Size)"
            hint="عدد الصور المعالجة معاً في كل خطوة؛ خفّضه عند محدودية الذاكرة."
            value={m.batch}
            min={1}
            max={128}
            onChange={(batch) => patchMedia({ batch })}
          />
          <Field label="معدل التعلم (Learning Rate)" hint="القيمة الموصى بها 0.001 للتدريب من الصفر و 0.0003 للأوزان الجاهزة.">
            <Input dir="ltr" className="mono" value={m.lr} onChange={(e) => patchMedia({ lr: e.target.value })} />
          </Field>
          <Field label="المُحسّن (Optimizer)" hint="AdamW يعطي توازناً ممتازاً، وSGD مناسب للتعميم مع عدد دورات أكبر.">
            <Select value={m.optimizer} onChange={(e) => patchMedia({ optimizer: e.target.value as MediaOptimizer })}>
              {MEDIA_OPTIMIZER_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </Field>
          <Field label="دالة الخسارة (Loss Function)" hint="استخدم Focal Loss عندما تكون بعض الفئات أقل عدداً من غيرها.">
            <Select value={m.lossFn} onChange={(e) => patchMedia({ lossFn: e.target.value as MediaLossFn })}>
              {MEDIA_LOSS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </Field>
        </div>

        <div className="extra-block">
          <div className="extra-head">
            <div>
              <b>تقسيم البيانات (تدريب / تحقق / اختبار) والأداء</b>
              <span>تقسيم طبقي يحافظ على توازن كل فئة مع دعم تراكم التدرجات والدقة المختلطة.</span>
            </div>
            <Tag tone={split.valid ? 'info' : 'danger'}>
              {split.train + '% / ' + split.val + '% / ' + split.test + '%'}
            </Tag>
          </div>
          <div className="split-bar" aria-label="توزيع تقسيم البيانات">
            <span className="split-seg train" style={{ width: Math.max(0, split.train) + '%' }} />
            <span className="split-seg val" style={{ width: split.val + '%' }} />
            <span className="split-seg test" style={{ width: split.test + '%' }} />
          </div>
          <div className="three-col">
            <Slider label="نسبة التحقق (Validation)" value={m.valSplit} min={5} max={35} unit="%" onChange={(valSplit) => patchMedia({ valSplit })} />
            <Slider label="نسبة الاختبار (Test)" value={m.testSplit} min={0} max={35} unit="%" onChange={(testSplit) => patchMedia({ testSplit })} />
            <Slider
              label="تراكم التدرجات (Grad Accum)"
              hint="يحاكي حجم دفعة أكبر دون زيادة استهلاك الذاكرة."
              value={m.gradAccum}
              min={1}
              max={16}
              unit="×"
              onChange={(gradAccum) => patchMedia({ gradAccum })}
            />
          </div>
          <div className="two-col">
            <Field
              label="الدقة المختلطة (Mixed Precision AMP)"
              hint={caps?.cuda ? 'تسرّع التدريب وتقلل استهلاك VRAM على بطاقات NVIDIA.' : 'غير متاحة حالياً لأن الجهاز يعمل على المعالج CPU (تُفعّل تلقائياً مع CUDA).'}
            >
              <Switch
                checked={m.mixedPrecision && !!caps?.cuda}
                disabled={!caps?.cuda}
                onChange={(mixedPrecision) => patchMedia({ mixedPrecision })}
                label="الدقة المختلطة"
              />
            </Field>
            <Field label="تجاهل الصور المكررة" hint="يستبعد الصور المتطابقة تلقائياً لتجنب تسرب البيانات بين التدريب والاختبار.">
              <Switch checked={m.skipDuplicates} onChange={(skipDuplicates) => patchMedia({ skipDuplicates })} label="تجاهل المكررات" />
            </Field>
          </div>
        </div>

        <div className="extra-block">
          <div className="extra-head">
            <div>
              <b>تنويع الصور (Data Augmentation)</b>
              <span>تحويلات عشوائية أثناء التدريب لتعزيز التعميم وتقليل فرط التخصيص.</span>
            </div>
            <Sliders size={16} />
          </div>
          <div className="two-col">
            <Field label="قلب أفقي (Horizontal Flip)" hint="يعكس الصورة أفقياً عشوائياً في نصف الحالات.">
              <Switch checked={aug.hFlip} onChange={(hFlip) => patchAug({ hFlip })} label="قلب أفقي" />
            </Field>
            <Field label="قلب عمودي (Vertical Flip)" hint="مفيد للصور الجوية أو المجهرية غير الحساسة للاتجاه.">
              <Switch checked={aug.vFlip} onChange={(vFlip) => patchAug({ vFlip })} label="قلب عمودي" />
            </Field>
            <Slider label="التدوير (Rotation)" value={aug.rotate} min={0} max={45} unit="°" onChange={(rotate) => patchAug({ rotate })} />
            <Slider label="القص العشوائي (Random Crop)" value={aug.crop} min={0} max={100} unit="%" onChange={(crop) => patchAug({ crop })} />
            <Slider label="تغيير السطوع (Brightness)" value={aug.brightness} min={0} max={100} unit="%" onChange={(brightness) => patchAug({ brightness })} />
            <Slider label="تغيير التباين (Contrast)" value={aug.contrast} min={0} max={100} unit="%" onChange={(contrast) => patchAug({ contrast })} />
            <Slider label="تفاوت الحجم (Resize Jitter)" value={aug.resizeJitter} min={0} max={100} unit="%" onChange={(resizeJitter) => patchAug({ resizeJitter })} />
            <Slider label="إضافة التشويش (Gaussian Noise)" value={aug.noise} min={0} max={100} unit="%" onChange={(noise) => patchAug({ noise })} />
          </div>
        </div>

        <div className="extra-block">
          <div className="extra-head">
            <div>
              <b>التحكم بالتدريب ونقاط الحفظ</b>
              <span>خيارات الإيقاف المبكر وحفظ النقاط التلقائي.</span>
            </div>
          </div>
          <div className="three-col">
            <Field label="الإيقاف المبكر (Patience)" hint="0 = معطّل.">
              <Input type="number" min={0} max={50} value={form.controls.earlyStoppingPatience} onChange={(e) => patchControls({ earlyStoppingPatience: Math.max(0, Number(e.target.value) || 0) })} />
            </Field>
            <Field label="نقاط الحفظ المحتفظ بها" hint="الافتراضي 3.">
              <Input type="number" min={1} max={20} value={form.controls.maxCheckpoints} onChange={(e) => patchControls({ maxCheckpoints: Math.max(1, Number(e.target.value) || 3) })} />
            </Field>
            <Field label="الحفظ كل N خطوة" hint="0 = تلقائي.">
              <Input type="number" min={0} value={form.controls.checkpointSteps} onChange={(e) => patchControls({ checkpointSteps: Math.max(0, Number(e.target.value) || 0) })} />
            </Field>
          </div>
        </div>
      </>
    );
  }

  const maxClassCount = inspection ? Math.max(1, ...inspection.classes.map((c) => c.count)) : 1;

  return (
    <div className="studio-stack">
      <div className="info-strip">
        <ImageIcon size={15} />
        <span>
          اختر مجلداً رئيسياً يحتوي على مجلد فرعي لكل فئة باسمها. التنسيقات المدعومة: JPG و PNG و WEBP و BMP.
        </span>
      </div>

      <Field label="مجلد بيانات الصور" hint="يمكنك حفظ المشروع كمسودة الآن وإضافة المجلد لاحقاً.">
        <div className="inline-row">
          <Input
            dir="ltr"
            className="mono"
            value={m.folder}
            onChange={(e) => patchMedia({ folder: e.target.value })}
            placeholder="/path/to/images-dataset"
          />
          <Button variant="soft" icon={FolderOpen} onClick={() => void pickFolder()}>اختيار مجلد</Button>
          {m.folder && (
            <Button variant="ghost" icon={RefreshCw} loading={scanning} onClick={() => void scanFolder(m.folder)}>
              فحص
            </Button>
          )}
        </div>
      </Field>

      {inspection && (
        <>
          <div className="media-summary-grid">
            <div className="media-stat-box">
              <small>الصور الصالحة</small>
              <strong>{inspection.validFiles}</strong>
              <span>{formatBytes(inspection.totalBytes)}</span>
            </div>
            <div className="media-stat-box">
              <small>عدد الفئات</small>
              <strong>{inspection.classes.length}</strong>
              <span>{m.classNames.length + ' مفعّلة'}</span>
            </div>
            <div className={cx('media-stat-box', inspection.corrupted.length > 0 && 'warn')}>
              <small>صور تالفة</small>
              <strong>{inspection.corrupted.length}</strong>
              <span>تُستبعد تلقائياً</span>
            </div>
            <div className={cx('media-stat-box', inspection.duplicates.length > 0 && 'warn')}>
              <small>صور مكررة</small>
              <strong>{inspection.duplicates.length}</strong>
              <span>{m.skipDuplicates ? 'سيتم تخطيها' : 'مضمّنة'}</span>
            </div>
          </div>

          {inspection.corrupted.length > 0 && (
            <div className="alert-strip warn">
              <ShieldAlert size={15} />
              <span>تم اكتشاف {inspection.corrupted.length} صورة تالفة وسيتم استبعادها تلقائياً قبل بدء التدريب.</span>
            </div>
          )}

          {inspection.duplicates.length > 0 && (
            <div className="alert-strip info">
              <Copy size={15} />
              <span>تم العثور على {inspection.duplicates.length} صورة مكررة بنفس المحتوى.</span>
            </div>
          )}

          <div className="extra-block">
            <div className="extra-head">
              <div>
                <b>توزيع الصور على الفئات</b>
                <span>اضغط على أي فئة لتضمينها أو استبعادها من التدريب.</span>
              </div>
              <Layers size={15} />
            </div>
            <div className="dist-list">
              {inspection.classes.map((cls) => {
                const selected = m.classNames.length === 0 || m.classNames.includes(cls.name);
                const pct = Math.round((cls.count / maxClassCount) * 100);
                return (
                  <button
                    type="button"
                    key={cls.name}
                    className={cx('dist-row', !selected && 'muted')}
                    onClick={() => toggleClass(cls.name)}
                  >
                    <span className="dist-name">{cls.name}</span>
                    <span className="dist-bar-wrap">
                      <span className="dist-bar-fill" style={{ width: pct + '%' }} />
                    </span>
                    <span className="dist-count mono" dir="ltr">{cls.count}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="extra-block">
            <div className="extra-head">
              <div>
                <b>معاينة الصور قبل التدريب</b>
                <span>اضغط على أي صورة لاختيارها في معاينة التنويع المباشرة.</span>
              </div>
              <Eye size={15} />
            </div>
            <div className="thumb-groups">
              {inspection.classes.map((cls) => (
                <div key={cls.name} className="thumb-group">
                  <div className="thumb-group-head">
                    <b>{cls.name}</b>
                    <span>{cls.count}</span>
                  </div>
                  <div className="thumb-grid">
                    {cls.previews.map((p) => (
                      <button
                        type="button"
                        key={p.file}
                        className={cx('thumb-item', previewFile === p.file && 'on')}
                        onClick={() => {
                          setPreviewFile(p.file);
                          void runAugPreview(p.file);
                        }}
                        title={p.name + ' (' + p.width + '×' + p.height + ')'}
                      >
                        <img src={p.dataUrl} alt={p.name} />
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="extra-block">
            <div className="extra-head">
              <div>
                <b>معاينة نتائج تنويع الصور</b>
                <span>يقارن بين الصورة الأصلية ونتيجة تطبيق إعدادات التنويع الحالية فعلياً.</span>
              </div>
              <Button size="sm" variant="soft" icon={Sparkles} loading={previewing} onClick={() => void runAugPreview()}>
                معاينة التنويع
              </Button>
            </div>
            {previewData ? (
              <div className="aug-compare">
                <div className="aug-box">
                  <small>{'الأصلية (' + previewData.size + '×' + previewData.size + ')'}</small>
                  <img src={previewData.original} alt="original" />
                </div>
                <div className="aug-box">
                  <small>بعد التنويع</small>
                  <img src={previewData.augmented} alt="augmented" />
                </div>
              </div>
            ) : (
              <p className="hint">اضغط "معاينة التنويع" أو اختر صورة من المعاينة أعلاه لرؤية تأثير التدوير والقص والسطوع والتشويش.</p>
            )}
          </div>
        </>
      )}

      {!inspection && m.folder && !scanning && (
        <div className="alert-strip info">
          <AlertTriangle size={15} />
          <span>اضغط "فحص" لتحليل الفئات واكتشاف الصور التالفة والمكررة ومعاينة التنويع.</span>
        </div>
      )}
    </div>
  );
}