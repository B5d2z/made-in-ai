import type { Project, TrainPoint } from '../shared/types';

export type WindowPreset = '100' | '500' | '1000' | 'all' | 'custom';

export function buildSeriesFromProject(project: Pick<Project, 'loss' | 'metrics'>): TrainPoint[] {
  const existing = project.metrics?.series;
  if (existing && existing.length > 0) return existing;
  return project.loss.map((loss, idx) => ({ step: idx + 1, loss }));
}

export function sliceSeries(
  series: TrainPoint[],
  preset: WindowPreset,
  customStart: number | null,
  customEnd: number | null,
): TrainPoint[] {
  if (!series.length) return [];
  if (preset === 'custom') {
    const start = customStart ?? series[0].step;
    const end = customEnd ?? series[series.length - 1].step;
    const lo = Math.min(start, end);
    const hi = Math.max(start, end);
    const filtered = series.filter((pt) => pt.step >= lo && pt.step <= hi);
    return filtered.length ? filtered : series;
  }
  if (preset === 'all') return series;
  const count = Number(preset);
  if (!Number.isFinite(count) || count <= 0 || series.length <= count) return series;
  return series.slice(-count);
}

export function seriesToCsv(series: TrainPoint[]): string {
  const cols: Array<keyof TrainPoint> = ['step', 'loss', 'val_loss', 'val_acc', 'lr', 'grad_norm', 'tps', 'sps', 'ram', 'vram', 'gpu_temp', 'gpu_power', 'reward', 'kl', 'policy_loss', 'response_length'];
  const header = cols.join(',');
  const rows = series.map((pt) => cols.map((key) => (pt[key] == null ? '' : String(pt[key]))).join(','));
  return [header, ...rows].join('\n');
}
