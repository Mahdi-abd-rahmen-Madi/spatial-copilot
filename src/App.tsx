import { useCallback, useEffect, useRef, useState } from 'react';
import { VALIDATION_SCENARIOS } from './ai/scenarios';
import {
  executeValidatedToolCalls,
  getDefaultAIProviderConfig,
  runSolutionAgent,
  type ToolExecutors,
} from './ai/solutionAgent';
import { isWebGPUSupported, loadWebLLMEngine, unloadWebLLMEngine } from './ai/webllmClient';
import { AIAssistantPanel } from './components/AIAssistantPanel';
import { ArcGISMapViewer, type ArcGISMapHandle } from './components/ArcGISMapViewer';
import { SolutionConfigurator } from './components/SolutionConfigurator';
import { ValidationPanel } from './components/ValidationPanel';
import { BASEMAP_OPTIONS, createInitialLayerStates, DEFAULT_CENTER, DEFAULT_ZOOM, WEBLLM_MODELS } from './config/layers';
import type {
  ActiveLayerFilter,
  AIProviderConfig,
  BasemapId,
  LayerFieldSchema,
  LayerId,
  LayerRuntimeState,
  PendingToolBatch,
  SelectedPoint,
  ServerProxyHealth,
  SolutionConfigSnapshot,
  SpatialBufferResult,
  TargetLayerId,
  ToolCallTelemetry,
  ValidationScenario,
  WebLLMLoadState,
  WorkbenchSnapshot,
} from './types/gis';

export function buildSolutionConfigSnapshot(params: {
  solutionName: string;
  generatedBy: 'manual-configurator' | 'ai-tool-call';
  basemapId: BasemapId;
  layers: LayerRuntimeState[];
  selectedPoint: SelectedPoint;
  bufferResult: SpatialBufferResult | null;
  activeFiltersOverride?: ActiveLayerFilter[];
}): SolutionConfigSnapshot {
  const activeFilters: ActiveLayerFilter[] =
    params.activeFiltersOverride ??
    params.layers
      .filter((l) => l.definitionExpression && l.definitionExpression !== '1=1')
      .map((l) => ({ layerId: l.id, whereClause: l.definitionExpression }));

  const basemapMeta = BASEMAP_OPTIONS.find((b) => b.id === params.basemapId);

  return {
    schemaVersion: '1.0.0',
    solutionName: params.solutionName,
    generatedAt: new Date().toISOString(),
    generatedBy: params.generatedBy,
    basemap: basemapMeta?.snapshotName ?? 'Esri Light Gray Canvas',
    initialView: {
      center: [params.selectedPoint.lon, params.selectedPoint.lat],
      zoom: DEFAULT_ZOOM,
    },
    selectedAnchor: params.selectedPoint,
    layers: params.layers.map((l) => ({
      id: l.id,
      title: l.title,
      url: l.url,
      visible: l.visible,
      definitionExpression: l.definitionExpression,
    })),
    spatialBuffer: params.bufferResult
      ? {
          center: params.bufferResult.center,
          radiusMeters: params.bufferResult.radiusMeters,
          targetLayerId: params.bufferResult.targetLayerId,
          matchedCount: params.bufferResult.count,
        }
      : null,
    activeFilters,
  };
}

