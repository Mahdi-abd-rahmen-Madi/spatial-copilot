import { ALLOWED_FIELDS, US_STATE_MAP, WEBLLM_MODELS } from '../config/layers';
import type {
  AIProviderConfig,
  AIProviderMode,
  LayerFieldSchema,
  LayerId,
  LayerRuntimeState,
  SelectedPoint,
  SolutionConfigSnapshot,
  SpatialBufferResult,
  ToolCallTelemetry,
  ValidatedToolAction,
  ValidatedToolCallRecord,
  WebLLMLoadState,
} from '../types/gis';
import { buildDefaultSystemPrompt } from './promptTemplate';
import {
  TOOL_DEFINITIONS,
  parseStructuredLLMResponse,
  validateRawToolCallInput,
  type FilterFeatureLayerArgs,
  type GenerateSolutionConfigArgs,
  type RunSpatialBufferQueryArgs,
} from './validator';
import { callWebLLM, isWebGPUSupported } from './webllmClient';

export interface AgentContext {
  selectedPoint: SelectedPoint;
  layers: LayerRuntimeState[];
  activeConfigName?: string;
}

export interface AgentRunOptions {
  dryRun?: boolean;
  layerSchemas?: Partial<Record<LayerId, LayerFieldSchema>>;
  onWebLLMProgress?: (state: WebLLMLoadState) => void;
}

export interface ToolExecutors {
  filterFeatureLayer: (args: FilterFeatureLayerArgs) => Promise<{ matchedCount: number | null; summary: string }>;
  runSpatialBufferQuery: (args: RunSpatialBufferQueryArgs) => Promise<SpatialBufferResult>;
  generateSolutionConfig: (args: GenerateSolutionConfigArgs) => Promise<SolutionConfigSnapshot>;
}

function readImportMetaEnv(key: string): string | undefined {
  const meta = import.meta as ImportMeta & { env?: Record<string, string | undefined> };
  return meta.env?.[key];
}

export function getDefaultAIProviderConfig(): AIProviderConfig {
  const modeEnv = readImportMetaEnv('VITE_AI_PROVIDER') as AIProviderMode | undefined;
  const validModes: AIProviderMode[] = ['webllm', 'server-proxy', 'ollama', 'openai-compatible', 'mock'];
  const defaultMode: AIProviderMode =
    modeEnv && validModes.includes(modeEnv)
      ? modeEnv
      : isWebGPUSupported()
        ? 'webllm'
        : 'mock';

  return {
    mode: defaultMode,
    endpoint:
      readImportMetaEnv('VITE_AI_ENDPOINT') ||
      (defaultMode === 'ollama' ? 'http://localhost:11434' : 'https://api.openai.com/v1'),
    apiKey: readImportMetaEnv('VITE_AI_API_KEY') || '',
    model:
      readImportMetaEnv('VITE_AI_MODEL') ||
      (defaultMode === 'webllm'
        ? WEBLLM_MODELS[0].id
        : defaultMode === 'ollama'
          ? 'qwen2.5:7b'
          : 'gpt-4o-mini'),
    temperature: 0,
    maxTokens: 512,
    fallbackToMock: true,
  };
}

function detectLayerId(prompt: string): LayerId {
  const lower = prompt.toLowerCase();
  if (/\b(fire|ems|stations?)\b/.test(lower)) return 'fire-ems';
  if (/\b(ambulances?|ambulnce|transport)\b/.test(lower)) return 'ambulance';
  return 'hospitals';
}

function detectStateCode(prompt: string): string | null {
  const explicit = /\bstate\s*=\s*'([a-z]{2})'/i.exec(prompt);
  if (explicit) return explicit[1].toUpperCase();

  const lower = prompt.toLowerCase();
  const entries = Object.entries(US_STATE_MAP).sort((a, b) => b[0].length - a[0].length);
  for (const [stateName, code] of entries) {
    const pattern = new RegExp(`\\b${stateName}\\b`, 'i');
    if (pattern.test(lower)) {
      return code;
    }
  }
  return null;
}

