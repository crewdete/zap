/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// Port 3000 matches supabase/config.jsonc (site_url and recovery redirect URLs).
// Demo mode (docs/DEMO_ENVIRONMENT.md) is decided at BUILD time and replaced by a literal, so a
// normal build contains no demo page, demo accounts or role buttons at all.
export default defineConfig(({ mode }) => ({
  define: {
    __DEMO_BUILD__: JSON.stringify(loadEnv(mode, process.cwd(), 'VITE_').VITE_DEMO_MODE === 'true'),
  },
  plugins: [react()],
  server: { host: '127.0.0.1', port: 3000, strictPort: true },
  preview: { host: '127.0.0.1', port: 3000, strictPort: true },
  build: { sourcemap: false },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
}));