export default function App() {
  const mapRef = useRef<ArcGISMapHandle | null>(null);

  const [layers, setLayers] = useState<LayerRuntimeState[]>(() => createInitialLayerStates());
  const layersRef = useRef(layers);

  const [layerSchemas, setLayerSchemas] = useState<Partial<Record<LayerId, LayerFieldSchema>>>({});
  const layerSchemasRef = useRef(layerSchemas);

  const [selectedPoint, setSelectedPoint] = useState<SelectedPoint>(DEFAULT_CENTER);
  const selectedPointRef = useRef(selectedPoint);

  const [bufferResult, setBufferResult] = useState<SpatialBufferResult | null>(null);
  const bufferResultRef = useRef(bufferResult);

  const [solutionConfig, setSolutionConfig] = useState<SolutionConfigSnapshot | null>(null);
  const solutionConfigRef = useRef(solutionConfig);

  const [basemapId, setBasemapId] = useState<BasemapId>('light-gray');
  const basemapIdRef = useRef(basemapId);

  useEffect(() => {
    layersRef.current = layers;
    layerSchemasRef.current = layerSchemas;
    selectedPointRef.current = selectedPoint;
    bufferResultRef.current = bufferResult;
    solutionConfigRef.current = solutionConfig;
    basemapIdRef.current = basemapId;
  }, [layers, layerSchemas, selectedPoint, bufferResult, solutionConfig, basemapId]);

  const [clusteringEnabled, setClusteringEnabled] = useState(true);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [dryRunMode, setDryRunMode] = useState(false);
  const [pendingBatch, setPendingBatch] = useState<PendingToolBatch | null>(null);
  const [undoStack, setUndoStack] = useState<WorkbenchSnapshot[]>([]);

  const [telemetryLog, setTelemetryLog] = useState<ToolCallTelemetry[]>([]);
  const [aiConfig, setAIConfig] = useState<AIProviderConfig>(() => getDefaultAIProviderConfig());
  const [webllmState, setWebllmState] = useState<WebLLMLoadState>(() => ({
    status: isWebGPUSupported() ? 'idle' : 'unsupported',
    modelId: WEBLLM_MODELS[0].id,
    progress: 0,
    progressText: isWebGPUSupported() ? 'Not loaded yet.' : 'WebGPU unavailable in this browser.',
  }));
  const [serverHealth, setServerHealth] = useState<ServerProxyHealth>({
    available: false,
    configuredBackend: null,
    model: null,
    endpoint: null,
  });

  const [activeRightTab, setActiveRightTab] = useState<'assistant' | 'validation'>('assistant');
  const [isRunningAgent, setIsRunningAgent] = useState(false);
  const [mapReady, setMapReady] = useState(false);

  // Probe server-side /api/agent/health so configured local Ollama or cloud keys auto-upgrade the default provider.
  useEffect(() => {
    let cancelled = false;
    fetch('/api/agent/health')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: ServerProxyHealth | null) => {
        if (cancelled || !data) return;
        setServerHealth(data);
        if (data.available) {
          setAIConfig((prev) => ({
            ...prev,
            mode: 'server-proxy',
            model: data.model || prev.model,
          }));
        }
      })
      .catch(() => {
        // Static build without proxy falls back gracefully to WebGPU / offline mock.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleLoadWebLLM = useCallback(async (modelId: string) => {
    try {
      await loadWebLLMEngine(modelId, setWebllmState);
    } catch {
      // Status already recorded inside webllmState.
    }
  }, []);

  const handleUnloadWebLLM = useCallback(async () => {
    await unloadWebLLMEngine();
    setWebllmState({
      status: isWebGPUSupported() ? 'idle' : 'unsupported',
      modelId: aiConfig.model,
      progress: 0,
      progressText: 'Model unloaded.',
    });
  }, [aiConfig.model]);

  const pushUndoSnapshot = useCallback((label: string) => {
    const snapshot: WorkbenchSnapshot = {
      layers: layersRef.current.map((l) => ({ ...l })),
      selectedPoint: { ...selectedPointRef.current },
      bufferResult: bufferResultRef.current,
      solutionConfig: solutionConfigRef.current,
      label,
    };
    setUndoStack((prev) => [snapshot, ...prev].slice(0, 15));
  }, []);

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const [latest, ...rest] = prev;
      layersRef.current = latest.layers;
      setLayers(latest.layers);
      selectedPointRef.current = latest.selectedPoint;
      setSelectedPoint(latest.selectedPoint);
      bufferResultRef.current = latest.bufferResult;
      setBufferResult(latest.bufferResult);
      solutionConfigRef.current = latest.solutionConfig;
      setSolutionConfig(latest.solutionConfig);
      if (!latest.bufferResult) {
        mapRef.current?.clearSpatialBuffer();
      }
      return rest;
    });
  }, []);

  const handleUpdateLayerMeta = useCallback(
    (
      layerId: LayerId,
      patch: Partial<Pick<LayerRuntimeState, 'featureCount' | 'viewportCount' | 'status' | 'errorMessage'>>
    ) => {
      setLayers((prev) => prev.map((l) => (l.id === layerId ? { ...l, ...patch } : l)));
    },
    []
  );

  const handleLayerFieldsLoaded = useCallback((layerId: LayerId, schema: LayerFieldSchema) => {
    setLayerSchemas((prev) => ({ ...prev, [layerId]: schema }));
  }, []);

  const handleToggleLayer = useCallback(
    (layerId: LayerId, visible: boolean) => {
      pushUndoSnapshot(`Toggle ${layerId}`);
      setLayers((prev) => prev.map((l) => (l.id === layerId ? { ...l, visible } : l)));
    },
    [pushUndoSnapshot]
  );

  const handleApplyFilter = useCallback(
    async (
      layerId: LayerId,
      whereClause: string,
      recordUndo = true,
      zoomToResults = false
    ): Promise<{ matchedCount: number | null; summary: string }> => {
      if (recordUndo) {
        pushUndoSnapshot(`Filter ${layerId}`);
      }
      const nextLayers = layersRef.current.map((l) =>
        l.id === layerId ? { ...l, visible: true, definitionExpression: whereClause } : l
      );
      layersRef.current = nextLayers;
      setLayers(nextLayers);

      if (mapRef.current) {
        return mapRef.current.applyLayerFilter(layerId, whereClause, zoomToResults);
      }
      return {
        matchedCount: null,
        summary: `Applied filter (${whereClause}) on ${layerId}.`,
      };
    },
    [pushUndoSnapshot]
  );

  const handleRunBuffer = useCallback(
    async (
      lat: number,
      lon: number,
      radiusMeters: number,
      targetLayerId: TargetLayerId = 'all',
      recordUndo = true
    ): Promise<SpatialBufferResult> => {
      if (recordUndo) {
        pushUndoSnapshot(`Buffer ${radiusMeters}m`);
      }
      const anchor: SelectedPoint = {
        lat,
        lon,
        label: `Buffer Center (${lat.toFixed(4)}, ${lon.toFixed(4)})`,
      };
      selectedPointRef.current = anchor;
      setSelectedPoint(anchor);

      if (mapRef.current) {
        const res = await mapRef.current.runSpatialBufferQuery(lat, lon, radiusMeters, targetLayerId);
        bufferResultRef.current = res;
        setBufferResult(res);
        return res;
      }

      const fallback: SpatialBufferResult = {
        center: anchor,
        radiusMeters,
        targetLayerId,
        features: [],
        count: 0,
        queriedAt: new Date().toISOString(),
        source: 'fallback',
      };
      bufferResultRef.current = fallback;
      setBufferResult(fallback);
      return fallback;
    },
    [pushUndoSnapshot]
  );

  const handleExportConfig = useCallback(
    (
      solutionName: string,
      generatedBy: 'manual-configurator' | 'ai-tool-call' = 'manual-configurator',
      activeFiltersOverride?: ActiveLayerFilter[]
    ): SolutionConfigSnapshot => {
      const snapshot = buildSolutionConfigSnapshot({
        solutionName,
        generatedBy,
        basemapId: basemapIdRef.current,
        layers: layersRef.current,
        selectedPoint: selectedPointRef.current,
        bufferResult: bufferResultRef.current,
        activeFiltersOverride,
      });
      solutionConfigRef.current = snapshot;
      setSolutionConfig(snapshot);
      return snapshot;
    },
    []
  );

  const createExecutors = useCallback(
    (label: string): ToolExecutors => {
      let recordedUndo = false;
      const ensureUndoOnce = () => {
        if (!recordedUndo) {
          pushUndoSnapshot(label);
          recordedUndo = true;
        }
      };

      return {
        filterFeatureLayer: async ({ layerId, whereClause, zoomToResults }) => {
          ensureUndoOnce();
          return handleApplyFilter(layerId, whereClause, false, Boolean(zoomToResults));
        },
        runSpatialBufferQuery: async ({ lat, lon, radiusMeters, layerId }) => {
          ensureUndoOnce();
          return handleRunBuffer(lat, lon, radiusMeters, layerId ?? 'all', false);
        },
        generateSolutionConfig: async ({ solutionName, activeFilters }) => {
          ensureUndoOnce();
          return handleExportConfig(solutionName, 'ai-tool-call', activeFilters);
        },
      };
    },
    [handleApplyFilter, handleExportConfig, handleRunBuffer, pushUndoSnapshot]
  );

  const executePrompt = useCallback(
    async (prompt: string, scenarioId?: string, forceDeterministic = false) => {
      setIsRunningAgent(true);
      try {
        const effectiveConfig: AIProviderConfig = forceDeterministic
          ? { ...aiConfig, mode: 'mock' }
          : aiConfig;

        const telemetry = await runSolutionAgent(
          prompt,
          {
            selectedPoint: selectedPointRef.current,
            layers: layersRef.current,
            activeConfigName: solutionConfigRef.current?.solutionName,
          },
          createExecutors(`AI: ${prompt.slice(0, 28)}`),
          effectiveConfig,
          scenarioId,
          {
            dryRun: dryRunMode && !forceDeterministic,
            layerSchemas: layerSchemasRef.current,
            onWebLLMProgress: setWebllmState,
          }
        );

        if (telemetry.overallStatus === 'pending-approval' && telemetry.pendingBatch) {
          setPendingBatch(telemetry.pendingBatch);
        } else {
          setPendingBatch(null);
        }

        setTelemetryLog((prev) => [telemetry, ...prev]);
      } finally {
        setIsRunningAgent(false);
      }
    },
    [aiConfig, createExecutors, dryRunMode]
  );

  const handleApproveBatch = useCallback(async () => {
    if (!pendingBatch) return;
    setIsRunningAgent(true);
    try {
      const result = await executeValidatedToolCalls(
        pendingBatch.validatedCalls,
        createExecutors(`Approved: ${pendingBatch.prompt.slice(0, 24)}`)
      );
      const batchId = pendingBatch.id;
      setPendingBatch(null);
      setTelemetryLog((prev) =>
        prev.map((item) =>
          item.id === batchId
            ? {
                ...item,
                overallStatus: 'passed',
                validatedToolCalls: result.records,
                spatialResultCount: result.spatialResultCount,
                assistantSummary: `Approved and executed: ${result.summary}`,
                pendingBatch: undefined,
              }
            : item
        )
      );
    } finally {
      setIsRunningAgent(false);
    }
  }, [createExecutors, pendingBatch]);

  const handleDiscardBatch = useCallback(() => {
    if (!pendingBatch) return;
    const batchId = pendingBatch.id;
    setPendingBatch(null);
    setTelemetryLog((prev) =>
      prev.map((item) =>
        item.id === batchId
          ? {
              ...item,
              overallStatus: 'clarification',
              assistantSummary: 'Dry-run tool batch discarded by operator.',
              pendingBatch: undefined,
            }
          : item
      )
    );
  }, [pendingBatch]);

  const handleRunScenario = useCallback(
    async (scenario: ValidationScenario) => {
      await executePrompt(scenario.prompt, scenario.id, true);
    },
    [executePrompt]
  );

  const handleRunAllScenarios = useCallback(async () => {
    for (const scenario of VALIDATION_SCENARIOS) {
      await executePrompt(scenario.prompt, scenario.id, true);
    }
  }, [executePrompt]);

  const gridClass = [
    'workbench-grid',
    leftCollapsed ? 'left-collapsed' : '',
    rightCollapsed ? 'right-collapsed' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-brand">
          <h1 className="header-title">ArcGIS Solutions AI Validator</h1>
          <span className="status-pill" data-testid="header-map-status">
            <span className={`status-dot ${mapReady ? 'ready' : 'loading'}`} aria-hidden="true" />
            {mapReady ? 'Map Ready' : 'Initializing...'}
          </span>
        </div>

        <div className="header-toolbar">
          <div className="segmented-group" role="group" aria-label="Basemap switcher">
            {BASEMAP_OPTIONS.map((bm) => (
              <button
                key={bm.id}
                type="button"
                className="segmented-btn"
                aria-pressed={basemapId === bm.id}
                data-testid={`basemap-${bm.id}`}
                onClick={() => setBasemapId(bm.id)}
              >
                {bm.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="header-btn"
            aria-pressed={clusteringEnabled}
            data-testid="toggle-clustering-btn"
            onClick={() => setClusteringEnabled((prev) => !prev)}
          >
            Cluster: {clusteringEnabled ? 'On' : 'Off'}
          </button>

          <button
            type="button"
            className="header-btn"
            data-testid="reset-extent-btn"
            onClick={() => mapRef.current?.resetExtent()}
          >
            Reset View
          </button>

          <button
            type="button"
            className="header-btn"
            data-testid="undo-btn"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            title={undoStack[0] ? `Undo: ${undoStack[0].label}` : 'Nothing to undo'}
          >
            Undo{undoStack.length > 0 ? ` (${undoStack.length})` : ''}
          </button>

          <button
            type="button"
            className="header-btn"
            aria-pressed={!leftCollapsed}
            onClick={() => setLeftCollapsed((prev) => !prev)}
          >
            {leftCollapsed ? 'Show Config' : 'Hide Config'}
          </button>

          <button
            type="button"
            className="header-btn"
            aria-pressed={!rightCollapsed}
            onClick={() => setRightCollapsed((prev) => !prev)}
          >
            {rightCollapsed ? 'Show Inspector' : 'Hide Inspector'}
          </button>
        </div>
      </header>

      <main className={gridClass}>
        {!leftCollapsed && (
          <SolutionConfigurator
            layers={layers}
            layerSchemas={layerSchemas}
            selectedPoint={selectedPoint}
            solutionConfig={solutionConfig}
            onToggleLayer={handleToggleLayer}
            onZoomToLayer={async (layerId) => {
              await mapRef.current?.zoomToLayerExtent(layerId);
            }}
            onApplyFilter={async (layerId, whereClause) => {
              await handleApplyFilter(layerId, whereClause, true, false);
            }}
            onRunBuffer={async (radiusMeters, targetLayerId) => {
              await handleRunBuffer(selectedPoint.lat, selectedPoint.lon, radiusMeters, targetLayerId, true);
            }}
            onExportConfig={(name) => {
              handleExportConfig(name, 'manual-configurator');
            }}
          />
        )}

        <ArcGISMapViewer
          ref={mapRef}
          layers={layers}
          selectedPoint={selectedPoint}
          bufferResult={bufferResult}
          basemapId={basemapId}
          clusteringEnabled={clusteringEnabled}
          onSelectPoint={(pt) => {
            selectedPointRef.current = pt;
            setSelectedPoint(pt);
          }}
          onUpdateLayerMeta={handleUpdateLayerMeta}
          onLayerFieldsLoaded={handleLayerFieldsLoaded}
          onMapReadyChange={setMapReady}
          onClearBuffer={() => {
            pushUndoSnapshot('Clear Buffer');
            mapRef.current?.clearSpatialBuffer();
            bufferResultRef.current = null;
            setBufferResult(null);
          }}
        />

        {!rightCollapsed && (
          <aside className="panel-column right" aria-label="AI Assistant and Validation Telemetry">
            <div className="tab-bar" role="tablist" aria-label="Inspector Tabs">
              <button
                type="button"
                role="tab"
                id="tab-assistant"
                aria-selected={activeRightTab === 'assistant'}
                aria-controls="panel-assistant"
                className="tab-btn"
                data-testid="tab-assistant"
                onClick={() => setActiveRightTab('assistant')}
              >
                AI Assistant
              </button>
              <button
                type="button"
                role="tab"
                id="tab-validation"
                aria-selected={activeRightTab === 'validation'}
                aria-controls="panel-validation"
                className="tab-btn"
                data-testid="tab-validation"
                onClick={() => setActiveRightTab('validation')}
              >
                Validation Dashboard
                {telemetryLog.length > 0 && <span className="count-chip">{telemetryLog.length}</span>}
              </button>
            </div>

            {activeRightTab === 'assistant' ? (
              <div
                role="tabpanel"
                id="panel-assistant"
                aria-labelledby="tab-assistant"
                style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}
              >
                <AIAssistantPanel
                  aiConfig={aiConfig}
                  webllmState={webllmState}
                  serverHealth={serverHealth}
                  layers={layers}
                  selectedPoint={selectedPoint}
                  telemetryLog={telemetryLog}
                  pendingBatch={pendingBatch}
                  dryRunMode={dryRunMode}
                  isRunning={isRunningAgent}
                  onToggleDryRun={setDryRunMode}
                  onApproveBatch={handleApproveBatch}
                  onDiscardBatch={handleDiscardBatch}
                  onChangeAIConfig={setAIConfig}
                  onLoadWebLLM={handleLoadWebLLM}
                  onUnloadWebLLM={handleUnloadWebLLM}
                  onSubmitPrompt={(p) => executePrompt(p)}
                />
              </div>
            ) : (
              <div
                role="tabpanel"
                id="panel-validation"
                aria-labelledby="tab-validation"
                style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}
              >
                <ValidationPanel
                  telemetryLog={telemetryLog}
                  isRunning={isRunningAgent}
                  onRunScenario={handleRunScenario}
                  onRunAllScenarios={handleRunAllScenarios}
                  onClearTelemetry={() => setTelemetryLog([])}
                />
              </div>
            )}
          </aside>
        )}
      </main>
    </div>
  );
}
