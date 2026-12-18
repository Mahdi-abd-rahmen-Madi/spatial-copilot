import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  AgentProxyError,
  MAX_AGENT_PROXY_BODY_BYTES,
  getServerProxyHealth,
  handleAgentProxyRequest,
  parseAgentProxyJsonBody,
} from './agentProxy';

export interface AgentProxyMiddlewareOptions {
  maxBodyBytes?: number;
  timeoutMs?: number;
}

type NextFunction = (err?: unknown) => void;

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(payload));
}

async function readBoundedNodeRequestBody(req: IncomingMessage, maxBytes: number): Promise<string> {
  const rawLength = req.headers['content-length'];
  const contentLengthHeader = Array.isArray(rawLength) ? rawLength[0] : rawLength;
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new AgentProxyError(
        413,
        'PAYLOAD_TOO_LARGE',
        `Request body exceeds maximum size of ${maxBytes} bytes.`
      );
    }
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.byteLength;
    if (totalBytes > maxBytes) {
      throw new AgentProxyError(
        413,
        'PAYLOAD_TOO_LARGE',
        `Request body exceeds maximum size of ${maxBytes} bytes.`
      );
    }
    chunks.push(buf);
  }

  return Buffer.concat(chunks).toString('utf8');
}

export function createAgentProxyMiddleware(
  getEnv: () => Record<string, string | undefined>,
  options?: AgentProxyMiddlewareOptions
): (req: IncomingMessage, res: ServerResponse, next: NextFunction) => void {
  const maxBodyBytes = options?.maxBodyBytes ?? MAX_AGENT_PROXY_BODY_BYTES;
  const timeoutMs = options?.timeoutMs;

  return (req, res, next) => {
    const pathname = (req.url || '/').split('?')[0];
    const isRoot = pathname === '/' || pathname === '';
    const isHealth = pathname === '/health';

    if (!isRoot && !isHealth) {
      next();
      return;
    }

    if (req.method === 'GET') {
      sendJson(res, 200, getServerProxyHealth(getEnv()));
      return;
    }

    if (req.method === 'POST' && isRoot) {
      void (async () => {
        try {
          const rawBody = await readBoundedNodeRequestBody(req, maxBodyBytes);
          const parsed = parseAgentProxyJsonBody(rawBody, maxBodyBytes);
          const result = await handleAgentProxyRequest(parsed, getEnv(), { timeoutMs });
          sendJson(res, 200, result);
        } catch (err) {
          if (err instanceof AgentProxyError) {
            sendJson(res, err.statusCode, { error: err.message, code: err.code });
            return;
          }
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : 'Agent proxy request failed',
            code: 'INTERNAL_ERROR',
          });
        }
      })();
      return;
    }

    res.setHeader('Allow', isHealth ? 'GET' : 'GET, POST');
    sendJson(res, 405, {
      error: `Method ${req.method ?? 'UNKNOWN'} not allowed`,
      code: 'METHOD_NOT_ALLOWED',
    });
  };
}
