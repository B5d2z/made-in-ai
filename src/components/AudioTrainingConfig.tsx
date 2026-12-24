import { useState } from 'react';
import {
  Activity, AudioLines, Check, Copy, FolderOpen, Languages, Play, RefreshCw, ShieldAlert, Sliders, Sparkles, Volume2, VolumeX, Waves,
} from 'lucide-react';
import {
  AUDIO_ARCH_CARDS, AUDIO_DIALECT_OPTIONS, AUDIO_LANGUAGE_OPTIONS, AUDIO_TASK_OPTIONS, MEDIA_LOSS_OPTIONS, MEDIA_OPTIMIZER_OPTIONS,
} from '../shared/catalog';
import type {
  AudioArch, AudioAugConfig, AudioDatasetInspection, AudioPreprocessConfig, AudioSampleInspection, MediaCapabilities, MediaInitMode, MediaLossFn, MediaOptimizer,
} from '../shared/types';
import { cx, errorMessage, formatBytes } from '../shared/utils';
import { api } from '../services/bridge';
import { validateSplitRatios, type NewProjectForm } from '../services/training';
import { toast } from '../store/useUiStore';
import { Button, Field, Input, Segmented, Select, Slider, Switch, Tag } from './ui';

type Props = {
  step: 1 | 2;
  form: NewProjectForm;
  patchMedia: (value: Partial<NewProjectForm['media']>) => void;
  patchControls: (value: Partial<NewProjectForm['controls']>) => void;
  patchEngine: (engine: 'torch' | 'accelerate') => void;
  caps: MediaCapabilities | null;
  inspection: AudioDatasetInspection | null;
  setInspection: (data: AudioDatasetInspection | null) => void;
};

function WaveformSvg({ peaks, tone = 'accent' }: { peaks: number[]; tone?: 'accent' | 'alt' }) {
  const safe = peaks.length ? peaks : [0.1, 0.2, 0.1];
  return (
    <svg className={cx('waveform-svg', tone)} viewBox={'0 0 ' + safe.length * 3 + ' 64'} preserveAspectRatio="none">
      {safe.map((val, idx) => {
        const h = Math.max(2, Math.min(60, val * 60));
        const y = (64 - h) / 2;
        return <rect key={idx} x={idx * 3} y={y} width="2" height={h} rx="1" />;
      })}
    </svg>
  );
}

