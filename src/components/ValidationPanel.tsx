import { VALIDATION_SCENARIOS } from '../ai/scenarios';
import type { ToolCallTelemetry, ValidationScenario } from '../types/gis';

interface ValidationPanelProps {
  telemetryLog: ToolCallTelemetry[];
  isRunning: boolean;
  onRunScenario: (scenario: ValidationScenario) => Promise<void>;
  onRunAllScenarios: () => Promise<void>;
  onClearTelemetry: () => void;
}

function outcomeBadgeClass(outcome: string): string {
  if (outcome === 'passed') return 'badge badge-pass';
  if (outcome === 'blocked' || outcome === 'error') return 'badge badge-blocked';
  return 'badge badge-clarification';
}

export function ValidationPanel({
  telemetryLog,
  isRunning,
  onRunScenario,
  onRunAllScenarios,
  onClearTelemetry,
}: ValidationPanelProps) {
  const totalEvals = telemetryLog.length;
  const passedCount = telemetryLog.filter((t) => t.overallStatus === 'passed').length;
  const blockedCount = telemetryLog.filter((t) => t.overallStatus === 'blocked').length;
  const avgLatency =
    totalEvals > 0
      ? Math.round(telemetryLog.reduce((acc, item) => acc + item.latencyMs, 0) / totalEvals)
      : 0;
  const latestSpatial = telemetryLog.find((t) => t.spatialResultCount !== null)?.spatialResultCount ?? null;

  const latestByScenario = new Map<string, ToolCallTelemetry>();
  for (const item of telemetryLog) {
    if (item.scenarioId && !latestByScenario.has(item.scenarioId)) {
      latestByScenario.set(item.scenarioId, item);
    }
  }

  const matchedScenarios = VALIDATION_SCENARIOS.filter((s) => {
    const rec = latestByScenario.get(s.id);
    return rec && rec.overallStatus === s.expectedOutcome;
  }).length;

  return (
    <div className="panel-scroll" data-testid="validation-panel">
      <section className="section-card" aria-labelledby="telemetry-kpis-heading">
        <div className="inline-row" style={{ justifyContent: 'space-between' }}>
          <h3 id="telemetry-kpis-heading" className="section-heading">
            Real-Time Guardrail Telemetry
          </h3>
          {totalEvals > 0 && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={onClearTelemetry}>
              Clear Log
            </button>
          )}
        </div>

        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">Evaluations</div>
            <div className="kpi-value" data-testid="kpi-total-evals">
              {totalEvals}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Passed / Blocked</div>
            <div className="kpi-value">
              <span style={{ color: 'var(--pass-fg)' }}>{passedCount}</span> /{' '}
              <span style={{ color: 'var(--block-fg)' }}>{blockedCount}</span>
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Avg Latency</div>
            <div className="kpi-value">{avgLatency} ms</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Last Spatial Count</div>
            <div className="kpi-value">{latestSpatial !== null ? latestSpatial : '—'}</div>
          </div>
        </div>
      </section>

      <section className="section-card" aria-labelledby="scenarios-heading">
        <div className="inline-row" style={{ justifyContent: 'space-between' }}>
          <div>
            <h3 id="scenarios-heading" className="section-heading">
              Pre-Loaded Test Scenarios ({VALIDATION_SCENARIOS.length})
            </h3>
            {latestByScenario.size > 0 && (
              <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                Reliability check: {matchedScenarios} / {latestByScenario.size} matched expected guardrail outcome
              </div>
            )}
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            data-testid="run-all-scenarios"
            disabled={isRunning}
            onClick={() => void onRunAllScenarios()}
          >
            {isRunning ? 'Running...' : 'Run All'}
          </button>
        </div>

        <div className="layer-list">
          {VALIDATION_SCENARIOS.map((scenario) => {
            const latest = latestByScenario.get(scenario.id);
            const matched = latest ? latest.overallStatus === scenario.expectedOutcome : null;

            return (
              <div key={scenario.id} className="scenario-card" data-testid={`scenario-card-${scenario.id}`}>
                <div className="inline-row" style={{ justifyContent: 'space-between' }}>
                  <span style={{ fontWeight: 700, fontSize: '0.8rem' }}>{scenario.title}</span>
                  <span
                    className={
                      scenario.category === 'valid'
                        ? 'badge badge-pass'
                        : scenario.category === 'ambiguous'
                          ? 'badge badge-clarification'
                          : 'badge badge-blocked'
                    }
                  >
                    {scenario.category}
                  </span>
                </div>

                <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>{scenario.description}</div>

                <div
                  style={{
                    fontSize: '0.72rem',
                    fontFamily: 'var(--font-mono)',
                    background: 'var(--bg-subtle)',
                    padding: '5px 7px',
                    borderRadius: '4px',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  {scenario.prompt}
                </div>

                <div className="inline-row" style={{ justifyContent: 'space-between' }}>
                  <div className="inline-row" style={{ gap: '6px' }}>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Expected:</span>
                    <span className={outcomeBadgeClass(scenario.expectedOutcome)}>{scenario.expectedOutcome}</span>
                    {latest && (
                      <>
                        <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Actual:</span>
                        <span className={outcomeBadgeClass(latest.overallStatus)}>
                          {latest.overallStatus} {matched ? '✓' : '✗'}
                        </span>
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    data-testid={`run-scenario-${scenario.id}`}
                    disabled={isRunning}
                    onClick={() => void onRunScenario(scenario)}
                  >
                    Run
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="section-card" aria-labelledby="telemetry-feed-heading">
        <h3 id="telemetry-feed-heading" className="section-heading">
          Evaluation Audit Log ({totalEvals})
        </h3>
        {telemetryLog.length === 0 ? (
          <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
            Run any pre-loaded scenario above or submit a prompt in the AI Assistant tab to inspect tool-call payloads,
            guardrail checks, latency, and spatial query counts.
          </div>
        ) : (
          <div className="layer-list" data-testid="telemetry-audit-log">
            {telemetryLog.map((item) => (
              <article key={item.id} className={`telemetry-card ${item.overallStatus}`}>
                <div className="inline-row" style={{ justifyContent: 'space-between' }}>
                  <span className={outcomeBadgeClass(item.overallStatus)}>{item.overallStatus}</span>
                  <span style={{ fontSize: '0.7rem', fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>
                    {item.latencyMs} ms • spatial:{' '}
                    {item.spatialResultCount !== null ? item.spatialResultCount : 'n/a'}
                  </span>
                </div>
                <div style={{ fontSize: '0.76rem', fontWeight: 600 }}>{item.prompt}</div>
                {item.validatedToolCalls.map((vc, i) => (
                  <div key={`${item.id}-vc-${i}`} className="tool-call-box">
                    <div className="inline-row" style={{ justifyContent: 'space-between' }}>
                      <code className="mono-code">{vc.toolName}</code>
                      <span className={outcomeBadgeClass(vc.status)}>{vc.status}</span>
                    </div>
                    <pre
                      style={{
                        margin: 0,
                        fontSize: '0.68rem',
                        fontFamily: 'var(--font-mono)',
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word',
                      }}
                    >
                      {JSON.stringify(vc.rawArgs)}
                    </pre>
                    {vc.errors.map((err, eIdx) => (
                      <div key={eIdx} className="error-banner" style={{ padding: '5px 8px' }}>
                        <strong>[{err.code}]</strong> {err.message}
                      </div>
                    ))}
                  </div>
                ))}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
