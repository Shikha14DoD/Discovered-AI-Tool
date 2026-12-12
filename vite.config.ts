import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { defineConfig } from 'vitest/config';

// The build produces one self-contained dist/index.html. Every script and
// style is inlined, so the office manager can open the file by
// double-clicking it, without a web server and without installing anything.
export default defineConfig({
  plugins: [react(), viteSingleFile()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // The tool makes no network requests. Vite's preload helper is not
    // needed for a single inlined file, so it is left out of the build.
    modulePreload: { polyfill: false },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30000,
  },
});
