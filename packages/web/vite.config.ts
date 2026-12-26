import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ command }) => ({
  plugins: [react()],
  // Relative asset paths for Electron file:// production builds; '/' in dev
  base: command === 'build' ? './' : '/',
  server: {
    host: '::',
    port: 5173,
    strictPort: false,
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
}));
