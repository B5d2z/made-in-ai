import { useEffect, useState } from 'react';
import type { Project } from '../shared/types';
import { formatNumber } from '../shared/utils';
import { api } from '../services/bridge';

type ModelInfo = {
  estimated: boolean;
  params: number;
  trainable_params: number;
  adapter_params: number;
};

const cache = new Map<string, ModelInfo>();

function formatParamCount(value?: number | null) {
  if (value == null || !Number.isFinite(value) || value <= 0) return '—';
  if (value >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(1)}K`;
  return formatNumber(Math.round(value));
}

export function ParamSummary({ project, compact = false }: { project: Project; compact?: boolean }) {
  const key = `${project.id}:${project.updated}:${project.out || ''}`;
  const [info, setInfo] = useState<ModelInfo | null>(cache.get(key) || null);

  useEffect(() => {
    let active = true;
    const cached = cache.get(key);
    if (cached) { setInfo(cached); return; }
    void api.studio<ModelInfo>('modelInfo', { cfg: project.cfg, out: project.out }).then((data) => {
      cache.set(key, data);
      if (active) setInfo(data);
    }).catch(() => { if (active) setInfo(null); });
    return () => { active = false; };
  }, [key, project.cfg, project.out]);

  const params = info?.params ?? project.metrics?.params;
  const trainable = info?.trainable_params ?? project.metrics?.trainable_params;
  const estimated = info ? info.estimated : project.metrics?.params == null;
  if (compact) {
    return (
      <div>
        <small>{estimated ? 'المعاملات (تقديري)' : 'المعاملات'}</small>
        <b dir="ltr">{formatParamCount(params)}</b>
      </div>
    );
  }
  return (
    <>
      <div><small>{estimated ? 'المعاملات الكلية (تقديري)' : 'المعاملات الكلية'}</small><b dir="ltr">{formatParamCount(params)}</b></div>
      <div><small>القابلة للتدريب</small><b dir="ltr">{formatParamCount(trainable)}</b></div>
      {!!info?.adapter_params && <div><small>LoRA</small><b dir="ltr">{formatParamCount(info.adapter_params)}</b></div>}
    </>
  );
}
