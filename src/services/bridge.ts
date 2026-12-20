import type { MadeInAiApi } from '../shared/types';
import { createMockBridge } from './mockBridge';

export const isNativeBridge = typeof window !== 'undefined' && !!window.madeinai;

const unavailable = new Proxy({}, {
  get: () => async () => { throw new Error('جسر التطبيق غير متاح. شغّل التطبيق عبر Electron.'); },
}) as unknown as MadeInAiApi;

export const api: MadeInAiApi = window.madeinai ?? (import.meta.env.DEV ? createMockBridge() : unavailable);
