import { getLocale } from '../i18n';
import { QUESTION_BANK } from '../shared/catalog';

export function nextBankQuestion(pairs: readonly { q: string }[]): string {
  const bank = QUESTION_BANK[getLocale()];
  const available = new Set(bank);
  let last = '';
  for (const { q } of pairs) {
    if (!available.delete(q)) continue;
    last = q;
    if (!available.size) bank.forEach(question => available.add(question));
  }
  if (available.size === bank.length) available.delete(last);
  const choices = Array.from(available);
  return choices[Math.floor(Math.random() * choices.length)];
}
