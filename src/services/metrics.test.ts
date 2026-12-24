import { describe, expect, it } from 'vitest';
import { buildSeriesFromProject, seriesToCsv, sliceSeries } from './metrics';
import { projectCategoryOf, resolveProjectType } from '../shared/catalog';
import { normalizeConfig } from './config';

describe('MetricsChart helpers', () => {
  const series = Array.from({ length: 150 }, (_, i) => ({
    step: i + 1,
    loss: Number((2.5 / (i + 1) + 0.1).toFixed(4)),
    val_loss: i % 10 === 0 ? Number((2.6 / (i + 1) + 0.12).toFixed(4)) : undefined,
    lr: 0.001,
  }));

  it('slices last 100 and custom step ranges accurately', () => {
    expect(sliceSeries(series, '100', null, null)).toHaveLength(100);
    expect(sliceSeries(series, '100', null, null)[0].step).toBe(51);
    const custom = sliceSeries(series, 'custom', 20, 40);
    expect(custom).toHaveLength(21);
    expect(custom[0].step).toBe(20);
    expect(custom[custom.length - 1].step).toBe(40);
    expect(sliceSeries(series, 'all', null, null)).toHaveLength(150);
  });

  it('exports CSV with header and values', () => {
    const csv = seriesToCsv(series.slice(0, 2));
    const lines = csv.split('\n');
    expect(lines[0]).toContain('step,loss,val_loss');
    expect(lines).toHaveLength(3);
  });

  it('falls back to legacy loss array when series is absent', () => {
    const pts = buildSeriesFromProject({ loss: [1.5, 1.2, 0.9] });
    expect(pts).toEqual([{ step: 1, loss: 1.5 }, { step: 2, loss: 1.2 }, { step: 3, loss: 0.9 }]);
  });
});

describe('legacy project backward compatibility', () => {
  it('infers projectType and category for old projects without projectType', () => {
    expect(resolveProjectType({ method: 'lora' })).toBe('text_llm');
    expect(resolveProjectType({ method: 'image' })).toBe('image_classification');
    expect(resolveProjectType({ method: 'audio' })).toBe('audio_classification');
    expect(projectCategoryOf({ method: 'image' })).toBe('image');
    expect(projectCategoryOf({ method: 'audio' })).toBe('audio');
    expect(projectCategoryOf({ method: 'scratch' })).toBe('text');
  });

  it('normalizes legacy v2 config preserving old image/audio/text projects', () => {
    const cfg = normalizeConfig({
      version: 2,
      projects: [
        { id: 'old1', name: 'Old LLM', method: 'scratch', status: 'ready', cfg: { method: 'scratch', data: [], pairs: [] }, loss: [2.0, 1.0] },
        { id: 'old2', name: 'Old Img', method: 'image', status: 'ready', cfg: { method: 'image', data: ['/img'], pairs: [] }, loss: [1.0, 0.4] },
      ],
    }, []);
    expect(cfg.projects[0].projectType).toBe('text_llm');
    expect(cfg.projects[0].category).toBe('text');
    expect(cfg.projects[1].projectType).toBe('image_classification');
    expect(cfg.projects[1].category).toBe('image');
  });
});
