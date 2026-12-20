import type { MadeInAiApi } from './shared/types';

declare global {
  interface Window {
    madeinai?: MadeInAiApi;
  }
}

export {};