export function AudioTrainingConfig({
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
  const [sampleLoading, setSampleLoading] = useState(false);
  const [sampleView, setSampleView] = useState<AudioSampleInspection | null>(null);
  const [selectedFile, setSelectedFile] = useState<string>('');

  const m = form.media;
  const prep = m.audioPreprocess;
  const aug = m.audioAug;
  const split = validateSplitRatios(m.valSplit, m.testSplit);

  const patchPrep = (next: Partial<AudioPreprocessConfig>) => patchMedia({ audioPreprocess: { ...prep, ...next } });
  const patchAug = (next: Partial<AudioAugConfig>) => patchMedia({ audioAug: { ...aug, ...next } });

  const loadSample = async (file: string, withAug: boolean) => {
    if (!file) return;
    setSelectedFile(file);
    setSampleLoading(true);
    try {
      const res = await api.studio<AudioSampleInspection>('inspectAudioSample', {
        file,
        sampleRate: m.sampleRate,
        channels: m.audioChannels,
        maxSeconds: Math.max(4, m.maxDuration),
        preprocess: withAug ? prep : undefined,
        aug: withAug ? aug : undefined,
      });
      setSampleView(res);
    } catch (err) {
      toast('تعذّر معاينة التسجيل الصوتي: ' + errorMessage(err), 'error');
    } finally {
      setSampleLoading(false);
    }
  };

  const scanFolder = async (folderPath: string) => {
    if (!folderPath.trim()) return;
    setScanning(true);
    try {
      const report = await api.studio<AudioDatasetInspection>('inspectAudioDataset', {
        folder: folderPath,
        options: {
          minDuration: m.minDuration,
          maxDuration: m.maxDuration,
          sampleRate: m.sampleRate,
        },
      });
      setInspection(report);
      patchMedia({ classNames: report.classes.map((c) => c.name) });
      const first = report.classes.find((c) => c.samples.length > 0)?.samples[0]?.file || '';
      setSelectedFile(first);
      setSampleView(null);
      if (first) void loadSample(first, false);
    } catch (err) {
      toast('تعذّر فحص مجلد الصوت: ' + errorMessage(err), 'error');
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

  if (step === 1) {
    return (
      <div className="audio-studio-flow">
        <div className="audio-banner">
          <div className="audio-banner-left">
            <span className="audio-banner-ico"><Waves size={20} /></span>
            <div>
              <b>استوديو إعداد تدريب الصوت</b>
              <span>تحليل الموجات الصوتية والمخطط الطيفي مع معالجة الضوضاء وتنويع الصوت المخصص.</span>
            </div>
          </div>
          <div className="audio-format-tags">
            {(caps?.audio_formats || ['.wav', '.flac', '.ogg']).map((ext) => (
              <Tag key={ext} tone="info">{ext.replace('.', '').toUpperCase()}</Tag>
            ))}
          </div>
        </div>

        <div className="two-col">
          <Field
            label="نوع المهمة الصوتية"
            hint="تُستخدم لتوصيف مشروع التصنيف الصوتي وضبط البيانات الوصفية للنموذج."
          >
            <Select value={m.audioTask} onChange={(e) => patchMedia({ audioTask: e.target.value })}>
              {AUDIO_TASK_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </Field>
          <Field label="طريقة تهيئة النموذج" hint="ابدأ من الصفر أو استكمل التدريب من نقطة حفظ صوتية محلية (.pt).">
            <Segmented
              value={m.initMode === 'pretrained' ? 'scratch' : m.initMode}
              onChange={(val) => patchMedia({ initMode: val as MediaInitMode })}
              options={[
                { value: 'scratch', label: 'تدريب من الصفر' },
                { value: 'local', label: 'نموذج محلي (.pt)' },
              ]}
            />
          </Field>
        </div>

        {m.initMode === 'local' && (
          <Field label="ملف النموذج الصوتي المحلي" hint="سيُحمّل الأوزان المتوافقة قبل بدء التدريب.">
            <div className="inline-row">
              <Input dir="ltr" className="mono" value={m.localWeights} onChange={(e) => patchMedia({ localWeights: e.target.value })} placeholder="/path/to/classifier.pt" />
              <Button variant="soft" icon={FolderOpen} onClick={() => void pickLocalWeights()}>استعراض</Button>
            </div>
          </Field>
        )}

        <div className="field">
          <span className="label">معمارية النموذج الصوتي</span>
          <div className="hint">تعمل AudioCNN وAudioResNet وAudioCRNN على المخطط الطيفي، بينما تعمل WaveCNN-1D مباشرة على الموجة الصوتية الخام.</div>
          <div className="arch-grid">
            {AUDIO_ARCH_CARDS.map((card) => {
              const active = m.audioArch === card.id;
              return (
                <button
                  type="button"
                  key={card.id}
                  className={cx('arch-card', active && 'on')}
                  onClick={() => patchMedia({ audioArch: card.id as AudioArch })}
                >
                  <div className="arch-card-head">
                    <b>{card.title}</b>
                    <span className={cx('method-check', active && 'on')}>{active && <Check size={12} />}</span>
                  </div>
                  <small>{card.subtitle}</small>
                  <p>{card.description}</p>
                </button>
              );
            })}
          </div>
        </div>

        <div className="extra-block">
          <div className="extra-head">
            <div>
              <b>خصائص الإشارة الصوتية واللغة</b>
              <span>ضبط معدل أخذ العينات والقنوات والمدة الزمنية للتسجيلات.</span>
            </div>
            <Languages size={16} />
          </div>
          <div className="two-col">
            <Field label="معدل أخذ العينات (Sample Rate)" hint="16 kHz هو المعيار الأمثل للكلام والأوامر، و44.1 kHz للموسيقى والأصوات عالية التردد.">
              <Segmented
                value={String(m.sampleRate)}
                onChange={(val) => patchMedia({ sampleRate: Number(val) })}
                options={[
                  { value: '8000', label: '8 kHz' },
                  { value: '16000', label: '16 kHz' },
                  { value: '22050', label: '22 kHz' },
                  { value: '44100', label: '44.1 kHz' },
                ]}
              />
            </Field>
            <Field label="القنوات الصوتية" hint="الأحادي Mono يكفي لأغلب مهام التصنيف ويضاعف سرعة التدريب.">
              <Segmented
                value={String(m.audioChannels)}
                onChange={(val) => patchMedia({ audioChannels: Number(val) === 2 ? 2 : 1 })}
                options={[
                  { value: '1', label: 'أحادي (Mono · 1)' },
                  { value: '2', label: 'ستيريو (Stereo · 2)' },
                ]}
              />
            </Field>
            <Slider
              label="الحد الأدنى لمدة التسجيل"
              hint="التسجيلات الأقصر من هذه المدة يتم تجاهلها أثناء التدريب."
              value={m.minDuration}
              min={0.1}
              max={10}
              step={0.1}
              unit="ث"
              onChange={(minDuration) => patchMedia({ minDuration })}
            />
            <Slider
              label="الحد الأقصى لمدة التسجيل"
              hint="طول نافذة الإدخال للنموذج؛ المقاطع الأطول تُقص أو تُقسّم."
              value={m.maxDuration}
              min={1}
              max={30}
              step={0.5}
              unit="ث"
              onChange={(maxDuration) => patchMedia({ maxDuration, seconds: Math.round(maxDuration) })}
            />
            <Field label="اللغة" hint="تُحفظ كبيانات وصفية مع النموذج لتسهيل إدارته.">
              <Select value={m.language} onChange={(e) => patchMedia({ language: e.target.value })}>
                {AUDIO_LANGUAGE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
            </Field>
            {m.language === 'ar' ? (
              <Field label="اللهجة العربية" hint="حدّد اللهجة المستهدفة للتسجيلات الصوتية.">
                <Select value={m.dialect} onChange={(e) => patchMedia({ dialect: e.target.value })}>
                  {AUDIO_DIALECT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </Select>
              </Field>
            ) : (
              <Slider
                label="دقة المخطط الطيفي (Spectrogram)"
                hint="لا تؤثر عند اختيار WaveCNN-1D."
                value={m.size}
                min={48}
                max={224}
                step={16}
                unit="px"
                disabled={m.audioArch === 'audio_cnn1d'}
                onChange={(size) => patchMedia({ size })}
              />
            )}
          </div>
        </div>

        <div className="extra-block">
          <div className="extra-head">
            <div>
              <b>معالجة الصوت المسبقة (Audio Preprocessing)</b>
              <span>تحسين جودة التسجيلات تلقائياً قبل استخراج الطيف الترددي.</span>
            </div>
            <Volume2 size={16} />
          </div>
          <div className="three-col">
            <Field label="معالجة وتقليل الضوضاء" hint="تخفيض ضوضاء الخلفية الثابتة عبر البوابة الطيفية (Spectral Gating).">
              <Switch checked={prep.denoise} onChange={(denoise) => patchPrep({ denoise })} label="معالجة الضوضاء" />
            </Field>
            <Field label="توحيد مستوى الصوت" hint="موازنة شدة الصوت (RMS Normalization) بين جميع التسجيلات.">
              <Switch checked={prep.normalize} onChange={(normalize) => patchPrep({ normalize })} label="توحيد مستوى الصوت" />
            </Field>
            <Field label="تقسيم التسجيلات الطويلة" hint="يقسّم التسجيلات الأطول من الحد الأقصى إلى مقاطع تدريبية متداخلة.">
              <Switch checked={prep.splitLong} onChange={(splitLong) => patchPrep({ splitLong })} label="تقسيم المقاطع الطويلة" />
            </Field>
          </div>
        </div>

        <div className="extra-block">
          <div className="extra-head">
            <div>
              <b>تنويع البيانات الصوتية (Audio Augmentation)</b>
              <span>توليد تنويعات واقعية للصوت أثناء التدريب مع إمكانية المعاينة الصوتية في الخطوة التالية.</span>
            </div>
            <Sliders size={16} />
          </div>
          <div className="two-col">
            <Slider label="تغيير سرعة الصوت (Speed)" value={aug.speed} min={0} max={100} unit="%" onChange={(speed) => patchAug({ speed })} />
            <Slider label="تغيير درجة الصوت (Pitch Shift)" value={aug.pitch} min={0} max={100} unit="%" onChange={(pitch) => patchAug({ pitch })} />
            <Slider label="إضافة ضوضاء خلفية (Noise)" value={aug.noise} min={0} max={100} unit="%" onChange={(noise) => patchAug({ noise })} />
            <Slider label="تغيير مستوى الصوت (Gain)" value={aug.gain} min={0} max={100} unit="%" onChange={(gain) => patchAug({ gain })} />
            <Slider label="الإزاحة الزمنية (Time Shift)" value={aug.timeShift} min={0} max={100} unit="%" onChange={(timeShift) => patchAug({ timeShift })} />
          </div>
        </div>

        <div className="extra-block">
          <div className="extra-head">
            <div>
              <b>معاملات التدريب والتقسيم</b>
              <span>ضبط الدورات والدفعة والمُحسّن وتقسيم البيانات.</span>
            </div>
            <Tag tone={split.valid ? 'info' : 'danger'}>{split.train + '% / ' + split.val + '% / ' + split.test + '%'}</Tag>
          </div>
          <div className="two-col">
            <Slider label="الدورات (Epochs)" value={m.epochs} min={1} max={150} onChange={(epochs) => patchMedia({ epochs })} />
            <Slider label="حجم الدفعة (Batch Size)" value={m.batch} min={1} max={64} onChange={(batch) => patchMedia({ batch })} />
            <Field label="معدل التعلم (Learning Rate)" hint="القيمة الموصى بها 0.001.">
              <Input dir="ltr" className="mono" value={m.lr} onChange={(e) => patchMedia({ lr: e.target.value })} />
            </Field>
            <Field label="المُحسّن (Optimizer)">
              <Select value={m.optimizer} onChange={(e) => patchMedia({ optimizer: e.target.value as MediaOptimizer })}>{MEDIA_OPTIMIZER_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>
            </Field>
            <Field label="دالة الخسارة (Loss Function)">
              <Select value={m.lossFn} onChange={(e) => patchMedia({ lossFn: e.target.value as MediaLossFn })}>{MEDIA_LOSS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>
            </Field>
            <Field label="مكتبة التدريب">
              <Segmented value={form.engine} onChange={patchEngine} options={[{ value: 'torch', label: 'PyTorch' }, { value: 'accelerate', label: 'HF Accelerate' }]} />
            </Field>
            <Slider label="نسبة التحقق (Validation)" value={m.valSplit} min={5} max={35} unit="%" onChange={(valSplit) => patchMedia({ valSplit })} />
            <Slider label="نسبة الاختبار (Test)" value={m.testSplit} min={0} max={35} unit="%" onChange={(testSplit) => patchMedia({ testSplit })} />
            <Slider label="تراكم التدرجات (Grad Accum)" value={m.gradAccum} min={1} max={16} unit="×" onChange={(gradAccum) => patchMedia({ gradAccum })} />
            <Field label="الدقة المختلطة (AMP)" hint={caps?.cuda ? 'مفعّلة لبطاقات NVIDIA.' : 'غير متاحة على CPU.'}>
              <Switch checked={m.mixedPrecision && !!caps?.cuda} disabled={!caps?.cuda} onChange={(mixedPrecision) => patchMedia({ mixedPrecision })} label="الدقة المختلطة" />
            </Field>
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
      </div>
    );
  }

  const maxClassCount = inspection ? Math.max(1, ...inspection.classes.map((c) => c.count)) : 1;

  return (
    <div className="studio-stack">
      <div className="info-strip">
        <AudioLines size={15} />
        <span>
          اختر مجلداً رئيسياً يحتوي على مجلد فرعي لكل فئة صوتية باسمها. التنسيقات المدعومة على جهازك:{' '}
          <b dir="ltr">{(caps?.audio_formats || ['.wav', '.flac', '.ogg']).join(' ')}</b>
        </span>
      </div>

      <Field label="مجلد التسجيلات الصوتية" hint="يُفحص المجلد تلقائياً لاكتشاف الملفات التالفة والصامتة والمكررة وحساب المدد الزمنية.">
        <div className="inline-row">
          <Input
            dir="ltr"
            className="mono"
            value={m.folder}
            onChange={(e) => patchMedia({ folder: e.target.value })}
            placeholder="/path/to/audio-dataset"
          />
          <Button variant="soft" icon={FolderOpen} onClick={() => void pickFolder()}>اختيار مجلد</Button>
          {m.folder && (
            <Button variant="ghost" icon={RefreshCw} loading={scanning} onClick={() => void scanFolder(m.folder)}>
              فحص الصوت
            </Button>
          )}
        </div>
      </Field>

      {inspection && (
        <>
          <div className="media-summary-grid">
            <div className="media-stat-box">
              <small>تسجيلات صالحة</small>
              <strong>{inspection.validFiles}</strong>
              <span>{inspection.totalDurationSec.toFixed(1) + ' ث إجمالي'}</span>
            </div>
            <div className="media-stat-box">
              <small>متوسط المدة</small>
              <strong>{inspection.avgDuration + ' ث'}</strong>
              <span>{inspection.minDuration + 'ث — ' + inspection.maxDuration + 'ث'}</span>
            </div>
            <div className={cx('media-stat-box', inspection.corrupted.length > 0 && 'warn')}>
              <small>ملفات تالفة</small>
              <strong>{inspection.corrupted.length}</strong>
              <span>{formatBytes(inspection.totalBytes)}</span>
            </div>
            <div className={cx('media-stat-box', (inspection.silent.length + inspection.duplicates.length) > 0 && 'warn')}>
              <small>صامتة / مكررة</small>
              <strong>{inspection.silent.length + ' / ' + inspection.duplicates.length}</strong>
              <span>{m.skipDuplicates ? 'تخطي المكرر' : 'مضمّنة'}</span>
            </div>
          </div>

          {inspection.corrupted.length > 0 && (
            <div className="alert-strip warn">
              <ShieldAlert size={15} />
              <span>تم اكتشاف {inspection.corrupted.length} ملف صوتي تالف وسيتم تخطيه تلقائياً.</span>
            </div>
          )}
          {inspection.silent.length > 0 && (
            <div className="alert-strip warn">
              <VolumeX size={15} />
              <span>يوجد {inspection.silent.length} تسجيل صامت أو شديد الانخفاض (RMS شبه صفري).</span>
            </div>
          )}
          {inspection.duplicates.length > 0 && (
            <div className="alert-strip info">
              <Copy size={15} />
              <span>تم اكتشاف {inspection.duplicates.length} تسجيل مكرر.</span>
            </div>
          )}

          <div className="extra-block">
            <div className="extra-head">
              <div>
                <b>توزيع الفئات الصوتية وعينات التشغيل</b>
                <span>اضغط على أي تسجيل لمعاينة موجته الصوتية ومخططه الطيفي وتشغيله.</span>
              </div>
              <Activity size={15} />
            </div>
            <div className="dist-list">
              {inspection.classes.map((cls) => {
                const pct = Math.round((cls.count / maxClassCount) * 100);
                return (
                  <div key={cls.name} className="audio-class-card">
                    <div className="dist-row static">
                      <span className="dist-name">{cls.name}</span>
                      <span className="dist-bar-wrap">
                        <span className="dist-bar-fill audio" style={{ width: pct + '%' }} />
                      </span>
                      <span className="dist-count mono" dir="ltr">{cls.count + ' · ' + cls.durationSec + 's'}</span>
                    </div>
                    <div className="audio-sample-chips">
                      {cls.samples.map((s) => (
                        <button
                          type="button"
                          key={s.file}
                          className={cx('audio-chip', selectedFile === s.file && 'on', s.isSilent && 'silent')}
                          onClick={() => void loadSample(s.file, false)}
                        >
                          <Play size={11} />
                          <span className="ltr">{s.name}</span>
                          <small dir="ltr">{s.duration + 's'}</small>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {sampleView && (
            <div className="extra-block audio-inspector-card">
              <div className="extra-head">
                <div>
                  <b>معاينة الموجة الصوتية والمخطط الطيفي</b>
                  <span className="ltr" dir="ltr">{sampleView.name + ' · ' + sampleView.origSampleRate + ' Hz · ' + sampleView.duration + 's'}</span>
                </div>
                <Button
                  size="sm"
                  variant="soft"
                  icon={Sparkles}
                  loading={sampleLoading}
                  onClick={() => void loadSample(sampleView.file, true)}
                >
                  معاينة المعالجة والتنويع
                </Button>
              </div>

              <div className="audio-preview-grid">
                <div className="audio-preview-pane">
                  <small>التسجيل الأصلي</small>
                  <WaveformSvg peaks={sampleView.waveform} tone="accent" />
                  <img className="spectrogram-img" src={sampleView.spectrogram} alt="spectrogram" />
                  <audio controls src={sampleView.audioUrl} className="audio-player" />
                </div>
                {sampleView.processed && (
                  <div className="audio-preview-pane">
                    <small>{'بعد المعالجة والتنويع (' + sampleView.processed.duration + 's)'}</small>
                    <WaveformSvg peaks={sampleView.processed.waveform} tone="alt" />
                    <img className="spectrogram-img" src={sampleView.processed.spectrogram} alt="augmented spectrogram" />
                    <audio controls src={sampleView.processed.audioUrl} className="audio-player" />
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}