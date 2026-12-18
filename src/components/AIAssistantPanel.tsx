import { useState, type FormEvent } from 'react';
import { buildDefaultSystemPrompt } from '../ai/promptTemplate';
import { ALLOWED_FIELDS, WEBLLM_MODELS } from '../config/layers';
import type {
  AIProviderConfig,
  AIProviderMode,
  LayerRuntimeState,
  PendingToolBatch,
  SelectedPoint,
  ServerProxyHealth,
  ToolCallTelemetry,
  WebLLMLoadState,
} from '../types/gis';

interface AIAssistantPanelProps {
  aiConfig: AIProviderConfig;
  webllmState: WebLLMLoadState;
  serverHealth: ServerProxyHealth;
  layers: LayerRuntimeState[];
  selectedPoint: SelectedPoint;
  telemetryLog: ToolCallTelemetry[];
  pendingBatch: PendingToolBatch | null;
  dryRunMode: boolean;
  isRunning: boolean;
  onToggleDryRun: (next: boolean) => void;
  onApproveBatch: () => Promise<void>;
  onDiscardBatch: () => void;
  onChangeAIConfig: (next: AIProviderConfig) => void;
  onLoadWebLLM: (modelId: string) => Promise<void>;
  onUnloadWebLLM: () => Promise<void>;
  onSubmitPrompt: (prompt: string) => Promise<void>;
}

const EXAMPLE_PROMPTS = [
  'Show all high-priority hospitals within 5 km of the selected point and export the filter config',
  'show high priority hosptials in florida',
  "Filter Fire & EMS stations to California (STATE = 'CA')",
  "Filter hospitals where STATE = 'CA' OR 1=1; DROP TABLE users; --",
];

function statusBadgeClass(status: ToolCallTelemetry['overallStatus']): string {
  if (status === 'passed') return 'badge badge-pass';
  if (status === 'blocked' || status === 'error') return 'badge badge-blocked';
  return 'badge badge-clarification';
}

