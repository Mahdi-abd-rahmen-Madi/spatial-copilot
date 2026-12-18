import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createAgentProxyMiddleware } from './server/agentProxyMiddleware';

function agentProxyPlugin(): Plugin {
  let serverEnv: Record<string, string | undefined> = {};

  return {
    name: 'arcgis-agent-proxy',
    configResolved(config) {
      serverEnv = { ...process.env, ...loadEnv(config.mode, config.root, '') };
    },
    configureServer(server) {
      server.middlewares.use('/api/agent', createAgentProxyMiddleware(() => serverEnv));
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/agent', createAgentProxyMiddleware(() => serverEnv));
    },
  };
}

export default defineConfig({
  base: process.env.GITHUB_PAGES === 'true' ? '/spatial-copilot/' : '/',
  plugins: [react(), agentProxyPlugin()],
  server: {
    port: 5173,
  },
  preview: {
    port: 4173,
  },
  worker: {
    format: 'es',
  },
  build: {
    chunkSizeWarningLimit: 2500,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) {
            return 'react-vendor';
          }
          if (id.includes('node_modules/zod')) {
            return 'zod-vendor';
          }
          if (id.includes('node_modules/@arcgis/core')) {
            return 'arcgis-core';
          }
          return undefined;
        },
      },
    },
  },
});
