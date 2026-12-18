import { z } from 'zod';
import {
  LayerIdSchema,
  TOOL_DEFINITIONS,
  parseStructuredLLMResponse,
  validateRawToolCallInput,
  type ValidationResult,
} from '../src/ai/validator';
import type { LayerFieldSchema, LayerId, ServerProxyHealth } from '../src/types/gis';

export const MAX_AGENT_PROXY_BODY_BYTES = 64 * 1024;
export const UPSTREAM_FETCH_TIMEOUT_MS = 30_000;

export type AgentProxyErrorCode =
  | 'INVALID_JSON'
  | 'VALIDATION_ERROR'
  | 'DISALLOWED_ENDPOINT'
  | 'PAYLOAD_TOO_LARGE'
  | 'BACKEND_UNCONFIGURED'
  | 'UPSTREAM_TIMEOUT'
  | 'UPSTREAM_ERROR'
  | 'INTERNAL_ERROR';

export class AgentProxyError extends Error {
  readonly statusCode: number;
  readonly code: AgentProxyErrorCode;

  constructor(statusCode: number, code: AgentProxyErrorCode, message: string) {
    super(message);
    this.name = 'AgentProxyError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const FieldValueTypeSchema = z.enum(['string', 'number', 'date', 'oid', 'other']);

export const AgentProxyRequestBodySchema = z
  .object({
    prompt: z
      .string()
      .trim()
      .min(1, 'prompt is required')
      .max(4000, 'prompt exceeds 4000 characters'),
    systemPrompt: z
      .string()
      .trim()
      .min(1, 'systemPrompt is required')
      .max(16000, 'systemPrompt exceeds 16000 characters'),
    model: z.string().trim().max(128, 'model exceeds 128 characters').optional(),
    temperature: z
      .number()
      .finite('temperature must be a finite number')
      .min(0, 'temperature must be between 0 and 1')
      .max(1, 'temperature must be between 0 and 1')
      .optional(),
    maxTokens: z
      .number()
      .int('maxTokens must be an integer')
      .min(64, 'maxTokens must be between 64 and 2048')
      .max(2048, 'maxTokens must be between 64 and 2048')
      .optional(),
    targetBackend: z.enum(['auto', 'ollama']).optional(),
    ollamaEndpoint: z.string().trim().max(512, 'ollamaEndpoint exceeds 512 characters').optional(),
    layerSchemas: z.partialRecord(LayerIdSchema, z.record(z.string(), FieldValueTypeSchema)).optional(),
  })
  .strict();

export interface AgentProxyRequestBody {
  prompt: string;
  systemPrompt: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  targetBackend?: 'auto' | 'ollama';
  ollamaEndpoint?: string;
  layerSchemas?: Partial<Record<LayerId, LayerFieldSchema>>;
}

export interface AgentProxyResponseBody {
  rawToolCalls: unknown[];
  serverValidationResults: ValidationResult[];
  serverValidated: true;
  note?: string;
  rawModelOutput: string;
  modelUsed: string;
  backend: string;
}

export interface AgentProxyRequestOptions {
  timeoutMs?: number;
}

interface ResolvedBackend {
  backend: 'ollama' | 'gemini' | 'groq' | 'openai';
  endpoint: string;
  apiKey: string;
  defaultModel: string;
}

const DEFAULT_ALLOWED_OLLAMA_ORIGINS = [
  'http://127.0.0.1:11434',
  'http://localhost:11434',
  'http://[::1]:11434',
] as const;

const textEncoder = new TextEncoder();

function extractRawHost(rawUrl: string): string | null {
  const match = /^https?:\/\/([^/?#]+)/i.exec(rawUrl.trim());
  if (!match) return null;
  const authority = match[1];
  if (authority.includes('@')) return null;
  if (authority.startsWith('[')) {
    const closeIdx = authority.indexOf(']');
    if (closeIdx < 0) return null;
    return authority.slice(0, closeIdx + 1);
  }
  const colonIdx = authority.indexOf(':');
  return colonIdx >= 0 ? authority.slice(0, colonIdx) : authority;
}

function parseStrictOrigin(rawUrl: string): { origin: string; url: URL } | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return null;
  }
  if (parsed.search !== '' || parsed.hash !== '') {
    return null;
  }
  if (parsed.pathname !== '/' && parsed.pathname !== '') {
    return null;
  }

  const rawHost = extractRawHost(trimmed);
  if (!rawHost || rawHost.toLowerCase() !== parsed.hostname.toLowerCase()) {
    return null;
  }

  return { origin: parsed.origin, url: parsed };
}

function getAllowedOllamaOrigins(env: Record<string, string | undefined>): Set<string> {
  const allowed = new Set<string>(DEFAULT_ALLOWED_OLLAMA_ORIGINS);

  const configuredHost = env.OLLAMA_HOST?.trim();
  if (configuredHost) {
    const strict = parseStrictOrigin(configuredHost);
    if (strict) {
      allowed.add(strict.origin);
    }
  }

  const extraOrigins = env.OLLAMA_ALLOWED_ORIGINS?.trim();
  if (extraOrigins) {
    for (const candidate of extraOrigins.split(',')) {
      const strict = parseStrictOrigin(candidate);
      if (strict) {
        allowed.add(strict.origin);
      }
    }
  }

  return allowed;
}

export function isOllamaProxyEnabled(env: Record<string, string | undefined>): boolean {
  return Boolean(
    env.OLLAMA_HOST?.trim() ||
      env.AGENT_PROVIDER?.trim() === 'ollama' ||
      env.ALLOW_LOCAL_OLLAMA_PROXY?.trim().toLowerCase() === 'true' ||
      env.OLLAMA_ALLOWED_ORIGINS?.trim()
  );
}

export function validateOllamaEndpoint(
  rawEndpoint: string,
  env: Record<string, string | undefined> = process.env
): string {
  const strict = parseStrictOrigin(rawEndpoint);
  if (!strict) {
    throw new AgentProxyError(
      400,
      'DISALLOWED_ENDPOINT',
      'Invalid ollamaEndpoint URL: must be a plain http(s) origin with no credentials, path, query, or fragment.'
    );
  }

  const allowedOrigins = getAllowedOllamaOrigins(env);
  if (!allowedOrigins.has(strict.origin)) {
    throw new AgentProxyError(
      400,
      'DISALLOWED_ENDPOINT',
      `Disallowed ollamaEndpoint "${strict.origin}". Only allowlisted loopback Ollama origins are permitted.`
    );
  }

  return strict.origin;
}

export function parseAgentProxyJsonBody(
  rawBody: string,
  maxBytes = MAX_AGENT_PROXY_BODY_BYTES
): unknown {
  const byteLength = textEncoder.encode(rawBody).byteLength;
  if (byteLength > maxBytes) {
    throw new AgentProxyError(
      413,
      'PAYLOAD_TOO_LARGE',
      `Request body exceeds maximum size of ${maxBytes} bytes.`
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    throw new AgentProxyError(400, 'INVALID_JSON', 'Request body must be valid JSON.');
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new AgentProxyError(400, 'INVALID_JSON', 'Request body must be a JSON object.');
  }

  return parsed;
}

export async function readBoundedRequestText(
  request: Request,
  maxBytes = MAX_AGENT_PROXY_BODY_BYTES
): Promise<string> {
  const contentLengthHeader = request.headers.get('content-length');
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

  if (!request.body) {
    const text = await request.text();
    if (textEncoder.encode(text).byteLength > maxBytes) {
      throw new AgentProxyError(
        413,
        'PAYLOAD_TOO_LARGE',
        `Request body exceeds maximum size of ${maxBytes} bytes.`
      );
    }
    return text;
  }

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let totalBytes = 0;
  let result = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new AgentProxyError(
          413,
          'PAYLOAD_TOO_LARGE',
          `Request body exceeds maximum size of ${maxBytes} bytes.`
        );
      }
      result += decoder.decode(value, { stream: true });
    }
    result += decoder.decode();
    return result;
  } finally {
    reader.releaseLock();
  }
}

