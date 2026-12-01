import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    testTimeout: 25000,
    hookTimeout: 25000,
  },
});
