import { useState, type FormEvent } from 'react';
import { validateWhereClause } from '../ai/validator';
import { DEFAULT_FIELD_TYPES, FILTER_PRESETS, SPATIAL_BOUNDS } from '../config/layers';
import type {
  LayerFieldSchema,
  LayerId,
  LayerMarkerStyle,
  LayerRuntimeState,
  SelectedPoint,
  SolutionConfigSnapshot,
  TargetLayerId,
} from '../types/gis';

interface SolutionConfiguratorProps {
  layers: LayerRuntimeState[];
  layerSchemas: Partial<Record<LayerId, LayerFieldSchema>>;
  selectedPoint: SelectedPoint;
  solutionConfig: SolutionConfigSnapshot | null;
  onToggleLayer: (layerId: LayerId, visible: boolean) => void;
  onZoomToLayer: (layerId: LayerId) => Promise<void>;
  onApplyFilter: (layerId: LayerId, whereClause: string) => Promise<void>;
  onRunBuffer: (radiusMeters: number, targetLayerId: TargetLayerId) => Promise<void>;
  onExportConfig: (solutionName: string) => void;
}

function LayerShapeGlyph({ style, color }: { style: LayerMarkerStyle; color: string }) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" style={{ flexShrink: 0 }}>
      {style === 'square' && <rect x="1.5" y="1.5" width="9" height="9" rx="1" fill={color} stroke="#ffffff" strokeWidth="1" />}
      {style === 'triangle' && <polygon points="6,1 11,11 1,11" fill={color} stroke="#ffffff" strokeWidth="1" />}
      {style === 'diamond' && <polygon points="6,1 11,6 6,11 1,6" fill={color} stroke="#ffffff" strokeWidth="1" />}
    </svg>
  );
}

