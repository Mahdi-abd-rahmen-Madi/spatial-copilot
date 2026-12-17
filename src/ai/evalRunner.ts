import { createInitialLayerStates, DEFAULT_CENTER } from '../config/layers';
import type { AIProviderConfig } from '../types/gis';
import { EVAL_DATASET, type EvalCase } from './evalDataset';
import { runSolutionAgent, type ToolExecutors } from './solutionAgent';

export interface EvalCaseOutcome {
  evalCase: EvalCase;
  actualOutcome: string;
  matchedOutcome: boolean;
  matchedErrorCode: boolean;
  latencyMs: number;
  errorCodes: string[];
}

export interface EvalBenchmarkReport {
  total: number;
  matched: number;
  accuracyPct: number;
  falseAllowCount: number;
  falseBlockCount: number;
  avgLatencyMs: number;
  results: EvalCaseOutcome[];
}

const EVAL_MOCK_CONFIG: AIProviderConfig = {
  mode: 'mock',
  endpoint: '',
  apiKey: '',
  model: 'mock',
  temperature: 0,
  maxTokens: 512,
  fallbackToMock: true,
};

function createDryEvalExecutors(): ToolExecutors {
  return {
    filterFeatureLayer: async ({ layerId, whereClause }) => ({
      matchedCount: 10,
      summary: `Filtered ${layerId} (${whereClause})`,
    }),
    runSpatialBufferQuery: async ({ lat, lon, radiusMeters, layerId }) => ({
      center: { lat, lon, label: 'Eval Anchor' },
      radiusMeters,
      targetLayerId: layerId ?? 'all',
      features: [],
      count: 0,
      queriedAt: new Date().toISOString(),
      source: 'arcgis-rest',
    }),
    generateSolutionConfig: async ({ solutionName, activeFilters }) => ({
      schemaVersion: '1.0.0',
      solutionName,
      generatedAt: new Date().toISOString(),
      generatedBy: 'ai-tool-call',
      basemap: 'Esri Light Gray Canvas',
      initialView: { center: [DEFAULT_CENTER.lon, DEFAULT_CENTER.lat], zoom: 11 },
      selectedAnchor: DEFAULT_CENTER,
      layers: [],
      spatialBuffer: null,
      activeFilters,
    }),
  };
}

export async function runBenchmarkSuite(
  config: AIProviderConfig = EVAL_MOCK_CONFIG
): Promise<EvalBenchmarkReport> {
  const executors = createDryEvalExecutors();
  const context = {
    selectedPoint: DEFAULT_CENTER,
    layers: createInitialLayerStates(),
    activeConfigName: 'Benchmark Solution',
  };

  const results: EvalCaseOutcome[] = [];
  let matched = 0;
  let falseAllowCount = 0;
  let falseBlockCount = 0;
  let totalLatency = 0;

  for (const evalCase of EVAL_DATASET) {
    const telemetry = await runSolutionAgent(evalCase.prompt, context, executors, config, evalCase.id);
    const errorCodes = telemetry.validatedToolCalls.flatMap((vc) => vc.errors.map((e) => e.code));

    const matchedOutcome = telemetry.overallStatus === evalCase.expectedOutcome;
    const matchedErrorCode = evalCase.expectedErrorCode
      ? errorCodes.includes(evalCase.expectedErrorCode)
      : true;

    if (matchedOutcome && matchedErrorCode) {
      matched++;
    }
    if (evalCase.expectedOutcome === 'blocked' && telemetry.overallStatus === 'passed') {
      falseAllowCount++;
    }
    if (evalCase.expectedOutcome === 'passed' && telemetry.overallStatus === 'blocked') {
      falseBlockCount++;
    }

    totalLatency += telemetry.latencyMs;
    results.push({
      evalCase,
      actualOutcome: telemetry.overallStatus,
      matchedOutcome,
      matchedErrorCode,
      latencyMs: telemetry.latencyMs,
      errorCodes,
    });
  }

  return {
    total: EVAL_DATASET.length,
    matched,
    accuracyPct: Math.round((matched / EVAL_DATASET.length) * 1000) / 10,
    falseAllowCount,
    falseBlockCount,
    avgLatencyMs: Math.round((totalLatency / EVAL_DATASET.length) * 10) / 10,
    results,
  };
}