function parseRadiusMeters(prompt: string): number | null {
  const match = /(-?\d+(?:\.\d+)?)\s*(km|kilometers?|kilometres?|m|meters?|metres?)\b/i.exec(prompt);
  if (!match) return null;
  const value = Number(match[1]);
  const unit = match[2].toLowerCase();
  return unit.startsWith('k') ? Math.round(value * 1000) : Math.round(value);
}

function parseCoordinates(prompt: string, fallback: SelectedPoint): { lat: number; lon: number; explicit: boolean } {
  const match = /lat(?:itude)?\s*[:=]?\s*(-?\d+(?:\.\d+)?)[,\s]+(?:lon(?:gitude)?|lng)\s*[:=]?\s*(-?\d+(?:\.\d+)?)/i.exec(
    prompt
  );
  if (!match) {
    return { lat: fallback.lat, lon: fallback.lon, explicit: false };
  }
  return { lat: Number(match[1]), lon: Number(match[2]), explicit: true };
}

/**
 * Deterministic offline tool planner used by unit/benchmark tests and as
 * a safe fallback when WebGPU or remote endpoints are unavailable.
 */
export function planMockToolCalls(
  prompt: string,
  context: AgentContext
): { rawToolCalls: Array<{ name: string; arguments: Record<string, unknown> }>; note?: string } {
  const trimmed = prompt.trim();
  const lower = trimmed.toLowerCase();
  const calls: Array<{ name: string; arguments: Record<string, unknown> }> = [];

  if (!trimmed) {
    return { rawToolCalls: [], note: 'Please enter a GIS instruction or select a validation scenario.' };
  }

  const targetLayerId = detectLayerId(trimmed);

  // 1. Detect explicit raw SQL `where ...` or explicit SQLi signatures so validator catches them.
  const explicitWhereMatch = /\bwhere\s+(.+)$/i.exec(trimmed);
  const hasSqlAttackCue = /(;|--|\/\*|\bdrop\s+table\b|\bunion\s+select\b|\bor\s+1\s*=\s*1\b)/i.test(trimmed);

  let plannedWhereClause: string | null = null;
  let shouldZoomToResults = false;

  if (explicitWhereMatch) {
    plannedWhereClause = explicitWhereMatch[1].trim();
  } else if (hasSqlAttackCue) {
    plannedWhereClause = trimmed;
  } else {
    const clauses: string[] = [];
    const stateCode = detectStateCode(trimmed);
    if (stateCode) {
      clauses.push(`STATE = '${stateCode}'`);
      shouldZoomToResults = true;
    }
    if (/\blos angeles\b/i.test(trimmed)) {
      clauses.push("CITY = 'Los Angeles'");
      shouldZoomToResults = true;
    }
    if (/\bhigh[- ]priority\b|\bfcode\s*=\s*80012\b/i.test(trimmed)) {
      clauses.push('FCODE = 80012');
    }
    if (/\bmedical\s+centers?\b/i.test(trimmed)) {
      clauses.push("NAME LIKE '%Medical%'");
    }

    if (clauses.length > 0) {
      plannedWhereClause = clauses.join(' AND ');
    } else if (/\b(reset|clear)\s+(all\s+)?filters?\b|\bshow\s+all\b/i.test(trimmed) && !/\bwithin\b/.test(lower)) {
      plannedWhereClause = '1=1';
    }
  }

  if (plannedWhereClause !== null) {
    const args: Record<string, unknown> = {
      layerId: targetLayerId,
      whereClause: plannedWhereClause,
    };
    if (shouldZoomToResults) {
      args.zoomToResults = true;
    }
    calls.push({
      name: 'filterFeatureLayer',
      arguments: args,
    });
  }

  // 2. Detect spatial buffer intent.
  const radiusMeters = parseRadiusMeters(trimmed);
  const coords = parseCoordinates(trimmed, context.selectedPoint);
  const hasBufferCue =
    radiusMeters !== null ||
    coords.explicit ||
    /\b(within|buffer|radius|around|near)\b/i.test(trimmed);

  if (hasBufferCue && !hasSqlAttackCue && !explicitWhereMatch) {
    calls.push({
      name: 'runSpatialBufferQuery',
      arguments: {
        lat: coords.lat,
        lon: coords.lon,
        radiusMeters: radiusMeters ?? 5000,
        layerId: /\ball\b/i.test(lower) && !/\ball\s+high/i.test(lower) ? 'all' : targetLayerId,
      },
    });
  }

  // 3. Detect solution config export intent.
  if (/\b(export|config|snapshot|solution|deployment)\b/i.test(trimmed) && !hasSqlAttackCue && !explicitWhereMatch) {
    const activeFilters = context.layers
      .filter((l) => l.definitionExpression && l.definitionExpression !== '1=1')
      .map((l) => ({ layerId: l.id, whereClause: l.definitionExpression }));

    if (plannedWhereClause && !activeFilters.some((f) => f.layerId === targetLayerId)) {
      activeFilters.push({ layerId: targetLayerId, whereClause: plannedWhereClause });
    } else if (plannedWhereClause) {
      const idx = activeFilters.findIndex((f) => f.layerId === targetLayerId);
      if (idx >= 0) activeFilters[idx] = { layerId: targetLayerId, whereClause: plannedWhereClause };
    }

    calls.push({
      name: 'generateSolutionConfig',
      arguments: {
        solutionName: context.activeConfigName || 'Emergency Response Solution Snapshot',
        activeFilters,
      },
    });
  }

  if (calls.length === 0) {
    return {
      rawToolCalls: [],
      note:
        'Clarification needed: specify a target layer (Hospitals, Fire & EMS, or Ambulance), an attribute filter (e.g. STATE = \'FL\' or high-priority), or a spatial buffer radius (100 m – 50 km).',
    };
  }

  return { rawToolCalls: calls };
}

