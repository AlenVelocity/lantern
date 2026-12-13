import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  build: {
    outDir: 'gallery',
    target: 'es2022',
    rollupOptions: { input: ['starter.html', 'foliage.html'] },
  },
})
