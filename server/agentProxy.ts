import {
  TOOL_DEFINITIONS,
  parseStructuredLLMResponse,
  validateRawToolCallInput,
  type ValidationResult,
} from '../src/ai/validator';
import type { LayerFieldSchema, LayerId, ServerProxyHealth } from '../src/types/gis';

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

interface ResolvedBackend {
  backend: 'ollama' | 'gemini' | 'groq' | 'openai';
  endpoint: string;
  apiKey: string;
  defaultModel: string;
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
    endpoint: resolved.endpoint,
  };
}

export async function handleAgentProxyRequest(
  body: AgentProxyRequestBody,
  env: Record<string, string | undefined> = process.env
): Promise<AgentProxyResponseBody> {
  if (!body || typeof body.prompt !== 'string' || typeof body.systemPrompt !== 'string') {
    throw new Error('Request body must include "prompt" and "systemPrompt" strings.');
  }

  let resolved = resolveConfiguredBackend(env);
  if (body.targetBackend === 'ollama') {
    resolved = {
      backend: 'ollama',
      endpoint: (body.ollamaEndpoint || env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/+$/, ''),
      apiKey: '',
      defaultModel: body.model || env.OLLAMA_MODEL || 'qwen2.5:7b',
    };
  }

  if (!resolved) {
    throw new Error(
      'No server LLM backend configured. Set OLLAMA_HOST, GEMINI_API_KEY, GROQ_API_KEY, or OPENAI_API_KEY in .env.local.'
    );
  }

  const model = body.model?.trim() || resolved.defaultModel;
  const temperature = typeof body.temperature === 'number' ? body.temperature : 0;
  const maxTokens = typeof body.maxTokens === 'number' ? body.maxTokens : 512;

  let rawToolCalls: unknown[] = [];
  let note: string | undefined;
  let rawModelOutput = '';

  if (resolved.backend === 'ollama') {
    const response = await fetch(`${resolved.endpoint}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        options: { temperature, num_predict: maxTokens },
        messages: [
          { role: 'system', content: body.systemPrompt },
          { role: 'user', content: body.prompt },
        ],
        tools: TOOL_DEFINITIONS,
      }),
    });

    if (!response.ok) {
      throw new Error(`Ollama proxy returned HTTP ${response.status}`);
    }

    const data = (await response.json()) as {
      message?: {
        content?: string;
        tool_calls?: Array<{ function?: { name?: string; arguments?: unknown } }>;
      };
    };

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
    const response = await fetch(`${resolved.endpoint}/chat/completions`, {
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
          { role: 'system', content: body.systemPrompt },
          { role: 'user', content: body.prompt },
        ],
        tools: TOOL_DEFINITIONS,
        tool_choice: 'auto',
      }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(`${resolved.backend} proxy returned HTTP ${response.status}: ${errText.slice(0, 180)}`);
    }

    const data = (await response.json()) as {
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{ function?: { name?: string; arguments?: unknown } }>;
        };
      }>;
    };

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

  // Server-side defense-in-depth validation before returning tool calls to client.
  const serverValidationResults = rawToolCalls.map((tc) =>
    validateRawToolCallInput(tc, body.layerSchemas)
  );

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
