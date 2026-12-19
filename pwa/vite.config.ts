import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
  },
  server: {
    // The privacy test reads the repo-root policy and Play worksheet with ?raw.
    fs: {
      allow: ['.', '../PRIVACY.md', '../docs/play-data-safety.md'],
    },
    proxy: {
      '/api': {
        target: 'http://localhost:8787',
        changeOrigin: true,
      },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: './test/setup.ts',
    restoreMocks: true,
  },
});
