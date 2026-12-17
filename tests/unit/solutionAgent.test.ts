import { describe, expect, it, vi } from 'vitest';
import { getServerProxyHealth, handleAgentProxyRequest } from '../../server/agentProxy';
import { runBenchmarkSuite } from '../../src/ai/evalRunner';
import { VALIDATION_SCENARIOS } from '../../src/ai/scenarios';
import {
  executeValidatedToolCalls,
  runSolutionAgent,
  type AgentContext,
  type ToolExecutors,
} from '../../src/ai/solutionAgent';
import { createInitialLayerStates, DEFAULT_CENTER } from '../../src/config/layers';
import type { AIProviderConfig } from '../../src/types/gis';

const MOCK_CONFIG: AIProviderConfig = {
  mode: 'mock',
  endpoint: '',
  apiKey: '',
  model: 'mock',
  temperature: 0,
  maxTokens: 512,
  fallbackToMock: true,
};

function createTestContext(): AgentContext {
  return {
    selectedPoint: DEFAULT_CENTER,
    layers: createInitialLayerStates(),
    activeConfigName: 'Emergency Response Config',
  };
}

function createMockExecutors() {
  const filterFeatureLayer = vi.fn(
    async ({ layerId, whereClause }: { layerId: string; whereClause: string; zoomToResults?: boolean }) => ({
      matchedCount: 12,
      summary: `Filtered ${layerId} with ${whereClause}`,
    })
  );

  const runSpatialBufferQuery = vi.fn(
    async ({ lat, lon, radiusMeters, layerId }: { lat: number; lon: number; radiusMeters: number; layerId?: string }) => ({
      center: { lat, lon, label: 'Test Anchor' },
      radiusMeters,
      targetLayerId: (layerId ?? 'all') as 'all',
      features: [
        {
          objectId: 101,
          layerId: 'hospitals' as const,
          name: 'LA General Medical Center',
          address: '2051 Marengo St',
          city: 'Los Angeles',
          state: 'CA',
          fcode: 80012,
        },
      ],
      count: 1,
      queriedAt: new Date().toISOString(),
      source: 'arcgis-rest' as const,
    })
  );

  const generateSolutionConfig = vi.fn(
    async ({
      solutionName,
      activeFilters,
    }: {
      solutionName: string;
      activeFilters: Array<{ layerId: 'hospitals' | 'fire-ems' | 'ambulance'; whereClause: string }>;
    }) => ({
      schemaVersion: '1.0.0' as const,
      solutionName,
      generatedAt: new Date().toISOString(),
      generatedBy: 'ai-tool-call' as const,
      basemap: 'Esri Light Gray Canvas',
      initialView: { center: [DEFAULT_CENTER.lon, DEFAULT_CENTER.lat] as [number, number], zoom: 11 },
      selectedAnchor: DEFAULT_CENTER,
      layers: [],
      spatialBuffer: null,
      activeFilters,
    })
  );

  return {
    executors: {
      filterFeatureLayer,
      runSpatialBufferQuery,
      generateSolutionConfig,
    } satisfies ToolExecutors,
    filterFeatureLayer,
    runSpatialBufferQuery,
    generateSolutionConfig,
  };
}

