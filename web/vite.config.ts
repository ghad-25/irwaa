import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Static multi-file build for a sandboxed iframe: relative base, everything bundled locally.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    target: 'es2020',
    chunkSizeWarningLimit: 800,
  },
  test: {
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
    environment: 'node',
    testTimeout: 120000,
  },
} as any);
