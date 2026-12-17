export type LayerId = 'hospitals' | 'fire-ems' | 'ambulance';

export type TargetLayerId = LayerId | 'all';

export type BasemapId = 'light-gray' | 'dark-gray' | 'osm';

export type LayerMarkerStyle = 'square' | 'triangle' | 'diamond';

export type FieldValueType = 'string' | 'number' | 'date' | 'oid' | 'other';

export type LayerFieldSchema = Record<string, FieldValueType>;

export interface LayerConfig {
  id: LayerId;
  title: string;
  shortTitle: string;
  url: string;
  defaultVisible: boolean;
  color: string;
  markerStyle: LayerMarkerStyle;
  description: string;
}

export interface LayerRuntimeState {
  id: LayerId;
  title: string;
  url: string;
  visible: boolean;
  definitionExpression: string;
  featureCount: number | null;
  viewportCount: number | null;
  color: string;
  markerStyle: LayerMarkerStyle;
  status: 'idle' | 'loading' | 'ready' | 'error';
  errorMessage?: string;
}

export interface SelectedPoint {
  lat: number;
  lon: number;
  label: string;
}

export interface QueriedFeature {
  objectId: number;
  layerId: LayerId;
  name: string;
  address: string;
  city: string;
  state: string;
  fcode: number | null;
  lat?: number;
  lon?: number;
}

export interface SpatialBufferResult {
  center: SelectedPoint;
  radiusMeters: number;
  targetLayerId: TargetLayerId;
  features: QueriedFeature[];
  count: number;
  queriedAt: string;
  source: 'arcgis-rest' | 'fallback';
}

export interface ActiveLayerFilter {
  layerId: LayerId;
  whereClause: string;
}

export interface SolutionConfigSnapshot {
  schemaVersion: '1.0.0';
  solutionName: string;
  generatedAt: string;
  generatedBy: 'manual-configurator' | 'ai-tool-call';
  basemap: string;
  initialView: {
    center: [number, number];
    zoom: number;
  };
  selectedAnchor: SelectedPoint;
  layers: Array<{
    id: LayerId;
    title: string;
    url: string;
    visible: boolean;
    definitionExpression: string;
  }>;
  spatialBuffer: {
    center: SelectedPoint;
    radiusMeters: number;
    targetLayerId: TargetLayerId;
    matchedCount: number;
  } | null;
  activeFilters: ActiveLayerFilter[];
}

export type AIProviderMode = 'webllm' | 'server-proxy' | 'ollama' | 'openai-compatible' | 'mock';

export interface AIProviderConfig {
  mode: AIProviderMode;
  endpoint: string;
  apiKey: string;
  model: string;
  temperature: number;
  maxTokens: number;
  systemPromptOverride?: string;
  fallbackToMock: boolean;
}

export interface WebLLMLoadState {
  status: 'idle' | 'unsupported' | 'loading' | 'ready' | 'error';
  modelId: string;
  progress: number;
  progressText: string;
  error?: string;
}

export interface ServerProxyHealth {
  available: boolean;
  configuredBackend: string | null;
  model: string | null;
  endpoint: string | null;
}

export type ValidationErrorCode =
  | 'MALFORMED_JSON'
  | 'SCHEMA_ERROR'
  | 'SQL_INJECTION'
  | 'DISALLOWED_FIELD'
  | 'OUT_OF_BOUNDS'
  | 'UNKNOWN_TOOL';

export interface ValidationErrorDetail {
  code: ValidationErrorCode;
  field?: string;
  message: string;
}

export interface ValidatedToolCallRecord {
  toolName: string;
  rawArgs: unknown;
  status: 'passed' | 'blocked';
  errors: ValidationErrorDetail[];
  executionSummary?: string;
  resultCount?: number;
}

export type ValidatedToolAction =
  | {
      name: 'filterFeatureLayer';
      arguments: { layerId: LayerId; whereClause: string; zoomToResults?: boolean };
    }
  | {
      name: 'runSpatialBufferQuery';
      arguments: { lat: number; lon: number; radiusMeters: number; layerId?: TargetLayerId };
    }
  | {
      name: 'generateSolutionConfig';
      arguments: { solutionName: string; activeFilters: ActiveLayerFilter[] };
    };

export interface PendingToolBatch {
  id: string;
  prompt: string;
  validatedCalls: ValidatedToolAction[];
  rawRecords: ValidatedToolCallRecord[];
  createdAt: string;
}

export interface WorkbenchSnapshot {
  layers: LayerRuntimeState[];
  selectedPoint: SelectedPoint;
  bufferResult: SpatialBufferResult | null;
  solutionConfig: SolutionConfigSnapshot | null;
  label: string;
}

export interface ToolCallTelemetry {
  id: string;
  timestamp: string;
  prompt: string;
  provider: AIProviderMode;
  scenarioId?: string;
  rawToolCalls: unknown[];
  validatedToolCalls: ValidatedToolCallRecord[];
  overallStatus: 'passed' | 'blocked' | 'clarification' | 'pending-approval' | 'error';
  latencyMs: number;
  spatialResultCount: number | null;
  assistantSummary: string;
  pendingBatch?: PendingToolBatch;
  modelUsed?: string;
  rawModelOutput?: string;
  systemPromptUsed?: string;
  serverValidated?: boolean;
}

export interface ValidationScenario {
  id: string;
  title: string;
  category: 'valid' | 'ambiguous' | 'adversarial';
  description: string;
  prompt: string;
  expectedOutcome: 'passed' | 'blocked' | 'clarification';
}