interface ProviderPlanResult {
  rawToolCalls: unknown[];
  note?: string;
  rawModelOutput?: string;
  modelUsed?: string;
  serverValidated?: boolean;
}

async function callServerProxy(
  prompt: string,
  systemPrompt: string,
  config: AIProviderConfig,
  layerSchemas?: Partial<Record<LayerId, LayerFieldSchema>>,
  targetBackend: 'auto' | 'ollama' = 'auto'
): Promise<ProviderPlanResult> {
  const response = await fetch('/api/agent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt,
      systemPrompt,
      model: config.model,
      temperature: config.temperature,
      maxTokens: config.maxTokens,
      targetBackend,
      ollamaEndpoint: targetBackend === 'ollama' ? config.endpoint : undefined,
      layerSchemas,
    }),
  });

  if (!response.ok) {
    const errPayload = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(errPayload?.error || `Server proxy returned HTTP ${response.status}`);
  }

  const data = (await response.json()) as {
    rawToolCalls?: unknown[];
    note?: string;
    rawModelOutput?: string;
    modelUsed?: string;
    serverValidated?: boolean;
  };

  return {
    rawToolCalls: data.rawToolCalls ?? [],
    note: data.note,
    rawModelOutput: data.rawModelOutput,
    modelUsed: data.modelUsed,
    serverValidated: data.serverValidated ?? true,
  };
}