export function SolutionConfigurator({
  layers,
  layerSchemas,
  selectedPoint,
  solutionConfig,
  onToggleLayer,
  onZoomToLayer,
  onApplyFilter,
  onRunBuffer,
  onExportConfig,
}: SolutionConfiguratorProps) {
  const [selectedLayerId, setSelectedLayerId] = useState<LayerId>('hospitals');
  const [whereInput, setWhereInput] = useState<string>('1=1');
  const [filterError, setFilterError] = useState<string | null>(null);
  const [radiusMeters, setRadiusMeters] = useState<number>(5000);
  const [bufferError, setBufferError] = useState<string | null>(null);
  const [solutionName, setSolutionName] = useState<string>('Emergency Response Config');
  const [copied, setCopied] = useState(false);

  const handleLayerSelect = (nextId: LayerId) => {
    setSelectedLayerId(nextId);
    const layer = layers.find((l) => l.id === nextId);
    setWhereInput(layer?.definitionExpression || '1=1');
    setFilterError(null);
  };

  const applyValidatedFilter = async (clause: string) => {
    const schema = layerSchemas[selectedLayerId] ?? DEFAULT_FIELD_TYPES;
    const errors = validateWhereClause(clause, 'whereClause', schema);
    if (errors.length > 0) {
      setFilterError(`[${errors[0].code}] ${errors[0].message}`);
      return;
    }
    setFilterError(null);
    await onApplyFilter(selectedLayerId, clause.trim());
  };

  const handleFilterSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await applyValidatedFilter(whereInput);
  };

  const handleBufferSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (
      !Number.isFinite(radiusMeters) ||
      radiusMeters < SPATIAL_BOUNDS.minRadiusMeters ||
      radiusMeters > SPATIAL_BOUNDS.maxRadiusMeters
    ) {
      setBufferError(
        `Radius must be between ${SPATIAL_BOUNDS.minRadiusMeters} m and ${SPATIAL_BOUNDS.maxRadiusMeters} m.`
      );
      return;
    }
    setBufferError(null);
    await onRunBuffer(radiusMeters, 'all');
  };

  const serializedConfig = solutionConfig ? JSON.stringify(solutionConfig, null, 2) : '';

  const handleCopyJson = async () => {
    if (!serializedConfig || !navigator.clipboard) return;
    await navigator.clipboard.writeText(serializedConfig);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownloadJson = () => {
    if (!serializedConfig) return;
    const blob = new Blob([serializedConfig], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${solutionName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'solution-config'}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <aside className="panel-column" aria-label="Solution Configurator">
      <div className="panel-header">
        <h2 className="panel-title">Solution Configurator</h2>
        <span className="badge badge-info">USGS REST</span>
      </div>

      <div className="panel-scroll">
        <details open className="accordion-section">
          <summary className="accordion-summary">Operational Layers</summary>
          <div className="accordion-body">
            <div className="layer-list">
              {layers.map((layer) => (
                <div key={layer.id} className="layer-item">
                  <label className="layer-toggle-label">
                    <input
                      type="checkbox"
                      checked={layer.visible}
                      onChange={(e) => onToggleLayer(layer.id, e.target.checked)}
                      aria-label={`Toggle ${layer.title}`}
                      data-testid={`layer-toggle-${layer.id}`}
                    />
                    <LayerShapeGlyph style={layer.markerStyle} color={layer.color} />
                    <span>{layer.title}</span>
                  </label>
                  <div className="layer-meta">
                    <div className="inline-row" style={{ gap: '5px', minWidth: 0 }}>
                      <span
                        className="count-chip"
                        title="Features inside current map viewport / total matching in US"
                      >
                        {layer.status === 'loading'
                          ? '...'
                          : `${layer.viewportCount !== null ? `${layer.viewportCount.toLocaleString()} view` : '—'} / ${
                              layer.featureCount !== null ? layer.featureCount.toLocaleString() : '—'
                            }`}
                      </span>
                      {layer.definitionExpression !== '1=1' && (
                        <span className="filter-tag" title={layer.definitionExpression}>
                          {layer.definitionExpression}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void onZoomToLayer(layer.id)}
                      aria-label={`Zoom to ${layer.title}`}
                      title="Zoom to filtered layer extent"
                    >
                      Zoom
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </details>

        <details open className="accordion-section">
          <summary className="accordion-summary">Attribute Filter (SQL)</summary>
          <div className="accordion-body">
            <form onSubmit={handleFilterSubmit} className="layer-list">
              <div>
                <label htmlFor="config-layer-select" className="field-label">
                  Target Layer
                </label>
                <select
                  id="config-layer-select"
                  className="select-input"
                  value={selectedLayerId}
                  onChange={(e) => handleLayerSelect(e.target.value as LayerId)}
                >
                  {layers.map((layer) => (
                    <option key={layer.id} value={layer.id}>
                      {layer.title}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <span className="field-label">Quick Presets</span>
                <div className="preset-row">
                  {FILTER_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className="chip-btn"
                      data-testid={`preset-${preset.id}`}
                      onClick={() => {
                        setWhereInput(preset.whereClause);
                        void applyValidatedFilter(preset.whereClause);
                      }}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="where-clause-input" className="field-label">
                  SQL WHERE Expression
                </label>
                <div className="inline-row">
                  <input
                    id="where-clause-input"
                    type="text"
                    className="text-input mono-input"
                    value={whereInput}
                    onChange={(e) => setWhereInput(e.target.value)}
                    placeholder="STATE = 'CA'"
                  />
                  <button type="submit" className="btn btn-primary" data-testid="apply-filter-btn">
                    Apply
                  </button>
                </div>
              </div>

              {filterError && (
                <div className="error-banner" role="alert">
                  {filterError}
                </div>
              )}
            </form>
          </div>
        </details>

        <details open className="accordion-section">
          <summary className="accordion-summary">Spatial Buffer Query</summary>
          <div className="accordion-body">
            <form onSubmit={handleBufferSubmit} className="layer-list">
              <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                Center:{' '}
                <code className="mono-code">
                  {selectedPoint.lat.toFixed(4)}, {selectedPoint.lon.toFixed(4)}
                </code>
              </div>
              <div>
                <label htmlFor="buffer-radius-input" className="field-label">
                  Radius (meters, 100 – 50,000)
                </label>
                <div className="inline-row">
                  <input
                    id="buffer-radius-input"
                    type="number"
                    min={SPATIAL_BOUNDS.minRadiusMeters}
                    max={SPATIAL_BOUNDS.maxRadiusMeters}
                    step={100}
                    className="text-input mono-input"
                    value={radiusMeters}
                    onChange={(e) => setRadiusMeters(Number(e.target.value))}
                  />
                  <button type="submit" className="btn btn-primary" data-testid="run-buffer-btn">
                    Query
                  </button>
                </div>
              </div>
              {bufferError && (
                <div className="error-banner" role="alert">
                  {bufferError}
                </div>
              )}
            </form>
          </div>
        </details>

        <details open className="accordion-section">
          <summary className="accordion-summary">Solution Deployment Snapshot</summary>
          <div className="accordion-body">
            <div>
              <label htmlFor="solution-name-input" className="field-label">
                Solution Name
              </label>
              <div className="inline-row">
                <input
                  id="solution-name-input"
                  type="text"
                  className="text-input"
                  value={solutionName}
                  onChange={(e) => setSolutionName(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  data-testid="export-config-btn"
                  onClick={() => onExportConfig(solutionName.trim() || 'Emergency Response Config')}
                >
                  Export
                </button>
              </div>
            </div>

            {solutionConfig && (
              <>
                <div className="inline-row">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={handleCopyJson}>
                    {copied ? 'Copied!' : 'Copy JSON'}
                  </button>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={handleDownloadJson}>
                    Download .json
                  </button>
                </div>
                <pre className="code-preview" data-testid="solution-config-preview" aria-label="Exported solution JSON">
                  {serializedConfig}
                </pre>
              </>
            )}
          </div>
        </details>
      </div>
    </aside>
  );
}
