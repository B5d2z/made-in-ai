import { describe, expect, it } from 'vitest';
import { configLabel, HIDDEN_CONFIG_KEYS } from './configLabels';

describe('config labels', () => {
  it('maps developer keys to Arabic labels', () => {
    expect(configLabel('ctx')).toBe('طول السياق');
    expect(configLabel('lr')).toBe('معدل التعلم');
    expect(configLabel('max_checkpoints')).toBe('الحد الأقصى لنقاط الحفظ');
  });

  it('hides internal training flags from the settings list', () => {
    expect(HIDDEN_CONFIG_KEYS.has('resume')).toBe(true);
    expect(HIDDEN_CONFIG_KEYS.has('datasetIds')).toBe(false);
  });
});
