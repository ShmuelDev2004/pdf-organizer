import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  // באנדרואיד 10 בלי עדכונים הדפדפן הפנימי הוא Chrome 74
  build: { target: 'chrome74', chunkSizeWarningLimit: 2000 },
  worker: { format: 'iife' },
  test: { include: ['tests/**/*.test.ts'] },
});
