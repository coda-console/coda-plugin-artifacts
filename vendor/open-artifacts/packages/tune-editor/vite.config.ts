// 已修改（Coda Artifacts）：新增文件。参数页的构建，做法同 markdown-editor，不用 Tailwind。见 vendor/open-artifacts/CHANGES.md。
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  build: {
    outDir: fileURLToPath(new URL('../../dist/server/editors/tune', import.meta.url)),
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
  },
});
