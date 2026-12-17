import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import {
  getServerProxyHealth,
  handleAgentProxyRequest,
  type AgentProxyRequestBody,
} from './server/agentProxy';

function agentProxyPlugin(): Plugin {
  let serverEnv: Record<string, string | undefined> = {};

  return {
    name: 'arcgis-agent-proxy',
    configResolved(config) {
      serverEnv = { ...process.env, ...loadEnv(config.mode, config.root, '') };
    },
    configureServer(server) {
      server.middlewares.use('/api/agent', async (req, res, next) => {
        const url = req.url || '/';

        if (req.method === 'GET' && (url === '/' || url === '/health' || url.startsWith('/health?'))) {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(getServerProxyHealth(serverEnv)));
          return;
        }

        if (req.method === 'POST' && (url === '/' || url === '')) {
          try {
            const chunks: Buffer[] = [];
            for await (const chunk of req) {
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            }
            const rawBody = Buffer.concat(chunks).toString('utf8');
            const parsed = JSON.parse(rawBody) as AgentProxyRequestBody;
            const result = await handleAgentProxyRequest(parsed, serverEnv);
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(result));
          } catch (err) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(
              JSON.stringify({
                error: err instanceof Error ? err.message : 'Agent proxy request failed',
              })
            );
          }
          return;
        }

        next();
      });
    },
  };
}

export default defineConfig({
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
