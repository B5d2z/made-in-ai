import { afterEach, describe, expect, it } from 'vitest';
import { setLocalePreference } from '../i18n';
import { QUESTION_BANK } from '../shared/catalog';
import { nextBankQuestion } from './questions';

describe('offline interview questions', () => {
  afterEach(() => setLocalePreference('ar'));

  it.each(['ar', 'en'] as const)('uses 20 different %s questions before repeating', locale => {
    setLocalePreference(locale);
    const pairs: { q: string }[] = [];
    for (let i = 0; i < 40; i++) pairs.push({ q: nextBankQuestion(pairs) });
    for (const start of [0, 20]) {
      const cycle = pairs.slice(start, start + 20).map(pair => pair.q);
      expect(new Set(cycle).size).toBe(20);
      expect(cycle.sort()).toEqual([...QUESTION_BANK[locale]].sort());
      for (const question of cycle) expect(question).toMatch(locale === 'ar' ? /[ء-ي]/ : /^[A-Z].+\?$/);
    }
    expect(pairs[20].q).not.toBe(pairs[19].q);
  });

  it('switches languages without rewriting previous answers or losing progress', () => {
    const saved = QUESTION_BANK.ar.slice(0, 19).map(q => ({ q, a: 'جواب' }));
    const original = JSON.stringify(saved);
    setLocalePreference('en');
    const english = nextBankQuestion(saved);
    expect(QUESTION_BANK.en).toContain(english);
    setLocalePreference('ar');
    expect(nextBankQuestion([...saved, { q: english }])).toBe(QUESTION_BANK.ar[19]);
    expect(JSON.stringify(saved)).toBe(original);
  });
});
