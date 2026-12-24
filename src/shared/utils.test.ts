import { describe, expect, it } from 'vitest';
import { extractTraceMessage, friendlyErrorText, splitUserError } from './utils';
import { canResumeTraining, evalSummary, isLanguageTask } from './taskMetrics';
import type { Project } from './types';

describe('error sanitizing', () => {
  const traceback = `Traceback (most recent call last):
  File "/tmp/trainer.py", line 1452, in <module>
    emit("result", result=train_tokenizer(...))
ValueError: تحتاج بيانات كافية لتدريب المُرمِّز.`;

  it('extracts the last exception line from a Python traceback', () => {
    expect(extractTraceMessage(traceback)).toBe('تحتاج بيانات كافية لتدريب المُرمِّز.');
  });

  it('keeps traceback details separate from the friendly message', () => {
    const split = splitUserError(new Error(traceback));
    expect(split.message).toBe('تحتاج بيانات كافية لتدريب المُرمِّز.');
    expect(split.detail).toContain('Traceback');
  });

  it('maps missing onnx and offline Ollama to friendly text', () => {
    expect(friendlyErrorText("ModuleNotFoundError: No module named 'onnx'")).toContain('ONNX');
    expect(friendlyErrorText('TypeError: fetch failed')).toContain('Ollama');
  });
});

describe('task metrics and resume', () => {
  it('allows resume only when a saved model exists', () => {
    expect(canResumeTraining({ out: '/tmp/model', hasModel: true })).toBe(true);
    expect(canResumeTraining({ out: '/tmp/model', hasModel: false })).toBe(false);
    expect(canResumeTraining({ out: null, hasModel: true })).toBe(false);
  });

  it('hides perplexity for detection and classification projects', () => {
    expect(isLanguageTask('scratch')).toBe(true);
    expect(isLanguageTask('detect')).toBe(false);
    const detect = { method: 'detect', ev: { loss: 1, ppl: 0, map50: 0.42 } } as Project;
    expect(evalSummary(detect)).toContain('mAP50');
    expect(evalSummary(detect)).not.toContain('PPL');
  });
});
