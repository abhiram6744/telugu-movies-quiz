import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'PORT');
  const target = 'http://127.0.0.1:' + (process.env.PORT || env.PORT || 3001);
  return {
    plugins: [react(), tailwindcss()],
    server: {
      host: '0.0.0.0',
      strictPort: true,
      proxy: {
        '/socket.io': { target, ws: true },
        '/api': { target },
      },
    },
  };
});
