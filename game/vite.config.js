import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: false,
    allowedHosts: true,
  },
  build: {
    target: 'es2022',
    // Inline .glb models as data-urls so the build also works from file:// (Electron)
    assetsInlineLimit: 64 * 1024 * 1024,
    chunkSizeWarningLimit: 8192,
    outDir: 'dist',
    emptyOutDir: true,
  },
});
