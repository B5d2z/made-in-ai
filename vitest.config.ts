import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react() as unknown as never],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
