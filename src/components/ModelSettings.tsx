import { useEffect, useMemo, useState } from 'react';
import { Save, SlidersHorizontal } from 'lucide-react';
import type { Project, ProjectCfg } from '../shared/types';
import { METHOD_LABEL } from '../shared/catalog';
import { formatBytes, formatNumber } from '../shared/utils';
import { HIDDEN_CONFIG_KEYS, configHint, configLabel } from '../shared/configLabels';
import { api } from '../services/bridge';
import { useAppStore } from '../store/useAppStore';
import { toast } from '../store/useUiStore';
import { Button, Card, CardHead, Field, Input, KeyValue, Spinner } from './ui';

type LayerRow = { name: string; shape: number[]; params: number; trainable: boolean };
type ModelInfo = {
  estimated: boolean;
  params: number;
  trainable_params: number;
  adapter_params: number;
  layers: LayerRow[];
  disk_bytes: number;
  memory: { fp32: number; fp16: number; int8: number; int4: number };
  vocab?: number | null;
  ctx?: number | null;
  tokenizer?: string | null;
  classes?: string[];
  arch?: string;
};

function formatParamCount(value?: number | null) {
  if (value == null || !Number.isFinite(value) || value <= 0) return '—';
  if (value >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(1)}K`;
  return formatNumber(Math.round(value));
}

function shown(value: unknown) {
  if (value == null || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'مفعّل' : 'معطّل';
  if (Array.isArray(value)) return value.length ? value.join(', ') : '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

const EDITABLE_BEFORE_TRAIN = new Set([
  'lr', 'epochs', 'batch', 'ctx', 'rank', 'alpha', 'size', 'channels', 'sample_rate',
  'min_duration', 'max_duration', 'seconds', 'optimizer', 'loss_fn', 'val_split', 'test_split',
  'grad_accum', 'mixed_precision', 'early_stopping_patience', 'early_stopping_min_delta',
  'max_checkpoints', 'checkpoint_steps', 'gradient_checkpointing', 'conf', 'iou', 'temp', 'kl',
  'lr_scheduler', 'warmup_steps', 'group_size', 'max_new', 'temperature', 'rl_algo',
]);

const STRUCTURAL = new Set(['arch', 'layers', 'hidden', 'heads', 'base', 'teacher', 'student', 'method', 'init_mode']);

export function ModelSettings({ project }: { project: Project }) {
  const patchProject = useAppStore((state) => state.patchProject);
  const [info, setInfo] = useState<ModelInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState<ProjectCfg>(project.cfg);
  const started = !!project.out || project.status === 'training' || project.status === 'ready' || !!project.hasModel;
  const cfg = project.cfg;

  useEffect(() => { setDraft(project.cfg); }, [project.id, project.cfg]);

  useEffect(() => {
    if (project.status === 'training') {
      setInfo(null);
      setLoading(false);
      setLoadError('');
      return;
    }
    let active = true;
    setLoading(true);
    setLoadError('');
    void api.studio<ModelInfo>('modelInfo', { cfg: project.cfg, out: project.out }).then((data) => {
      if (!active) return;
      setInfo(data);
      setLoading(false);
    }).catch((error) => {
      if (!active) return;
      setInfo(null);
      setLoadError(error instanceof Error ? error.message : 'تعذّر حساب تفاصيل النموذج.');
      setLoading(false);
    });
    return () => { active = false; };
  }, [project.id, project.out, project.cfg, project.status]);

  const fields = useMemo(() => {
    const keys = new Set<string>([
      'method', 'arch', 'base', 'teacher', 'student', 'teacherApi', 'teacherModel',
      'layers', 'hidden', 'heads', 'ctx', 'rank', 'alpha', 'gradient_checkpointing',
      'lr', 'lr_scheduler', 'warmup_steps', 'epochs', 'batch', 'optimizer', 'loss_fn',
      'grad_accum', 'mixed_precision', 'engine', 'size', 'channels', 'class_names',
      'sample_rate', 'min_duration', 'max_duration', 'seconds', 'language', 'dialect',
      'audio_task', 'init_mode', 'local_weights', 'val_split', 'test_split',
      'early_stopping_patience', 'early_stopping_min_delta', 'max_checkpoints',
      'checkpoint_steps', 'checkpoint_seconds', 'image_aug', 'audio_aug', 'audio_preprocess',
      'flip', 'skip_duplicates', 'conf', 'iou', 'detect_format', 'temp', 'kl', 'beta',
      'system',
    ]);
    Object.keys(cfg).forEach((key) => keys.add(key));
    return [...keys].filter((key) => {
      if (HIDDEN_CONFIG_KEYS.has(key)) return false;
      const value = cfg[key];
      if (value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) {
        return ['method', 'lr', 'epochs', 'batch'].includes(key);
      }
      return true;
    });
  }, [cfg]);

  const save = () => {
    patchProject(project.id, { cfg: { ...project.cfg, ...draft } });
    toast('تم حفظ إعدادات النموذج.', 'success');
  };

  return (
    <div className="detail-main">
      <Card>
        <CardHead
          title="إعدادات النموذج"
          icon={SlidersHorizontal}
          hint={loading ? 'جارٍ حساب تفاصيل النموذج...' : loadError ? 'تعذّر قراءة النموذج المحفوظ' : info?.estimated ? 'تقدير من الإعدادات' : 'محسوب من النموذج المحفوظ'}
        />
        {loading && <p className="hint"><Spinner size={14} /> جارٍ حساب تفاصيل النموذج...</p>}
        {loadError && !loading && <p className="hint">{loadError}</p>}
        <div className="metric-strip four">
          <div><small>المعاملات الكلية</small><b dir="ltr">{formatParamCount(info?.params ?? project.metrics?.params)}</b></div>
          <div><small>المعاملات القابلة للتدريب</small><b dir="ltr">{formatParamCount(info?.trainable_params ?? project.metrics?.trainable_params)}</b></div>
          <div><small>معاملات LoRA</small><b dir="ltr">{formatParamCount(info?.adapter_params)}</b></div>
          <div><small>حجم الملفات على القرص</small><b dir="ltr">{info?.disk_bytes ? formatBytes(info.disk_bytes) : '—'}</b></div>
        </div>
        {info?.memory && (
          <div className="kv-list">
            <KeyValue label="الذاكرة التقديرية" mono>{`fp32 ${formatBytes(info.memory.fp32)} · fp16 ${formatBytes(info.memory.fp16)} · int8 ${formatBytes(info.memory.int8)} · 4-bit ${formatBytes(info.memory.int4)}`}</KeyValue>
            {info.tokenizer && <KeyValue label="Tokenizer" mono>{String(info.tokenizer)}</KeyValue>}
            {info.vocab != null && <KeyValue label="حجم المفردات" mono>{String(info.vocab)}</KeyValue>}
            {info.ctx != null && <KeyValue label="طول السياق" mono>{String(info.ctx)}</KeyValue>}
            <KeyValue label="الطريقة">{METHOD_LABEL[project.method] || project.method}</KeyValue>
          </div>
        )}
      </Card>

      <Card>
        <CardHead title="كل إعدادات المشروع" icon={SlidersHorizontal} actions={<Button size="sm" variant="primary" icon={Save} onClick={save}>حفظ الإعدادات</Button>} />
        <div className="model-settings-grid">
          {fields.map((key) => {
            const editable = EDITABLE_BEFORE_TRAIN.has(key) && !(started && STRUCTURAL.has(key));
            const locked = started && (STRUCTURAL.has(key) || !EDITABLE_BEFORE_TRAIN.has(key));
            const label = configLabel(key);
            const hint = started && !EDITABLE_BEFORE_TRAIN.has(key) ? 'لا يمكن تعديل هذا الحقل بعد بدء التدريب.' : configHint(key);
            if (!editable || locked && STRUCTURAL.has(key)) {
              return <KeyValue key={key} label={label} mono>{shown(cfg[key])}</KeyValue>;
            }
            if (typeof cfg[key] === 'boolean' || typeof draft[key] === 'boolean') {
              return (
                <Field key={key} label={label} hint={hint}>
                  <Input value={draft[key] ? 'مفعّل' : 'معطّل'} onChange={(e) => setDraft({ ...draft, [key]: e.target.value === 'مفعّل' || e.target.value === 'true' })} disabled={started && !EDITABLE_BEFORE_TRAIN.has(key)} />
                </Field>
              );
            }
            if (typeof cfg[key] === 'object') {
              return <KeyValue key={key} label={label} mono>{shown(cfg[key])}</KeyValue>;
            }
            return (
              <Field key={key} label={label} hint={hint}>
                <Input
                  dir="ltr"
                  value={draft[key] == null ? '' : String(draft[key])}
                  disabled={started && !EDITABLE_BEFORE_TRAIN.has(key)}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const num = Number(raw);
                    setDraft({ ...draft, [key]: raw !== '' && Number.isFinite(num) && typeof cfg[key] === 'number' ? num : raw });
                  }}
                />
              </Field>
            );
          })}
        </div>
      </Card>

      {!!info?.layers?.length && (
        <Card>
          <CardHead title="تفصيل الطبقات" icon={SlidersHorizontal} hint={`${info.layers.length}`} />
          <table className="model-settings-table">
            <thead>
              <tr><th>الاسم</th><th>الشكل</th><th>المعاملات</th><th>قابل للتدريب</th></tr>
            </thead>
            <tbody>
              {info.layers.map((row) => (
                <tr key={row.name}>
                  <td className="ltr">{row.name}</td>
                  <td className="ltr">{row.shape.join('×')}</td>
                  <td className="ltr">{formatNumber(row.params)}</td>
                  <td>{row.trainable ? 'نعم' : 'لا'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