function resolveConfiguredBackend(env: Record<string, string | undefined>): ResolvedBackend | null {
  if (env.OLLAMA_HOST || env.AGENT_PROVIDER === 'ollama') {
    return {
      backend: 'ollama',
      endpoint: (env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/+$/, ''),
      apiKey: '',
      defaultModel: env.OLLAMA_MODEL || 'qwen2.5:7b',
    };
  }
  if (env.GEMINI_API_KEY) {
    return {
      backend: 'gemini',
      endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai',
      apiKey: env.GEMINI_API_KEY,
      defaultModel: env.GEMINI_MODEL || 'gemini-2.5-flash',
    };
  }
  if (env.GROQ_API_KEY) {
    return {
      backend: 'groq',
      endpoint: 'https://api.groq.com/openai/v1',
      apiKey: env.GROQ_API_KEY,
      defaultModel: env.GROQ_MODEL || 'llama-3.3-70b-versatile',
    };
  }
  if (env.OPENAI_API_KEY) {
    return {
      backend: 'openai',
      endpoint: (env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
      apiKey: env.OPENAI_API_KEY,
      defaultModel: env.OPENAI_MODEL || 'gpt-4o-mini',
    };
  }
  return null;
}

export function getServerProxyHealth(
  env: Record<string, string | undefined> = process.env
): ServerProxyHealth {
  const resolved = resolveConfiguredBackend(env);
  if (!resolved) {
    return {
      available: false,
      configuredBackend: null,
      model: null,
      endpoint: null,
    };
  }
  return {
    available: true,
    configuredBackend: resolved.backend,
    model: resolved.defaultModel,
    endpoint: null,
  };
}

function isTimeoutOrAbortError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return err.name === 'TimeoutError' || err.name === 'AbortError';
}

