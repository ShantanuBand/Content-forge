import { useEffect, useState, useCallback } from "react";
import { api } from "../services/api";
import { RefreshIcon, ShieldCheckIcon } from "../components/Icons";

const RANGES = [
  { key: "1w", label: "1W" },
  { key: "1m", label: "1M" },
  { key: "3m", label: "3M" },
  { key: "1y", label: "1Y" },
  { key: "all", label: "ALL" }
];

export default function AnalyticsPage() {
  const [data, setData] = useState(null);
  const [range, setRange] = useState("all");
  const [zoom, setZoom] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadAnalytics = useCallback(async (selectedRange) => {
    try {
      setLoading(true);
      const res = await api.get("/analytics", { params: { range: selectedRange } });
      setData(res.data);
      setError("");
    } catch (err) {
      setError(err.response?.data?.message || "Failed to load analytics");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAnalytics(range);
  }, [range, loadAnalytics]);

  if (loading && !data) {
    return (
      <div className="workspace-page">
        <p className="muted-empty">Loading AI telemetry...</p>
      </div>
    );
  }
  if (error) {
    return (
      <div className="workspace-page">
        <div className="alert-banner error-banner">{error}</div>
      </div>
    );
  }

  const summary = data?.summary || {};
  const providers = data?.providers || [];
  const stages = data?.stages || [];
  const health = data?.providerHealth || {};
  const counts = data?.counts || {};

  const totalReqs = summary.totalRequests || 0;
  const successRate =
    totalReqs > 0 ? Math.round(((summary.successfulRequests || 0) / totalReqs) * 100) : 100;

  const ribbonPath = (x1, y1, x2, y2) => {
    const cx = (x1 + x2) / 2;
    return `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`;
  };

  // Top 3 providers & top 3 stages for the Sankey flow visualization
  const providerNodes = providers.slice(0, 3);
  const stageNodes = stages.slice(0, 3);

  return (
    <div className="workspace-page">
      <div className="orion-pipeline-shell" style={{ marginBottom: "28px" }}>
        {/* Left Sidebar: General Statistics (matching reference screenshot) */}
        <aside className="orion-left-rail">
          <div className="orion-rail-heading">General statistics</div>

          <div className="orion-stat-card">
            <div className="ring-gauge-wrap">
              <svg viewBox="0 0 80 80" className="ring-svg">
                <circle cx="40" cy="40" r="32" className="ring-track" />
                <circle
                  cx="40"
                  cy="40"
                  r="32"
                  className="ring-progress"
                  strokeDasharray={`${(successRate / 100) * 201} 201`}
                />
              </svg>
              <span className="ring-center-val">{successRate}%</span>
            </div>
            <div className="orion-stat-meta">
              <span className="orion-stat-label">Success rate</span>
              <strong className="orion-stat-num">{totalReqs} requests</strong>
              <span className="orion-stat-delta">
                ▲ {summary.successfulRequests ?? 0} ok · {summary.failedRequests ?? 0} fail
              </span>
            </div>
          </div>

          <div className="orion-stat-card orion-metrics-stack">
            <svg viewBox="0 0 200 60" className="sparkline-svg" preserveAspectRatio="none">
              <defs>
                <clipPath id="an-spark-clip">
                  <rect x="0" y="0" width="200" height="60" />
                </clipPath>
              </defs>
              <g clipPath="url(#an-spark-clip)">
                <g className="spark-updown-primary">
                  <g className="spark-cycle-primary">
                    <path
                      d="M 0 38 C 25 8, 50 8, 75 30 C 100 50, 125 50, 150 26 C 175 6, 188 20, 200 38 C 225 8, 250 8, 275 30 C 300 50, 325 50, 350 26 C 375 6, 388 20, 400 38"
                      className="spark-line-primary"
                    />
                  </g>
                </g>
                <g className="spark-updown-secondary">
                  <g className="spark-cycle-secondary">
                    <path
                      d="M 0 22 C 28 50, 56 48, 84 22 C 112 6, 144 12, 172 38 C 186 48, 194 36, 200 22 C 228 50, 256 48, 284 22 C 312 6, 344 12, 372 38 C 386 48, 394 36, 400 22"
                      className="spark-line-secondary"
                    />
                  </g>
                </g>
              </g>
            </svg>

            <div className="orion-stat-label">Tokens & Est. Cost</div>
            <div className="orion-stat-big">
              {(summary.totalTokens ?? 0).toLocaleString()} tok
            </div>
            <div className="orion-stat-sub">
              Est. Cost: <strong>${(summary.estimatedCostUsd ?? 0).toFixed(5)}</strong> · Avg{" "}
              {summary.avgResponseTimeMs ?? 0}ms
            </div>

            <div className="mini-bars-list">
              {(providers.length > 0 ? providers.slice(0, 3) : [{ provider: "No calls yet", requests: 0 }]).map(
                (p) => (
                  <div key={p.provider} className="mini-bar-row">
                    <span style={{ textTransform: "capitalize" }}>{p.provider}</span>
                    <div className="mini-bar-track">
                      <div
                        className="mini-bar-fill fill-completed"
                        style={{
                          width: totalReqs > 0 ? `${Math.max(10, Math.round((p.requests / totalReqs) * 100))}%` : "8%"
                        }}
                      />
                    </div>
                  </div>
                )
              )}
            </div>

            <button type="button" className="secondary-btn" onClick={() => loadAnalytics(range)}>
              <RefreshIcon /> Refresh Metrics
            </button>
          </div>
        </aside>

        {/* Center-Right: Sankey Data Visualization */}
        <div className="orion-flow-stage">
        <div className="orion-flow-header-centered">
          <span className="orion-eyebrow">TIMELINE</span>
          <div className="orion-timeline-pills">
            {RANGES.map((r) => (
              <button
                key={r.key}
                type="button"
                className={`timeline-pill ${range === r.key ? "active" : ""}`}
                onClick={() => setRange(r.key)}
              >
                {r.label}
              </button>
            ))}
          </div>
          <h1 className="orion-watermark-title">Data visualisation</h1>
        </div>

          <div className="orion-canvas-scroll">
            <div
              className="orion-flow-canvas"
              style={{ transform: `scale(${zoom})`, transformOrigin: "top left" }}
            >
              <svg viewBox="0 0 1000 420" className="orion-ribbons-svg" preserveAspectRatio="none">
                <defs>
                  <linearGradient id="an-blue-coral" gradientUnits="userSpaceOnUse" x1="200" y1="0" x2="395" y2="0">
                    <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.65" />
                    <stop offset="100%" stopColor="#fb7185" stopOpacity="0.7" />
                  </linearGradient>
                  <linearGradient id="an-coral-purple" gradientUnits="userSpaceOnUse" x1="575" y1="0" x2="760" y2="0">
                    <stop offset="0%" stopColor="#fb7185" stopOpacity="0.7" />
                    <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0.75" />
                  </linearGradient>
                </defs>

                {[
                  { d: ribbonPath(205, 210, 390, 75), grad: "url(#an-blue-coral)", pulse: "#7dd3fc", delay: "0s" },
                  { d: ribbonPath(205, 210, 390, 210), grad: "url(#an-blue-coral)", pulse: "#93c5fd", delay: "0.4s" },
                  { d: ribbonPath(205, 210, 390, 345), grad: "url(#an-blue-coral)", pulse: "#fda4af", delay: "0.8s" },
                  { d: ribbonPath(580, 75, 755, 75), grad: "url(#an-coral-purple)", pulse: "#f9a8d4", delay: "0.25s" },
                  { d: ribbonPath(580, 210, 755, 75), grad: "url(#an-coral-purple)", pulse: "#c4b5fd", delay: "0.65s" },
                  { d: ribbonPath(580, 210, 755, 210), grad: "url(#an-coral-purple)", pulse: "#f9a8d4", delay: "1.0s" },
                  { d: ribbonPath(580, 345, 755, 210), grad: "url(#an-coral-purple)", pulse: "#c4b5fd", delay: "0.5s" },
                  { d: ribbonPath(580, 345, 755, 345), grad: "url(#an-coral-purple)", pulse: "#a5b4fc", delay: "0.9s" }
                ].map((rc, i) => (
                  <g key={i}>
                    <path d={rc.d} className="sankey-ribbon ribbon-active" stroke={rc.grad} />
                    <path d={rc.d} className="sankey-sheen-stream" stroke={rc.pulse} style={{ animationDelay: rc.delay }} />
                    <path d={rc.d} className="sankey-light-packet" stroke={rc.pulse} style={{ animationDelay: rc.delay }} />
                  </g>
                ))}
              </svg>

              {/* Column 1: Blue Card - Total Routing */}
              <div className="flow-rect-node theme-blue" style={{ left: "1.5%", top: "145px", width: "19.5%" }}>
                <div className="flow-rect-top">
                  <span className="flow-rect-title">AI Router</span>
                  <span className="flow-rect-badge">{successRate}% ok</span>
                </div>
                <div className="flow-rect-metric">{totalReqs} calls</div>
                <div className="flow-rect-sub">
                  {counts.articles ?? 0} articles · {counts.knowledgeDocuments ?? 0} RAG docs
                </div>
              </div>

              {/* Column 2: Coral Cards - Providers */}
              {[0, 1, 2].map((idx) => {
                const p = providerNodes[idx];
                const topPx = idx === 0 ? 22 : idx === 1 ? 155 : 288;
                return (
                  <div
                    key={idx}
                    className="flow-rect-node theme-coral"
                    style={{ left: "38%", top: `${topPx}px`, width: "21%" }}
                  >
                    <div className="flow-rect-top">
                      <span className="flow-rect-title" style={{ textTransform: "capitalize" }}>
                        {p ? p.provider : idx === 0 ? "Groq" : idx === 1 ? "Gemini" : "OpenAI"}
                      </span>
                      <span className="flow-rect-badge">
                        {p ? `${p.avgResponseTimeMs}ms` : "Idle"}
                      </span>
                    </div>
                    <div className="flow-rect-metric">
                      {p ? `${(p.totalTokens || 0).toLocaleString()} tok` : "0 tok"}
                    </div>
                    <div className="flow-rect-sub">
                      {p
                        ? `${p.requests} req · $${(p.estimatedCostUsd || 0).toFixed(5)}`
                        : "Standby provider"}
                    </div>
                  </div>
                );
              })}

              {/* Column 3: Purple Cards - Stages / Outcomes */}
              {[0, 1, 2].map((idx) => {
                const s = stageNodes[idx];
                const topPx = idx === 0 ? 22 : idx === 1 ? 155 : 288;
                const fallbackLabels = ["Writing Agent", "Verification", "Fallback Events"];
                return (
                  <div
                    key={idx}
                    className="flow-rect-node theme-purple"
                    style={{ left: "75.5%", top: `${topPx}px`, width: "22.5%" }}
                  >
                    <div className="flow-rect-top">
                      <span className="flow-rect-title">
                        {s ? s.stageName.replace(/_/g, " ") : fallbackLabels[idx]}
                      </span>
                      <span className="flow-rect-badge">
                        {s ? `${s.avgResponseTimeMs}ms` : "0ms"}
                      </span>
                    </div>
                    <div className="flow-rect-metric">
                      {s
                        ? `${s.requests} runs`
                        : idx === 2
                          ? `${summary.fallbackEvents ?? 0} fallbacks`
                          : "0 runs"}
                    </div>
                    <div className="flow-rect-sub">
                      {s ? `${(s.tokens || 0).toLocaleString()} tokens` : "Recorded pipeline telemetry"}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="orion-right-rail">
            <button type="button" onClick={() => setZoom((z) => Math.min(1.2, Number((z + 0.1).toFixed(1))))} title="Zoom in">+</button>
            <button type="button" onClick={() => setZoom((z) => Math.max(0.7, Number((z - 0.1).toFixed(1))))} title="Zoom out">−</button>
            <button type="button" onClick={() => setZoom(1)} title="Reset">◎</button>
          </div>
        </div>
      </div>

      {/* Circuit Breaker Health & Provider Table */}
      <div className="panel-card" style={{ marginBottom: "24px" }}>
        <h3 className="panel-section-title">
          <ShieldCheckIcon /> Provider Health & Circuit Breakers
        </h3>
        <div className="health-grid">
          {Object.entries(health).map(([name, info]) => (
            <div key={name} className="health-card">
              <div className="health-card-top">
                <strong style={{ textTransform: "capitalize" }}>{name}</strong>
                <span className={`status-chip status-${info.configured ? "ready" : "failed"}`}>
                  {info.configured ? `Circuit: ${info.circuitState}` : "Not Configured"}
                </span>
              </div>
              <div className="health-meta">
                <span>EWMA Latency: {info.ewmaLatencyMs}ms</span>
                <span>Failures: {info.consecutiveFailures}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="panel-card">
        <h3 className="panel-section-title">Recorded Provider Metrics</h3>
        {providers.length === 0 ? (
          <p className="muted-empty">No AI requests recorded yet. Run a generation to populate analytics.</p>
        ) : (
          <div className="analytics-table-wrap">
            <table className="analytics-table">
              <thead>
                <tr>
                  <th>Provider</th>
                  <th>Requests</th>
                  <th>Success / Fail</th>
                  <th>Avg Latency</th>
                  <th>Tokens</th>
                  <th>Est. Cost (USD)</th>
                </tr>
              </thead>
              <tbody>
                {providers.map((p) => (
                  <tr key={p.provider}>
                    <td style={{ textTransform: "capitalize", fontWeight: 600 }}>{p.provider}</td>
                    <td>{p.requests}</td>
                    <td>
                      <span className="diff-stat-add">{p.successes}</span> /{" "}
                      <span className="diff-stat-del">{p.failures}</span>
                    </td>
                    <td>{p.avgResponseTimeMs} ms</td>
                    <td>{(p.totalTokens || 0).toLocaleString()}</td>
                    <td>${(p.estimatedCostUsd || 0).toFixed(6)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
