import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const configurationDirectory = fileURLToPath(new URL('.', import.meta.url));
const receiptTemporary = process.env.AIDRAW_RECEIPT_TEMPORARY;

export default defineConfig({
  cacheDir: receiptTemporary,
  resolve: {
    alias: {
      '@aidraw/core': resolve(configurationDirectory, 'packages/core/src/index.ts'),
      '@common': resolve(configurationDirectory, 'src/common'),
      '@main': resolve(configurationDirectory, 'src/main'),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Large-atlas and service integration tests take 2-3 s alone and more under full parallel load.
    testTimeout: 30_000,
    ...(receiptTemporary ? {
      cache: false as const,
      experimental: { fsModuleCache: false },
      maxWorkers: 1,
    } : {}),
    coverage: {
      reporter: ['text', 'html'],
    },
  },
});
