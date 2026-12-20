import type { Plugin } from 'vite';

export function i18nVitePlugin(): Plugin;

export function createI18nPlugin(options?: { collect?: Array<{ key: string; file: string; line: number }> | null }): unknown;
export function transformI18n(
  code: string,
  filename: string,
  options?: { collect?: Array<{ key: string; file: string; line: number }> | null },
): { code: string | null | undefined; map?: unknown } | null;
export function jsxTextKey(value: string): string;
export function templatePattern(quasis: unknown[]): string;
