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

describe('unified project types & training controls', () => {
  it('builds image classification payload and draft state', () => {
    const form = initialNewProjectForm('image_classification');
    form.name = 'Cats vs Dogs';
    form.media.size = 128;
    form.media.flip = true;
    form.controls.earlyStoppingPatience = 3;
    form.controls.maxCheckpoints = 5;
    const draftRes = buildProjectPayload(form);
    expect(draftRes.ok).toBe(true);
    if (draftRes.ok) {
      expect(draftRes.draft).toBe(true);
      expect(draftRes.cfg.method).toBe('image');
      expect(draftRes.cfg.size).toBe(128);
      expect(draftRes.cfg.flip).toBe(true);
      expect(draftRes.cfg.early_stopping_patience).toBe(3);
      expect(draftRes.cfg.max_checkpoints).toBe(5);
    }
    form.media.folder = '/data/pets';
    const runRes = buildProjectPayload(form);
    expect(runRes.ok).toBe(true);
    if (runRes.ok) {
      expect(runRes.draft).toBe(false);
      expect(runRes.cfg.data).toEqual(['/data/pets']);
    }
  });

  it('builds audio classification payload with duration and controls', () => {
    const form = initialNewProjectForm('audio_classification');
    form.name = 'Voice Commands';
    form.media.folder = '/data/audio';
    form.media.seconds = 5;
    form.media.size = 64;
    form.controls.checkpointSteps = 50;
    const res = buildProjectPayload(form);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.cfg.method).toBe('audio');
      expect(res.cfg.seconds).toBe(5);
      expect(res.cfg.checkpoint_steps).toBe(50);
    }
  });
});
