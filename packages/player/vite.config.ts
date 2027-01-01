import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  build: {
    target: 'es2022',
    outDir: 'dist-bundle',
    emptyOutDir: true,
    lib: {
      entry: {
        index: resolve(__dirname, 'src/index.ts'),
        'video-export': resolve(__dirname, 'src/video-export.ts'),
        'element-auto': resolve(__dirname, 'src/element-auto.ts'),
      },
      formats: ['es'],
    },
  },
});