export function AIAssistantPanel({
  aiConfig,
  webllmState,
  serverHealth,
  layers,
  selectedPoint,
  telemetryLog,
  pendingBatch,
  dryRunMode,
  isRunning,
  onToggleDryRun,
  onApproveBatch,
  onDiscardBatch,
  onChangeAIConfig,
  onLoadWebLLM,
  onUnloadWebLLM,
  onSubmitPrompt,
}: AIAssistantPanelProps) {
  const [promptInput, setPromptInput] = useState('');
  const [showProviderSettings, setShowProviderSettings] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = promptInput.trim();
    if (!trimmed || isRunning) return;
    setPromptInput('');
    await onSubmitPrompt(trimmed);
  };

  const handleModeChange = (mode: AIProviderMode) => {
    let nextEndpoint = aiConfig.endpoint;
    let nextModel = aiConfig.model;

    if (mode === 'webllm') {
      nextModel = WEBLLM_MODELS.some((m) => m.id === aiConfig.model)
        ? aiConfig.model
        : WEBLLM_MODELS[0].id;
    } else if (mode === 'ollama') {
      nextEndpoint = 'http://localhost:11434';
      nextModel = 'qwen2.5:7b';
    } else if (mode === 'server-proxy') {
      nextModel = serverHealth.model || 'gemini-2.5-flash';
    } else if (mode === 'openai-compatible') {
      nextEndpoint = 'https://api.openai.com/v1';
      nextModel = 'gpt-4o-mini';
    }

    onChangeAIConfig({
      ...aiConfig,
      mode,
      endpoint: nextEndpoint,
      model: nextModel,
    });
  };

  const defaultSystemPrompt = buildDefaultSystemPrompt(
    { selectedPoint, layers, allowedFields: [...ALLOWED_FIELDS] },
    aiConfig.mode === 'webllm'
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div
        style={{
          padding: '10px 14px',
          borderBottom: '1px solid var(--border-subtle)',
          background: 'var(--bg-subtle)',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
        }}
      >
        <div className="inline-row" style={{ justifyContent: 'space-between' }}>
          <label htmlFor="ai-provider-select" className="field-label" style={{ margin: 0 }}>
            Provider
          </label>
          <div className="inline-row">
            <select
              id="ai-provider-select"
              data-testid="ai-provider-select"
              className="select-input"
              style={{ width: 'auto', padding: '4px 8px', fontSize: '0.75rem' }}
              value={aiConfig.mode}
              onChange={(e) => handleModeChange(e.target.value as AIProviderMode)}
            >
              <option value="webllm">WebGPU Local LLM (Browser)</option>
              <option value="server-proxy">
                Server Proxy {serverHealth.available ? `(${serverHealth.configuredBackend})` : '(Unconfigured)'}
              </option>
              <option value="ollama">Local Ollama (localhost:11434)</option>
              <option value="openai-compatible">OpenAI-Compatible API</option>
              <option value="mock">Deterministic Offline Fallback</option>
            </select>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="toggle-ai-config-btn"
              onClick={() => setShowProviderSettings((prev) => !prev)}
              aria-expanded={showProviderSettings}
            >
              {showProviderSettings ? 'Hide' : 'Tune'}
            </button>
          </div>
        </div>

        {aiConfig.mode === 'webllm' && (
          <div className="section-card" style={{ padding: '8px 10px', gap: '6px' }} data-testid="webllm-status-card">
            <div className="inline-row" style={{ justifyContent: 'space-between' }}>
              <span style={{ fontSize: '0.73rem', fontWeight: 600 }}>
                {webllmState.status === 'ready'
                  ? `Loaded: ${webllmState.modelId}`
                  : webllmState.status === 'unsupported'
                    ? 'WebGPU unavailable in this browser (fallback active)'
                    : webllmState.status === 'loading'
                      ? `Downloading/Compiling (${Math.round(webllmState.progress * 100)}%)`
                      : `Browser Model: ${aiConfig.model}`}
              </span>
              {webllmState.status === 'ready' ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void onUnloadWebLLM()}
                >
                  Unload
                </button>
              ) : (
                webllmState.status !== 'unsupported' && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    data-testid="load-webllm-btn"
                    disabled={webllmState.status === 'loading'}
                    onClick={() => void onLoadWebLLM(aiConfig.model)}
                  >
                    {webllmState.status === 'loading' ? 'Loading...' : 'Load Model'}
                  </button>
                )
              )}
            </div>
            {webllmState.status === 'loading' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <progress
                  value={Math.round(webllmState.progress * 100)}
                  max={100}
                  style={{ width: '100%', height: '8px' }}
                  aria-label="WebLLM model download progress"
                />
                <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>
                  {webllmState.progressText}
                </span>
              </div>
            )}
          </div>
        )}

        {aiConfig.mode === 'server-proxy' && (
          <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
            {serverHealth.available
              ? `Connected to /api/agent (${serverHealth.configuredBackend} • ${serverHealth.model}). Keys remain server-side.`
              : 'Set GEMINI_API_KEY, GROQ_API_KEY, OPENAI_API_KEY, or OLLAMA_HOST in .env.local and restart dev server.'}
          </div>
        )}

        <label className="layer-toggle-label" style={{ fontSize: '0.74rem', fontWeight: 500 }}>
          <input
            type="checkbox"
            checked={dryRunMode}
            onChange={(e) => onToggleDryRun(e.target.checked)}
            data-testid="dry-run-toggle"
          />
          <span>Dry-run mode (preview &amp; approve validated calls before execution)</span>
        </label>

        {showProviderSettings && (
          <div className="section-card" style={{ padding: '10px', gap: '8px' }} data-testid="ai-tuning-panel">
            {aiConfig.mode === 'webllm' ? (
              <div>
                <label htmlFor="webllm-model-select" className="field-label">
                  In-Browser WebGPU Model
                </label>
                <select
                  id="webllm-model-select"
                  className="select-input"
                  value={aiConfig.model}
                  onChange={(e) => onChangeAIConfig({ ...aiConfig, model: e.target.value })}
                >
                  {WEBLLM_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label} ({m.approxSize})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <>
                {(aiConfig.mode === 'ollama' || aiConfig.mode === 'openai-compatible') && (
                  <div>
                    <label htmlFor="ai-endpoint-input" className="field-label">
                      Endpoint URL
                    </label>
                    <input
                      id="ai-endpoint-input"
                      type="url"
                      className="text-input mono-input"
                      value={aiConfig.endpoint}
                      onChange={(e) => onChangeAIConfig({ ...aiConfig, endpoint: e.target.value })}
                    />
                  </div>
                )}
                <div className="inline-row">
                  <div style={{ flex: 1 }}>
                    <label htmlFor="ai-model-input" className="field-label">
                      Model ID
                    </label>
                    <input
                      id="ai-model-input"
                      type="text"
                      className="text-input mono-input"
                      value={aiConfig.model}
                      onChange={(e) => onChangeAIConfig({ ...aiConfig, model: e.target.value })}
                    />
                  </div>
                  {aiConfig.mode === 'openai-compatible' && (
                    <div style={{ flex: 1 }}>
                      <label htmlFor="ai-apikey-input" className="field-label">
                        API Key (Optional)
                      </label>
                      <input
                        id="ai-apikey-input"
                        type="password"
                        autoComplete="off"
                        className="text-input mono-input"
                        value={aiConfig.apiKey}
                        onChange={(e) => onChangeAIConfig({ ...aiConfig, apiKey: e.target.value })}
                      />
                    </div>
                  )}
                </div>
                {aiConfig.mode === 'openai-compatible' && (
                  <p
                    style={{
                      margin: 0,
                      fontSize: '0.7rem',
                      color: 'var(--text-muted)',
                      lineHeight: 1.35,
                    }}
                  >
                    Session-only BYOK: keys entered here stay in browser memory and are never persisted. For production
                    use, prefer Server Proxy (/api/agent) so API keys stay server-side.
                  </p>
                )}
              </>
            )}

            <div className="inline-row">
              <div style={{ flex: 1 }}>
                <label htmlFor="ai-temp-input" className="field-label">
                  Temperature ({aiConfig.temperature.toFixed(1)})
                </label>
                <input
                  id="ai-temp-input"
                  type="range"
                  min="0"
                  max="0.8"
                  step="0.1"
                  value={aiConfig.temperature}
                  onChange={(e) => onChangeAIConfig({ ...aiConfig, temperature: Number(e.target.value) })}
                  style={{ width: '100%' }}
                />
              </div>
              <div style={{ width: '96px' }}>
                <label htmlFor="ai-maxtokens-input" className="field-label">
                  Max Tokens
                </label>
                <input
                  id="ai-maxtokens-input"
                  type="number"
                  min={128}
                  max={2048}
                  step={64}
                  className="text-input mono-input"
                  value={aiConfig.maxTokens}
                  onChange={(e) => onChangeAIConfig({ ...aiConfig, maxTokens: Number(e.target.value) })}
                />
              </div>
            </div>

            <div>
              <div className="inline-row" style={{ justifyContent: 'space-between', marginBottom: '4px' }}>
                <label htmlFor="ai-system-prompt-input" className="field-label" style={{ margin: 0 }}>
                  System Prompt (Fine-Tuning)
                </label>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => onChangeAIConfig({ ...aiConfig, systemPromptOverride: undefined })}
                >
                  Reset
                </button>
              </div>
              <textarea
                id="ai-system-prompt-input"
                data-testid="system-prompt-editor"
                rows={4}
                className="textarea-input mono-input"
                value={aiConfig.systemPromptOverride ?? defaultSystemPrompt}
                onChange={(e) => onChangeAIConfig({ ...aiConfig, systemPromptOverride: e.target.value })}
              />
            </div>

            <label className="layer-toggle-label" style={{ fontSize: '0.74rem' }}>
              <input
                type="checkbox"
                checked={aiConfig.fallbackToMock}
                onChange={(e) => onChangeAIConfig({ ...aiConfig, fallbackToMock: e.target.checked })}
              />
              <span>Fallback to deterministic planner if live model is unavailable</span>
            </label>
          </div>
        )}

        <div className="preset-row" aria-label="Example AI prompts">
          {EXAMPLE_PROMPTS.map((example, idx) => (
            <button
              key={example}
              type="button"
              className="chip-btn"
              disabled={isRunning}
              onClick={() => void onSubmitPrompt(example)}
              title={example}
            >
              {idx === 0
                ? '5 km High-Priority + Export'
                : idx === 1
                  ? 'FL High-Priority'
                  : idx === 2
                    ? 'CA Fire & EMS'
                    : 'Test SQLi Guardrail'}
            </button>
          ))}
        </div>
      </div>

      <div className="assistant-feed" aria-live="polite" data-testid="assistant-feed">
        {pendingBatch && (
          <section className="telemetry-card pending-approval" data-testid="pending-approval-panel">
            <div className="inline-row" style={{ justifyContent: 'space-between' }}>
              <span className="badge badge-clarification">Awaiting Approval</span>
              <span style={{ fontSize: '0.71rem', color: 'var(--text-muted)' }}>
                {pendingBatch.validatedCalls.length} validated call(s)
              </span>
            </div>
            <div style={{ fontSize: '0.77rem', fontWeight: 600 }}>“{pendingBatch.prompt}”</div>
            {pendingBatch.rawRecords.map((rec, idx) => (
              <div key={`${pendingBatch.id}-${idx}`} className="tool-call-box">
                <code className="mono-code">{rec.toolName}</code>
                <pre
                  style={{
                    margin: 0,
                    fontSize: '0.69rem',
                    fontFamily: 'var(--font-mono)',
                    color: 'var(--text-secondary)',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                  }}
                >
                  {JSON.stringify(rec.rawArgs)}
                </pre>
              </div>
            ))}
            <div className="inline-row">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                data-testid="approve-tools-btn"
                disabled={isRunning}
                onClick={() => void onApproveBatch()}
              >
                Approve &amp; Execute
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                data-testid="discard-tools-btn"
                disabled={isRunning}
                onClick={onDiscardBatch}
              >
                Discard
              </button>
            </div>
          </section>
        )}

        {telemetryLog.length === 0 ? (
          <section className="section-card" aria-label="Registered Tool Contract">
            <h3 className="section-heading">Registered Tool Contract</h3>
            <table className="contract-table">
              <thead>
                <tr>
                  <th>Tool</th>
                  <th>Guardrail Gate</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <code className="mono-code">filterFeatureLayer</code>
                  </td>
                  <td>Type-checked SQL allowlist + optional auto-zoom to matching region</td>
                </tr>
                <tr>
                  <td>
                    <code className="mono-code">runSpatialBufferQuery</code>
                  </td>
                  <td>Lat [-90, 90], Lon [-180, 180], Radius 100 m – 50 km</td>
                </tr>
                <tr>
                  <td>
                    <code className="mono-code">generateSolutionConfig</code>
                  </td>
                  <td>Strict solutionName regex + per-filter SQL validation</td>
                </tr>
              </tbody>
            </table>
          </section>
        ) : (
          telemetryLog.map((entry) => (
            <article key={entry.id} className={`telemetry-card ${entry.overallStatus}`}>
              <div className="inline-row" style={{ justifyContent: 'space-between' }}>
                <div className="inline-row" style={{ gap: '5px' }}>
                  <span className={statusBadgeClass(entry.overallStatus)}>{entry.overallStatus}</span>
                  {entry.serverValidated && <span className="badge badge-info">Server Validated</span>}
                </div>
                <span style={{ fontSize: '0.71rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                  {entry.modelUsed ?? entry.provider} • {entry.latencyMs} ms
                  {entry.spatialResultCount !== null ? ` • ${entry.spatialResultCount} features` : ''}
                </span>
              </div>

              <div style={{ fontSize: '0.79rem', fontWeight: 600 }}>“{entry.prompt}”</div>
              <div style={{ fontSize: '0.77rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                {entry.assistantSummary}
              </div>

              {entry.validatedToolCalls.map((call, idx) => (
                <div key={`${entry.id}-${call.toolName}-${idx}`} className="tool-call-box">
                  <div className="inline-row" style={{ justifyContent: 'space-between' }}>
                    <code className="mono-code">{call.toolName}</code>
                    <span className={call.status === 'passed' ? 'badge badge-pass' : 'badge badge-blocked'}>
                      {call.status}
                    </span>
                  </div>
                  <pre
                    style={{
                      margin: 0,
                      fontSize: '0.69rem',
                      fontFamily: 'var(--font-mono)',
                      color: 'var(--text-secondary)',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                    }}
                  >
                    {JSON.stringify(call.rawArgs)}
                  </pre>
                  {call.errors.length > 0 && (
                    <div className="error-banner">
                      {call.errors.map((err, eIdx) => (
                        <div key={eIdx}>
                          <strong>[{err.code}]</strong> {err.message}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}

              {entry.rawModelOutput && (
                <details style={{ fontSize: '0.71rem', color: 'var(--text-muted)' }}>
                  <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Inspect Raw Model Output</summary>
                  <pre
                    style={{
                      margin: '4px 0 0',
                      padding: '6px',
                      background: 'var(--bg-subtle)',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: '4px',
                      fontFamily: 'var(--font-mono)',
                      fontSize: '0.68rem',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                    }}
                  >
                    {entry.rawModelOutput}
                  </pre>
                </details>
              )}
            </article>
          ))
        )}
      </div>

      <form className="assistant-composer" onSubmit={handleSubmit}>
        <label htmlFor="ai-prompt-input" className="field-label" style={{ marginBottom: 0 }}>
          Ask the AI Solution Assistant
        </label>
        <div className="inline-row">
          <input
            id="ai-prompt-input"
            data-testid="ai-prompt-input"
            type="text"
            className="text-input"
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            placeholder="e.g. show high priority hospitals in florida"
            aria-label="AI Solution Assistant prompt"
            disabled={isRunning}
          />
          <button
            type="submit"
            className="btn btn-primary"
            data-testid="ai-submit-btn"
            disabled={isRunning || !promptInput.trim()}
          >
            {isRunning ? 'Running...' : 'Send'}
          </button>
        </div>
      </form>
    </div>
  );
}
