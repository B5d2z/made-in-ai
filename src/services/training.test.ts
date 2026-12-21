import { describe, expect, it } from 'vitest';
import { applyProfile, buildProjectPayload, deviceProfile, estimateScratch, initialNewProjectForm } from './training';

describe('training controls', () => {
  it('uses available memory for CPU and dedicated memory for CUDA', () => {
    expect(deviceProfile({ device: 'cpu', free: 4 * 1024 ** 3, gpu: null })).toBe('light');
    expect(deviceProfile({ device: 'cuda', free: 0, gpu: { name: 'GPU', vram: 12 * 1024 ** 3 } })).toBe('medium');
    expect(deviceProfile({ device: 'cuda', free: 0, gpu: { name: 'GPU', vram: 24 * 1024 ** 3 } })).toBe('high');
  });

  it.each(['scratch', 'finetune', 'distill'] as const)('keeps custom context and engine for %s', method => {
    const form = initialNewProjectForm();
    form.method = method;
    form.name = 'demo';
    form.engine = 'accelerate';
    form.finetune.base = 'local';
    form.distill.teacher = 'teacher';
    form.distill.student = 'student';
    const edited = applyProfile(form, 'medium');
    expect(buildProjectPayload(edited)).toMatchObject({ ok: true, cfg: { ctx: 2048, engine: 'accelerate' } });
    edited.context = edited.scratch.ctx = 32768;
    expect(buildProjectPayload(edited)).toMatchObject({ ok: true, cfg: { ctx: 32768, engine: 'accelerate' } });
  });

  it('accounts for context and batch when estimating memory', () => {
    expect(Number(estimateScratch(6, 256, 4096, 4).memoryGB)).toBeGreaterThan(Number(estimateScratch(6, 256, 512, 1).memoryGB));
  });
});
