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

describe('phase 2 image and audio project payloads', () => {
  it('builds rich image classification payload with arch, channels, split, and augmentations', () => {
    const form = initialNewProjectForm('image_classification');
    form.name = 'Vision Classifier';
    form.media.folder = '/data/images';
    form.media.imageArch = 'resnet_small';
    form.media.imageChannels = 1;
    form.media.size = 128;
    form.media.optimizer = 'sgd';
    form.media.lossFn = 'focal';
    form.media.valSplit = 20;
    form.media.testSplit = 10;
    form.media.gradAccum = 4;
    form.media.imageAug = {
      hFlip: true,
      vFlip: true,
      rotate: 20,
      crop: 30,
      brightness: 25,
      contrast: 20,
      resizeJitter: 15,
      noise: 10,
    };
    const res = buildProjectPayload(form);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.draft).toBe(false);
    expect(res.cfg.method).toBe('image');
    expect(res.cfg.arch).toBe('resnet_small');
    expect(res.cfg.channels).toBe(1);
    expect(res.cfg.optimizer).toBe('sgd');
    expect(res.cfg.loss_fn).toBe('focal');
    expect(res.cfg.val_split).toBe(20);
    expect(res.cfg.test_split).toBe(10);
    expect(res.cfg.grad_accum).toBe(4);
    expect(res.cfg.image_aug?.rotate).toBe(20);
    expect(res.cfg.image_aug?.vFlip).toBe(true);
  });

  it('builds rich audio classification payload with sample rate, preprocess, dialect, and audio augs', () => {
    const form = initialNewProjectForm('audio_classification');
    form.name = 'Arabic Commands';
    form.media.folder = '/data/audio';
    form.media.audioArch = 'audio_crnn';
    form.media.audioTask = 'keyword_spotting';
    form.media.sampleRate = 22050;
    form.media.audioChannels = 2;
    form.media.minDuration = 0.5;
    form.media.maxDuration = 5;
    form.media.language = 'ar';
    form.media.dialect = 'خليجي';
    form.media.audioPreprocess = { denoise: true, normalize: true, splitLong: true };
    form.media.audioAug = { speed: 25, pitch: 20, noise: 15, gain: 30, timeShift: 20 };
    const res = buildProjectPayload(form);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.cfg.method).toBe('audio');
    expect(res.cfg.arch).toBe('audio_crnn');
    expect(res.cfg.sample_rate).toBe(22050);
    expect(res.cfg.channels).toBe(2);
    expect(res.cfg.language).toBe('ar');
    expect(res.cfg.dialect).toBe('خليجي');
    expect(res.cfg.audio_preprocess?.denoise).toBe(true);
    expect(res.cfg.audio_preprocess?.splitLong).toBe(true);
    expect(res.cfg.audio_aug?.pitch).toBe(20);
  });

  it('rejects invalid audio duration bounds and oversized splits', () => {
    const form = initialNewProjectForm('audio_classification');
    form.name = 'Bad Audio';
    form.media.minDuration = 5;
    form.media.maxDuration = 3;
    const r1 = buildProjectPayload(form);
    expect(r1.ok).toBe(false);

    const f2 = initialNewProjectForm('image_classification');
    f2.name = 'Bad Split';
    f2.media.valSplit = 35;
    f2.media.testSplit = 35;
    const r2 = buildProjectPayload(f2);
    expect(r2.ok).toBe(false);
  });

  it('validates split ratios and encodes mono WAV base64 headers cleanly', async () => {
    const { validateSplitRatios, encodeMonoWavBase64, isPretrainedArch } = await import('./training');
    expect(validateSplitRatios(15, 15)).toEqual({ train: 70, val: 15, test: 15, valid: true });
    expect(validateSplitRatios(35, 35).valid).toBe(false);
    expect(isPretrainedArch('resnet18')).toBe(true);
    expect(isPretrainedArch('tiny_cnn')).toBe(false);
    const wav = encodeMonoWavBase64(new Float32Array([0, 0.5, -0.5, 0]), 16000);
    expect(wav.startsWith('data:audio/wav;base64,')).toBe(true);
  });

  it('builds an object detection payload from the unified project form', () => {
    const form = initialNewProjectForm('object_detection');
    form.name = 'Boxes';
    form.media.folder = '/data/detect';
    form.media.detectArch = 'tinydet';
    form.media.size = 128;
    const res = buildProjectPayload(form);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.cfg.method).toBe('detect');
    expect(res.cfg.arch).toBe('tinydet');
    expect(res.cfg.size).toBe(128);
    expect(res.cfg.data).toEqual(['/data/detect']);
  });

  it('builds an RL payload with rule rewards and preference pairs', () => {
    const form = initialNewProjectForm();
    form.name = 'Reward tune';
    form.method = 'rl';
    form.rl.base = 'local-model';
    form.rl.ruleKeyword = 'نعم';
    form.dpoEnabled = true;
    form.dpoPairs = [{ prompt: 'هل أنت جاهز؟', chosen: 'نعم، جاهز.', rejected: 'لا أعرف.' }];
    form.datasetIds = ['ds-aaaaaaaaaaaa'];
    const res = buildProjectPayload(form);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.cfg.method).toBe('rl');
    expect(res.cfg.rl_algo).toBe('grpo');
    expect(Array.isArray(res.cfg.reward_rules) && res.cfg.reward_rules.length).toBeGreaterThan(0);
    expect(res.cfg.pairs).toHaveLength(1);
  });
});