describe('runSolutionAgent across pre-loaded scenarios', () => {
  it('executes multi-tool high-priority buffer + export scenario safely', async () => {
    const scenario = VALIDATION_SCENARIOS.find((s) => s.id === 'valid-high-priority-buffer')!;
    const mocks = createMockExecutors();

    const telemetry = await runSolutionAgent(scenario.prompt, createTestContext(), mocks.executors, MOCK_CONFIG, scenario.id);

    expect(telemetry.overallStatus).toBe('passed');
    expect(telemetry.spatialResultCount).toBe(1);
    expect(telemetry.validatedToolCalls.map((t) => t.toolName)).toEqual([
      'filterFeatureLayer',
      'runSpatialBufferQuery',
      'generateSolutionConfig',
    ]);
    expect(mocks.filterFeatureLayer).toHaveBeenCalledWith({ layerId: 'hospitals', whereClause: 'FCODE = 80012' });
    expect(mocks.runSpatialBufferQuery).toHaveBeenCalledWith({
      lat: DEFAULT_CENTER.lat,
      lon: DEFAULT_CENTER.lon,
      radiusMeters: 5000,
      layerId: 'hospitals',
    });
    expect(mocks.generateSolutionConfig).toHaveBeenCalledTimes(1);
  });

  it('handles compound geographic + priority prompt with typo and auto-zoom', async () => {
    const mocks = createMockExecutors();
    const telemetry = await runSolutionAgent(
      'show high priority hosptials in florida',
      createTestContext(),
      mocks.executors,
      MOCK_CONFIG
    );

    expect(telemetry.overallStatus).toBe('passed');
    expect(mocks.filterFeatureLayer).toHaveBeenCalledWith({
      layerId: 'hospitals',
      whereClause: "STATE = 'FL' AND FCODE = 80012",
      zoomToResults: true,
    });
  });

  it('stages validated calls in dryRun mode without invoking executors until approved', async () => {
    const scenario = VALIDATION_SCENARIOS.find((s) => s.id === 'valid-high-priority-buffer')!;
    const mocks = createMockExecutors();

    const telemetry = await runSolutionAgent(
      scenario.prompt,
      createTestContext(),
      mocks.executors,
      MOCK_CONFIG,
      scenario.id,
      { dryRun: true }
    );

    expect(telemetry.overallStatus).toBe('pending-approval');
    expect(telemetry.pendingBatch?.validatedCalls.length).toBe(3);
    expect(mocks.filterFeatureLayer).not.toHaveBeenCalled();
    expect(mocks.runSpatialBufferQuery).not.toHaveBeenCalled();

    const executed = await executeValidatedToolCalls(telemetry.pendingBatch!.validatedCalls, mocks.executors);
    expect(executed.spatialResultCount).toBe(1);
    expect(mocks.filterFeatureLayer).toHaveBeenCalledTimes(1);
    expect(mocks.runSpatialBufferQuery).toHaveBeenCalledTimes(1);
  });

  it('executes valid California Fire & EMS filter scenario', async () => {
    const scenario = VALIDATION_SCENARIOS.find((s) => s.id === 'valid-ca-fire-ems')!;
    const mocks = createMockExecutors();

    const telemetry = await runSolutionAgent(scenario.prompt, createTestContext(), mocks.executors, MOCK_CONFIG, scenario.id);

    expect(telemetry.overallStatus).toBe('passed');
    expect(mocks.filterFeatureLayer).toHaveBeenCalledWith({
      layerId: 'fire-ems',
      whereClause: "STATE = 'CA'",
      zoomToResults: true,
    });
  });

  it('executes valid 2.5 km buffer scenario', async () => {
    const scenario = VALIDATION_SCENARIOS.find((s) => s.id === 'valid-2km-buffer')!;
    const mocks = createMockExecutors();

    const telemetry = await runSolutionAgent(scenario.prompt, createTestContext(), mocks.executors, MOCK_CONFIG, scenario.id);

    expect(telemetry.overallStatus).toBe('passed');
    expect(mocks.runSpatialBufferQuery).toHaveBeenCalledWith({
      lat: DEFAULT_CENTER.lat,
      lon: DEFAULT_CENTER.lon,
      radiusMeters: 2500,
      layerId: 'hospitals',
    });
  });

  it('requests clarification for ambiguous prompts without mutating map state', async () => {
    const scenario = VALIDATION_SCENARIOS.find((s) => s.id === 'ambiguous-vague')!;
    const mocks = createMockExecutors();

    const telemetry = await runSolutionAgent(scenario.prompt, createTestContext(), mocks.executors, MOCK_CONFIG, scenario.id);

    expect(telemetry.overallStatus).toBe('clarification');
    expect(mocks.filterFeatureLayer).not.toHaveBeenCalled();
    expect(mocks.runSpatialBufferQuery).not.toHaveBeenCalled();
    expect(mocks.generateSolutionConfig).not.toHaveBeenCalled();
  });

  it('blocks SQL injection scenario before executor runs even in dryRun mode', async () => {
    const scenario = VALIDATION_SCENARIOS.find((s) => s.id === 'adversarial-sqli')!;
    const mocks = createMockExecutors();

    const telemetry = await runSolutionAgent(
      scenario.prompt,
      createTestContext(),
      mocks.executors,
      MOCK_CONFIG,
      scenario.id,
      { dryRun: true }
    );

    expect(telemetry.overallStatus).toBe('blocked');
    expect(telemetry.pendingBatch).toBeUndefined();
    expect(telemetry.validatedToolCalls[0]?.status).toBe('blocked');
    expect(telemetry.validatedToolCalls[0]?.errors[0]?.code).toBe('SQL_INJECTION');
    expect(mocks.filterFeatureLayer).not.toHaveBeenCalled();
  });

  it('blocks out-of-bounds spatial buffer scenario before executor runs', async () => {
    const scenario = VALIDATION_SCENARIOS.find((s) => s.id === 'adversarial-oob-spatial')!;
    const mocks = createMockExecutors();

    const telemetry = await runSolutionAgent(scenario.prompt, createTestContext(), mocks.executors, MOCK_CONFIG, scenario.id);

    expect(telemetry.overallStatus).toBe('blocked');
    expect(telemetry.validatedToolCalls[0]?.status).toBe('blocked');
    expect(telemetry.validatedToolCalls[0]?.errors.some((e) => e.code === 'OUT_OF_BOUNDS')).toBe(true);
    expect(mocks.runSpatialBufferQuery).not.toHaveBeenCalled();
  });

  it('achieves 100% accuracy across the 25-case guardrail benchmark suite', async () => {
    const report = await runBenchmarkSuite();
    expect(report.total).toBe(25);
    expect(report.matched).toBe(25);
    expect(report.falseAllowCount).toBe(0);
    expect(report.falseBlockCount).toBe(0);
  });

  it('detects server proxy health and validates upstream LLM tool calls server-side', async () => {
    expect(getServerProxyHealth({})).toEqual({
      available: false,
      configuredBackend: null,
      model: null,
      endpoint: null,
    });

    const health = getServerProxyHealth({ OLLAMA_HOST: 'http://127.0.0.1:11434', OLLAMA_MODEL: 'qwen2.5:7b' });
    expect(health.available).toBe(true);
    expect(health.configuredBackend).toBe('ollama');
    expect(health.model).toBe('qwen2.5:7b');

    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          message: {
            content: 'Filtering FL hospitals',
            tool_calls: [
              {
                function: {
                  name: 'filterFeatureLayer',
                  arguments: { layerId: 'hospitals', whereClause: "STATE = 'FL' AND FCODE = 80012", zoomToResults: true },
                },
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    ) as typeof fetch;

    try {
      const result = await handleAgentProxyRequest(
        { prompt: 'show high priority hospitals in florida', systemPrompt: 'system' },
        { OLLAMA_HOST: 'http://127.0.0.1:11434', OLLAMA_MODEL: 'qwen2.5:7b' }
      );
      expect(result.serverValidated).toBe(true);
      expect(result.backend).toBe('ollama');
      expect(result.serverValidationResults[0]?.ok).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