async function fetchUpstream(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  backendLabel: string
): Promise<Response> {
  try {
    return await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (isTimeoutOrAbortError(err)) {
      throw new AgentProxyError(
        504,
        'UPSTREAM_TIMEOUT',
        `${backendLabel} proxy request timed out after ${timeoutMs}ms.`
      );
    }
    throw new AgentProxyError(
      502,
      'UPSTREAM_ERROR',
      `${backendLabel} proxy request failed: ${err instanceof Error ? err.message : 'network error'}`
    );
  }
}

export async function handleAgentProxyRequest(
  body: AgentProxyRequestBody | unknown,
  env: Record<string, string | undefined> = process.env,
  options?: AgentProxyRequestOptions
): Promise<AgentProxyResponseBody> {
  const parsedBody = AgentProxyRequestBodySchema.safeParse(body);
  if (!parsedBody.success) {
    const details = parsedBody.error.issues
      .map((issue) => (issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message))
      .join('; ');
    throw new AgentProxyError(400, 'VALIDATION_ERROR', `Invalid agent proxy request: ${details}`);
  }

  const validated = parsedBody.data;

  // Validate ollamaEndpoint strictly BEFORE checking backend enablement or issuing any fetch().
  let validatedOllamaEndpoint: string | undefined;
  if (validated.ollamaEndpoint !== undefined && validated.ollamaEndpoint !== '') {
    validatedOllamaEndpoint = validateOllamaEndpoint(validated.ollamaEndpoint, env);
  }

  let resolved = resolveConfiguredBackend(env);
  if (validated.targetBackend === 'ollama') {
    if (!isOllamaProxyEnabled(env)) {
      throw new AgentProxyError(
        503,
        'BACKEND_UNCONFIGURED',
        'Ollama proxy is not enabled on this server. Set OLLAMA_HOST or ALLOW_LOCAL_OLLAMA_PROXY=true in .env.local.'
      );
    }
    const endpoint =
      validatedOllamaEndpoint ??
      (env.OLLAMA_HOST?.trim()
        ? validateOllamaEndpoint(env.OLLAMA_HOST.trim(), env)
        : 'http://127.0.0.1:11434');
    resolved = {
      backend: 'ollama',
      endpoint,
      apiKey: '',
      defaultModel: env.OLLAMA_MODEL || 'qwen2.5:7b',
    };
  }

  if (!resolved) {
    throw new AgentProxyError(
      503,
      'BACKEND_UNCONFIGURED',
      'No server LLM backend configured. Set OLLAMA_HOST, GEMINI_API_KEY, GROQ_API_KEY, or OPENAI_API_KEY in .env.local.'
    );
  }

  const model = validated.model || resolved.defaultModel;
  const temperature = validated.temperature ?? 0;
  const maxTokens = validated.maxTokens ?? 512;
  const timeoutMs = options?.timeoutMs ?? UPSTREAM_FETCH_TIMEOUT_MS;

  let rawToolCalls: unknown[] = [];
  let note: string | undefined;
  let rawModelOutput = '';

  if (resolved.backend === 'ollama') {
    const response = await fetchUpstream(
      `${resolved.endpoint}/api/chat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: false,
          options: { temperature, num_predict: maxTokens },
          messages: [
            { role: 'system', content: validated.systemPrompt },
            { role: 'user', content: validated.prompt },
          ],
          tools: TOOL_DEFINITIONS,
        }),
      },
      timeoutMs,
      'Ollama'
    );

    if (!response.ok) {
      throw new AgentProxyError(502, 'UPSTREAM_ERROR', `Ollama proxy returned HTTP ${response.status}`);
    }

    let data: {
      message?: {
        content?: string;
        tool_calls?: Array<{ function?: { name?: string; arguments?: unknown } }>;
      };
    };
    try {
      data = (await response.json()) as typeof data;
    } catch {
      throw new AgentProxyError(502, 'UPSTREAM_ERROR', 'Ollama proxy returned invalid JSON.');
    }

    rawModelOutput = JSON.stringify(data.message ?? {});
    if (Array.isArray(data.message?.tool_calls) && data.message.tool_calls.length > 0) {
      rawToolCalls = data.message.tool_calls.map((tc) => ({
        name: tc.function?.name,
        arguments: tc.function?.arguments,
      }));
      note = data.message?.content || undefined;
    } else if (data.message?.content) {
      const parsed = parseStructuredLLMResponse(data.message.content);
      rawToolCalls = parsed.rawToolCalls;
      note = parsed.note;
    }
  } else {
    const response = await fetchUpstream(
      `${resolved.endpoint}/chat/completions`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${resolved.apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature,
          max_tokens: maxTokens,
          messages: [
            { role: 'system', content: validated.systemPrompt },
            { role: 'user', content: validated.prompt },
          ],
          tools: TOOL_DEFINITIONS,
          tool_choice: 'auto',
        }),
      },
      timeoutMs,
      resolved.backend
    );

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new AgentProxyError(
        502,
        'UPSTREAM_ERROR',
        `${resolved.backend} proxy returned HTTP ${response.status}: ${errText.slice(0, 180)}`
      );
    }

    let data: {
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{ function?: { name?: string; arguments?: unknown } }>;
        };
      }>;
    };
    try {
      data = (await response.json()) as typeof data;
    } catch {
      throw new AgentProxyError(502, 'UPSTREAM_ERROR', `${resolved.backend} proxy returned invalid JSON.`);
    }

    const message = data.choices?.[0]?.message;
    rawModelOutput = JSON.stringify(message ?? {});
    if (Array.isArray(message?.tool_calls) && message.tool_calls.length > 0) {
      rawToolCalls = message.tool_calls.map((tc) => ({
        name: tc.function?.name,
        arguments: tc.function?.arguments,
      }));
      note = message.content ?? undefined;
    } else if (message?.content) {
      const parsed = parseStructuredLLMResponse(message.content);
      rawToolCalls = parsed.rawToolCalls;
      note = parsed.note;
    }
  }

  // Server-side defense-in-depth validation against authoritative DEFAULT_FIELD_TYPES.
  // Untrusted client-supplied body.layerSchemas is intentionally ignored to prevent
  // allowlist widening or column type-downgrade attacks.
  const serverValidationResults = rawToolCalls.map((tc) => validateRawToolCallInput(tc));

  return {
    rawToolCalls,
    serverValidationResults,
    serverValidated: true,
    note,
    rawModelOutput,
    modelUsed: model,
    backend: resolved.backend,
  };
}