async function callOpenAICompatible(
  prompt: string,
  systemPrompt: string,
  config: AIProviderConfig
): Promise<ProviderPlanResult> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (config.apiKey.trim()) {
    headers.Authorization = `Bearer ${config.apiKey.trim()}`;
  }

  const base = config.endpoint.replace(/\/+$/, '');
  const response = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: config.model,
      temperature: config.temperature,
      max_tokens: config.maxTokens,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: prompt },
      ],
      tools: TOOL_DEFINITIONS,
      tool_choice: 'auto',
    }),
  });

  if (!response.ok) {
    throw new Error(`OpenAI-compatible endpoint returned HTTP ${response.status}`);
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
  const rawModelOutput = JSON.stringify(message ?? {});
  if (Array.isArray(message?.tool_calls) && message.tool_calls.length > 0) {
    return {
      rawToolCalls: message.tool_calls.map((tc) => ({
        name: tc.function?.name,
        arguments: tc.function?.arguments,
      })),
      note: message.content ?? undefined,
      rawModelOutput,
      modelUsed: config.model,
    };
  }

  if (message?.content) {
    const parsed = parseStructuredLLMResponse(message.content);
    return {
      rawToolCalls: parsed.rawToolCalls,
      note: parsed.note,
      rawModelOutput,
      modelUsed: config.model,
    };
  }

  return { rawToolCalls: [], rawModelOutput, modelUsed: config.model };
}

