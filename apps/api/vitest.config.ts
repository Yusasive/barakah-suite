import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// SWC keeps decorator metadata, which NestJS dependency injection needs.
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    // Test files run one at a time: the outbox and e-mail queues are shared by the whole database, so a parallel file's events
    // would be processed in the middle of another file's assertions.
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 30000,
    globalSetup: ['./test/global-setup.ts'],
  },
});
