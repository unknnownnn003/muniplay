import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  build: {
    target: 'chrome99',
    cssTarget: 'chrome99',
    outDir: 'dist-bundle',
    emptyOutDir: true,
    lib: { entry: { index: resolve(__dirname, 'src/index.ts') }, formats: ['es'] },
  },
});
