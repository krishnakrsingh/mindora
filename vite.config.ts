import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],
  server: {
    port: 5173,
    host: process.env.VITE_HOST || 'localhost',
    proxy: {
      '/api': 'http://127.0.0.1:3001',
    },
    watch: {
      ignored: ['**/research/**', '**/node_modules/**', '**/.git/**'],
    },
  },
  optimizeDeps: {
    entries: ['index.html', 'src/**/*.{ts,tsx}'],
    exclude: ['research'],
  },
});

