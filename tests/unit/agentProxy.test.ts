import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET as apiAgentGet, POST as apiAgentPost } from '../../api/agent';
import { GET as apiAgentHealthGet } from '../../api/agent/health';
import {
  AgentProxyError,
  MAX_AGENT_PROXY_BODY_BYTES,
  getServerProxyHealth,
  handleAgentProxyRequest,
  validateOllamaEndpoint,
} from '../../server/agentProxy';
import { createAgentProxyMiddleware } from '../../server/agentProxyMiddleware';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

function createMockNodeReqRes(params: {
  method: string;
  url: string;
  bodyChunks?: Array<string | Buffer>;
  headers?: Record<string, string>;
}): {
  req: IncomingMessage;
  res: ServerResponse;
  done: Promise<{ statusCode: number; headers: Record<string, string>; body: string }>;
} {
  const stream = Readable.from(params.bodyChunks ?? []);
  const req = Object.assign(stream, {
    method: params.method,
    url: params.url,
    headers: params.headers ?? {},
  }) as unknown as IncomingMessage;

  const responseHeaders: Record<string, string> = {};
  let resolveDone!: (value: { statusCode: number; headers: Record<string, string>; body: string }) => void;
  const done = new Promise<{ statusCode: number; headers: Record<string, string>; body: string }>((resolve) => {
    resolveDone = resolve;
  });

  const resObj = {
    statusCode: 200,
    setHeader(name: string, value: string | number | readonly string[]) {
      responseHeaders[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
      return resObj;
    },
    end(chunk?: string | Buffer) {
      const body = chunk ? (Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk) : '';
      resolveDone({ statusCode: resObj.statusCode, headers: responseHeaders, body });
      return resObj;
    },
  };
  const res = resObj as unknown as ServerResponse;

  return { req, res, done };
}

describe('RM-001: server/agentProxy SSRF, validation, timeouts & health redaction', () => {
  it('blocks SSRF ollamaEndpoint targets with HTTP 400 and zero fetch() calls', async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const disallowedEndpoints = [
      'http://169.254.169.254',
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.1:11434',
      'http://127.0.0.1:22',
      'https://evil.example',
      'http://user:pass@127.0.0.1:11434',
      'http://127.0.0.1:11434/admin',
      'http://127.0.0.1:11434?x=1',
      'http://127.0.0.1:11434#frag',
      'http://2130706433:11434',
      'http://0177.0.0.1:11434',
      'http://127.1:11434',
      'not-a-url',
    ];

    for (const ollamaEndpoint of disallowedEndpoints) {
      await expect(
        handleAgentProxyRequest(
          {
            prompt: 'Filter hospitals in CA',
            systemPrompt: 'system',
            targetBackend: 'ollama',
            ollamaEndpoint,
          },
          { OLLAMA_HOST: 'http://127.0.0.1:11434' }
        )
      ).rejects.toSatisfy((err: unknown) => {
        return err instanceof AgentProxyError && err.statusCode === 400 && err.code === 'DISALLOWED_ENDPOINT';
      });
    }

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('allows canonical loopback Ollama origins and configured OLLAMA_ALLOWED_ORIGINS', () => {
    expect(validateOllamaEndpoint('http://127.0.0.1:11434', {})).toBe('http://127.0.0.1:11434');
    expect(validateOllamaEndpoint('http://localhost:11434/', {})).toBe('http://localhost:11434');
    expect(validateOllamaEndpoint('http://[::1]:11434', {})).toBe('http://[::1]:11434');
    expect(
      validateOllamaEndpoint('http://127.0.0.1:11435', {
        OLLAMA_ALLOWED_ORIGINS: 'http://127.0.0.1:11435, http://localhost:11436',
      })
    ).toBe('http://127.0.0.1:11435');
  });

  it('rejects out-of-range temperature, maxTokens, oversized prompts, and unknown fields with HTTP 400', async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    const env = { OLLAMA_HOST: 'http://127.0.0.1:11434' };

    const invalidPayloads: unknown[] = [
      { prompt: '', systemPrompt: 'system' },
      { prompt: 'ok', systemPrompt: '' },
      { prompt: 'a'.repeat(4001), systemPrompt: 'system' },
      { prompt: 'ok', systemPrompt: 'system', temperature: -0.1 },
      { prompt: 'ok', systemPrompt: 'system', temperature: 1.5 },
      { prompt: 'ok', systemPrompt: 'system', maxTokens: 32 },
      { prompt: 'ok', systemPrompt: 'system', maxTokens: 4096 },
      { prompt: 'ok', systemPrompt: 'system', maxTokens: 256.5 },
      { prompt: 'ok', systemPrompt: 'system', unknownKey: true },
    ];

    for (const payload of invalidPayloads) {
      await expect(handleAgentProxyRequest(payload, env)).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof AgentProxyError && err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
      );
    }

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('gates targetBackend=ollama behind server opt-in env vars (HTTP 503 when disabled)', async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    await expect(
      handleAgentProxyRequest(
        {
          prompt: 'show hospitals in CA',
          systemPrompt: 'system',
          targetBackend: 'ollama',
          ollamaEndpoint: 'http://127.0.0.1:11434',
        },
        {}
      )
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AgentProxyError && err.statusCode === 503 && err.code === 'BACKEND_UNCONFIGURED'
    );

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('maps upstream fetch timeout to HTTP 504 and upstream non-2xx to HTTP 502', async () => {
    globalThis.fetch = vi.fn((_url, init) => {
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal) {
          signal.addEventListener('abort', () => {
            reject(signal.reason ?? new DOMException('Timed out', 'TimeoutError'));
          });
        }
      });
    }) as typeof fetch;

    await expect(
      handleAgentProxyRequest(
        { prompt: 'show hospitals in CA', systemPrompt: 'system' },
        { OLLAMA_HOST: 'http://127.0.0.1:11434' },
        { timeoutMs: 25 }
      )
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AgentProxyError && err.statusCode === 504 && err.code === 'UPSTREAM_TIMEOUT'
    );

    globalThis.fetch = vi.fn(async () => new Response('upstream failure', { status: 503 })) as typeof fetch;

    await expect(
      handleAgentProxyRequest(
        { prompt: 'show hospitals in CA', systemPrompt: 'system' },
        { OPENAI_API_KEY: 'sk-test-dummy' }
      )
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AgentProxyError && err.statusCode === 502 && err.code === 'UPSTREAM_ERROR'
    );
  });

  it('redacts endpoint to null in getServerProxyHealth even when configured', () => {
    const ollamaHealth = getServerProxyHealth({
      OLLAMA_HOST: 'http://127.0.0.1:11434',
      OLLAMA_MODEL: 'qwen2.5:7b',
    });
    expect(ollamaHealth).toEqual({
      available: true,
      configuredBackend: 'ollama',
      model: 'qwen2.5:7b',
      endpoint: null,
    });

    const openaiHealth = getServerProxyHealth({
      OPENAI_API_KEY: 'sk-test-dummy',
      OPENAI_BASE_URL: 'https://internal-llm.corp.local/v1',
    });
    expect(openaiHealth).toEqual({
      available: true,
      configuredBackend: 'openai',
      model: 'gpt-4o-mini',
      endpoint: null,
    });
  });

  it('ignores untrusted client body.layerSchemas during server-side validation (RM-002)', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          message: {
            content: 'Running filters',
            tool_calls: [
              {
                function: {
                  name: 'filterFeatureLayer',
                  arguments: { layerId: 'hospitals', whereClause: "PASSWORD_HASH = 'secret'" },
                },
              },
              {
                function: {
                  name: 'filterFeatureLayer',
                  arguments: { layerId: 'hospitals', whereClause: "FCODE = 'high'" },
                },
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    ) as typeof fetch;

    const result = await handleAgentProxyRequest(
      {
        prompt: 'test untrusted schema',
        systemPrompt: 'system',
        layerSchemas: {
          hospitals: {
            PASSWORD_HASH: 'string',
            FCODE: 'string',
          },
        },
      },
      { OLLAMA_HOST: 'http://127.0.0.1:11434' }
    );

    expect(result.serverValidationResults).toHaveLength(2);
    expect(result.serverValidationResults[0]?.ok).toBe(false);
    if (!result.serverValidationResults[0]?.ok) {
      expect(result.serverValidationResults[0].errors[0]?.code).toBe('DISALLOWED_FIELD');
    }
    expect(result.serverValidationResults[1]?.ok).toBe(false);
    if (!result.serverValidationResults[1]?.ok) {
      expect(result.serverValidationResults[1].errors[0]?.code).toBe('SCHEMA_ERROR');
    }
  });
});

describe('RM-004: Vercel api/agent, api/agent/health, and Vite Connect middleware', () => {
  it('returns identical redacted health JSON from api/agent GET and api/agent/health GET', async () => {
    const resRoot = await apiAgentGet();
    const resHealth = await apiAgentHealthGet();

    expect(resRoot.status).toBe(200);
    expect(resHealth.status).toBe(200);

    const rootJson = (await resRoot.json()) as Record<string, unknown>;
    const healthJson = (await resHealth.json()) as Record<string, unknown>;
    expect(rootJson).toEqual(healthJson);
    expect(rootJson.endpoint).toBeNull();
  });

  it('enforces 64 KB body limit (413), malformed JSON (400), and SSRF (400) in api/agent POST', async () => {
    const oversizedPayload = JSON.stringify({
      prompt: 'a'.repeat(MAX_AGENT_PROXY_BODY_BYTES + 128),
      systemPrompt: 'system',
    });
    const tooLargeRes = await apiAgentPost(
      new Request('http://localhost/api/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: oversizedPayload,
      })
    );
    expect(tooLargeRes.status).toBe(413);

    const badJsonRes = await apiAgentPost(
      new Request('http://localhost/api/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid-json',
      })
    );
    expect(badJsonRes.status).toBe(400);

    const ssrfRes = await apiAgentPost(
      new Request('http://localhost/api/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: 'show hospitals',
          systemPrompt: 'system',
          targetBackend: 'ollama',
          ollamaEndpoint: 'http://169.254.169.254',
        }),
      })
    );
    expect(ssrfRes.status).toBe(400);
  });

  it('handles GET /, GET /health, POST /, 413 streaming cap, 400 errors, 405 methods, and next() in Connect middleware', async () => {
    const middleware = createAgentProxyMiddleware(() => ({
      OLLAMA_HOST: 'http://127.0.0.1:11434',
      OLLAMA_MODEL: 'qwen2.5:7b',
    }));

    // GET /
    {
      const { req, res, done } = createMockNodeReqRes({ method: 'GET', url: '/' });
      const next = vi.fn();
      middleware(req, res, next);
      const out = await done;
      expect(out.statusCode).toBe(200);
      expect(JSON.parse(out.body)).toEqual({
        available: true,
        configuredBackend: 'ollama',
        model: 'qwen2.5:7b',
        endpoint: null,
      });
      expect(next).not.toHaveBeenCalled();
    }

    // GET /health?probe=1
    {
      const { req, res, done } = createMockNodeReqRes({ method: 'GET', url: '/health?probe=1' });
      const next = vi.fn();
      middleware(req, res, next);
      const out = await done;
      expect(out.statusCode).toBe(200);
      expect(JSON.parse(out.body)).toEqual({
        available: true,
        configuredBackend: 'ollama',
        model: 'qwen2.5:7b',
        endpoint: null,
      });
    }

    // POST / with streamed body > 64 KB -> 413
    {
      const chunk = Buffer.alloc(32 * 1024, 'x');
      const { req, res, done } = createMockNodeReqRes({
        method: 'POST',
        url: '/',
        bodyChunks: [chunk, chunk, Buffer.from('overflow')],
      });
      middleware(req, res, vi.fn());
      const out = await done;
      expect(out.statusCode).toBe(413);
      expect(JSON.parse(out.body).code).toBe('PAYLOAD_TOO_LARGE');
    }

    // POST / with malformed JSON -> 400
    {
      const { req, res, done } = createMockNodeReqRes({
        method: 'POST',
        url: '/',
        bodyChunks: ['{bad json'],
      });
      middleware(req, res, vi.fn());
      const out = await done;
      expect(out.statusCode).toBe(400);
      expect(JSON.parse(out.body).code).toBe('INVALID_JSON');
    }

    // POST / with SSRF endpoint -> 400
    {
      const { req, res, done } = createMockNodeReqRes({
        method: 'POST',
        url: '/',
        bodyChunks: [
          JSON.stringify({
            prompt: 'filter hospitals',
            systemPrompt: 'system',
            targetBackend: 'ollama',
            ollamaEndpoint: 'http://169.254.169.254',
          }),
        ],
      });
      middleware(req, res, vi.fn());
      const out = await done;
      expect(out.statusCode).toBe(400);
      expect(JSON.parse(out.body).code).toBe('DISALLOWED_ENDPOINT');
    }

    // DELETE / and POST /health -> 405
    {
      const { req, res, done } = createMockNodeReqRes({ method: 'DELETE', url: '/' });
      middleware(req, res, vi.fn());
      const out = await done;
      expect(out.statusCode).toBe(405);
      expect(out.headers.allow).toBe('GET, POST');
    }
    {
      const { req, res, done } = createMockNodeReqRes({ method: 'POST', url: '/health' });
      middleware(req, res, vi.fn());
      const out = await done;
      expect(out.statusCode).toBe(405);
      expect(out.headers.allow).toBe('GET');
    }

    // Unmatched subpath calls next()
    {
      const { req, res } = createMockNodeReqRes({ method: 'GET', url: '/unknown' });
      const next = vi.fn();
      middleware(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);
    }
  });
});