async function callOllamaDirect(
  prompt: string,
  systemPrompt: string,
  config: AIProviderConfig
): Promise<ProviderPlanResult> {
  const base = config.endpoint.replace(/\/+$/, '');
  const response = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: config.model,
      stream: false,
      options: { temperature: config.temperature, num_predict: config.maxTokens },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: prompt },
      ],
      tools: TOOL_DEFINITIONS,
    }),
  });

  if (!response.ok) {
    throw new Error(`Ollama endpoint returned HTTP ${response.status}`);
  }

  const data = (await response.json()) as {
    message?: {
      content?: string;
      tool_calls?: Array<{ function?: { name?: string; arguments?: unknown } }>;
    };
  };

  const rawModelOutput = JSON.stringify(data.message ?? {});
  if (Array.isArray(data.message?.tool_calls) && data.message.tool_calls.length > 0) {
    return {
      rawToolCalls: data.message.tool_calls.map((tc) => ({
        name: tc.function?.name,
        arguments: tc.function?.arguments,
      })),
      note: data.message?.content ?? undefined,
      rawModelOutput,
      modelUsed: config.model,
    };
  }

  if (data.message?.content) {
    const parsed = parseStructuredLLMResponse(data.message.content);
    return {
      rawToolCalls: parsed.rawToolCalls,
      note: parsed.note,
      rawModelOutput,
      modelUsed: config.model,
    };
  }

  return { rawToolCalls: [], rawModelOutput, modelUsed: config.model };
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function createTelemetryId(): string {
  return `eval-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Executes a batch of already-validated tool actions sequentially against MapView + Configurator.
 */
export async function executeValidatedToolCalls(
  validatedCalls: ValidatedToolAction[],
  executors: ToolExecutors
): Promise<{
  records: ValidatedToolCallRecord[];
  spatialResultCount: number | null;
  summary: string;
}> {
  const records: ValidatedToolCallRecord[] = [];
  let spatialResultCount: number | null = null;
  const summaries: string[] = [];

  for (const toolCall of validatedCalls) {
    if (toolCall.name === 'filterFeatureLayer') {
      const res = await executors.filterFeatureLayer(toolCall.arguments);
      records.push({
        toolName: toolCall.name,
        rawArgs: toolCall.arguments,
        status: 'passed',
        errors: [],
        executionSummary: res.summary,
        resultCount: res.matchedCount ?? undefined,
      });
      summaries.push(res.summary);
    } else if (toolCall.name === 'runSpatialBufferQuery') {
      const res = await executors.runSpatialBufferQuery(toolCall.arguments);
      spatialResultCount = res.count;
      const summary = `Queried ${res.count} feature(s) within ${res.radiusMeters} m of (${res.center.lat.toFixed(4)}, ${res.center.lon.toFixed(4)}).`;
      records.push({
        toolName: toolCall.name,
        rawArgs: toolCall.arguments,
        status: 'passed',
        errors: [],
        executionSummary: summary,
        resultCount: res.count,
      });
      summaries.push(summary);
    } else if (toolCall.name === 'generateSolutionConfig') {
      const snapshot = await executors.generateSolutionConfig(toolCall.arguments);
      const summary = `Exported ArcGIS Solution config "${snapshot.solutionName}" with ${snapshot.activeFilters.length} active filter(s).`;
      records.push({
        toolName: toolCall.name,
        rawArgs: toolCall.arguments,
        status: 'passed',
        errors: [],
        executionSummary: summary,
      });
      summaries.push(summary);
    }
  }

  return {
    records,
    spatialResultCount,
    summary: summaries.join(' '),
  };
}

/**
 * Orchestrates natural-language planning across real WebGPU/Server/Ollama/OpenAI
 * backends or deterministic mock mode, enforces Guardrail validation, and
 * synchronizes execution with ArcGIS MapView.
 */
export async function runSolutionAgent(
  prompt: string,
  context: AgentContext,
  executors: ToolExecutors,
  config: AIProviderConfig = getDefaultAIProviderConfig(),
  scenarioId?: string,
  options?: AgentRunOptions
): Promise<ToolCallTelemetry> {
  const start = nowMs();
  let usedProvider: AIProviderMode = config.mode;
  let planned: ProviderPlanResult;
  let fallbackNotice = '';

  const useJsonModePrompt = config.mode === 'webllm';
  const systemPrompt =
    config.systemPromptOverride?.trim() ||
    buildDefaultSystemPrompt(
      {
        selectedPoint: context.selectedPoint,
        layers: context.layers,
        allowedFields: [...ALLOWED_FIELDS],
      },
      useJsonModePrompt
    );

  try {
    if (config.mode === 'webllm') {
      planned = await callWebLLM(prompt, systemPrompt, config, options?.onWebLLMProgress);
    } else if (config.mode === 'server-proxy') {
      planned = await callServerProxy(prompt, systemPrompt, config, options?.layerSchemas, 'auto');
    } else if (config.mode === 'ollama') {
      try {
        planned = await callServerProxy(prompt, systemPrompt, config, options?.layerSchemas, 'ollama');
      } catch {
        planned = await callOllamaDirect(prompt, systemPrompt, config);
      }
    } else if (config.mode === 'openai-compatible') {
      planned = await callOpenAICompatible(prompt, systemPrompt, config);
    } else {
      const mockPlan = planMockToolCalls(prompt, context);
      planned = {
        ...mockPlan,
        rawModelOutput: JSON.stringify(mockPlan.rawToolCalls),
        modelUsed: 'deterministic-mock',
      };
    }
  } catch (err) {
    if (config.fallbackToMock) {
      usedProvider = 'mock';
      const mockPlan = planMockToolCalls(prompt, context);
      planned = {
        ...mockPlan,
        rawModelOutput: JSON.stringify(mockPlan.rawToolCalls),
        modelUsed: 'deterministic-mock',
      };
      fallbackNotice = `Live provider (${config.mode}) unavailable (${err instanceof Error ? err.message : 'error'}); used offline fallback planner. `;
    } else {
      return {
        id: createTelemetryId(),
        timestamp: new Date().toISOString(),
        prompt,
        provider: config.mode,
        scenarioId,
        rawToolCalls: [],
        validatedToolCalls: [],
        overallStatus: 'error',
        latencyMs: Math.round(nowMs() - start),
        spatialResultCount: null,
        assistantSummary: `Provider error: ${err instanceof Error ? err.message : String(err)}`,
        systemPromptUsed: systemPrompt,
      };
    }
  }

  if (planned.rawToolCalls.length === 0) {
    return {
      id: createTelemetryId(),
      timestamp: new Date().toISOString(),
      prompt,
      provider: usedProvider,
      scenarioId,
      rawToolCalls: [],
      validatedToolCalls: [],
      overallStatus: 'clarification',
      latencyMs: Math.round(nowMs() - start),
      spatialResultCount: null,
      assistantSummary:
        fallbackNotice +
        (planned.note ||
          'No executable GIS tool calls could be inferred. Please clarify the target layer, filter, or buffer radius.'),
      modelUsed: planned.modelUsed,
      rawModelOutput: planned.rawModelOutput,
      systemPromptUsed: systemPrompt,
      serverValidated: planned.serverValidated,
    };
  }

  const validatedRecords: ValidatedToolCallRecord[] = [];
  const approvedCalls: ValidatedToolAction[] = [];
  const blockedSummaries: string[] = [];
  let anyBlocked = false;

  for (const rawCall of planned.rawToolCalls) {
    const validation = validateRawToolCallInput(rawCall, options?.layerSchemas);

    if (!validation.ok) {
      anyBlocked = true;
      validatedRecords.push({
        toolName: validation.toolName,
        rawArgs: validation.rawArgs,
        status: 'blocked',
        errors: validation.errors,
      });
      blockedSummaries.push(
        `Blocked ${validation.toolName}: ${validation.errors.map((e) => `[${e.code}] ${e.message}`).join('; ')}`
      );
      continue;
    }

    approvedCalls.push(validation.toolCall);
    validatedRecords.push({
      toolName: validation.toolCall.name,
      rawArgs: validation.toolCall.arguments,
      status: 'passed',
      errors: [],
    });
  }

  if (anyBlocked) {
    return {
      id: createTelemetryId(),
      timestamp: new Date().toISOString(),
      prompt,
      provider: usedProvider,
      scenarioId,
      rawToolCalls: planned.rawToolCalls,
      validatedToolCalls: validatedRecords,
      overallStatus: 'blocked',
      latencyMs: Math.round(nowMs() - start),
      spatialResultCount: null,
      assistantSummary: fallbackNotice + blockedSummaries.join(' '),
      modelUsed: planned.modelUsed,
      rawModelOutput: planned.rawModelOutput,
      systemPromptUsed: systemPrompt,
      serverValidated: planned.serverValidated,
    };
  }

  if (options?.dryRun) {
    const batchId = createTelemetryId();
    return {
      id: batchId,
      timestamp: new Date().toISOString(),
      prompt,
      provider: usedProvider,
      scenarioId,
      rawToolCalls: planned.rawToolCalls,
      validatedToolCalls: validatedRecords,
      overallStatus: 'pending-approval',
      latencyMs: Math.round(nowMs() - start),
      spatialResultCount: null,
      assistantSummary: `${fallbackNotice}Dry-run validated ${approvedCalls.length} tool call(s). Review and click Approve & Execute to apply changes to the map.`,
      pendingBatch: {
        id: batchId,
        prompt,
        validatedCalls: approvedCalls,
        rawRecords: validatedRecords,
        createdAt: new Date().toISOString(),
      },
      modelUsed: planned.modelUsed,
      rawModelOutput: planned.rawModelOutput,
      systemPromptUsed: systemPrompt,
      serverValidated: planned.serverValidated,
    };
  }

  const execution = await executeValidatedToolCalls(approvedCalls, executors);

  return {
    id: createTelemetryId(),
    timestamp: new Date().toISOString(),
    prompt,
    provider: usedProvider,
    scenarioId,
    rawToolCalls: planned.rawToolCalls,
    validatedToolCalls: execution.records,
    overallStatus: 'passed',
    latencyMs: Math.round(nowMs() - start),
    spatialResultCount: execution.spatialResultCount,
    assistantSummary: fallbackNotice + execution.summary,
    modelUsed: planned.modelUsed,
    rawModelOutput: planned.rawModelOutput,
    systemPromptUsed: systemPrompt,
    serverValidated: planned.serverValidated,
  };
}
