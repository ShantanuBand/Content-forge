import { ClockIcon } from "./Icons";

export default function GeneralStatsPanel({
  stages = [],
  jobStatus = "idle",
  elapsedMs = 0,
  analyticsSummary = null,
  kbDocsCount = 0
}) {
  const defaultStages = [
    { name: "understanding_topic", status: "pending" },
    { name: "retrieving_references", status: "pending" },
    { name: "preparing_outline", status: "pending" },
    { name: "generating_content", status: "pending" },
    { name: "verifying_claims", status: "pending" },
    { name: "validating_code", status: "pending" },
    { name: "editing_formatting", status: "pending" },
    { name: "finalizing_article", status: "pending" }
  ];

  const activeStages = stages && stages.length > 0 ? stages : defaultStages;
  const getStage = (name) => activeStages.find((s) => s.name === name) || { status: "pending" };
  const s1 = getStage("understanding_topic");
  const s2 = getStage("retrieving_references");
  const s4 = getStage("generating_content");
  const s6 = getStage("validating_code");

  const ragCombinedStatus =
    s1.status === "failed" || s2.status === "failed"
      ? "failed"
      : s1.status === "running" || s2.status === "running"
        ? "running"
        : s1.status === "completed" && s2.status === "completed"
          ? "completed"
          : "pending";

  const completedCount = activeStages.filter((s) => s.status === "completed").length;
  const totalRequests = analyticsSummary?.totalRequests || 0;
  const successRate =
    jobStatus === "idle"
      ? totalRequests > 0
        ? Math.round(((analyticsSummary?.successfulRequests || 0) / totalRequests) * 100)
        : 100
      : Math.round((completedCount / activeStages.length) * 100);

  const totalTokens =
    jobStatus === "idle"
      ? analyticsSummary?.totalTokens || 0
      : activeStages.reduce((acc, s) => acc + (s.tokenUsage?.totalTokens || 0), 0);

  return (
    <section className="general-stats-section">
      <div className="orion-rail-heading" style={{ marginBottom: "12px" }}>
        General statistics
      </div>

      <div className="general-stats-grid">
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
            <span className="orion-stat-label">
              {jobStatus === "idle" ? "Router reliability" : "Pipeline progress"}
            </span>
            <strong className="orion-stat-num">
              {jobStatus === "idle"
                ? `${totalRequests} AI calls`
                : `${completedCount}/${activeStages.length} stages`}
            </strong>
            <span className="orion-stat-delta">▲ {kbDocsCount} RAG docs indexed</span>
          </div>
        </div>

        <div className="orion-stat-card orion-metrics-stack">
          <svg viewBox="0 0 200 56" className="sparkline-svg" preserveAspectRatio="none">
            <defs>
              <clipPath id="gs-spark-clip">
                <rect x="0" y="0" width="200" height="56" />
              </clipPath>
              <linearGradient id="gs-wave-grad-1" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#a855f7" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#a855f7" stopOpacity="0" />
              </linearGradient>
              <linearGradient id="gs-wave-grad-2" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.18" />
                <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
              </linearGradient>
            </defs>
            <g clipPath="url(#gs-spark-clip)">
              <g className="spark-updown-primary">
                <g className="spark-cycle-primary">
                  <path
                    d="M 0 38 C 25 8, 50 8, 75 30 C 100 50, 125 50, 150 26 C 175 6, 188 20, 200 38 C 225 8, 250 8, 275 30 C 300 50, 325 50, 350 26 C 375 6, 388 20, 400 38 L 400 56 L 0 56 Z"
                    fill="url(#gs-wave-grad-1)"
                  />
                  <path
                    d="M 0 38 C 25 8, 50 8, 75 30 C 100 50, 125 50, 150 26 C 175 6, 188 20, 200 38 C 225 8, 250 8, 275 30 C 300 50, 325 50, 350 26 C 375 6, 388 20, 400 38"
                    className="spark-line-primary"
                  />
                </g>
              </g>
              <g className="spark-updown-secondary">
                <g className="spark-cycle-secondary">
                  <path
                    d="M 0 22 C 28 50, 56 48, 84 22 C 112 6, 144 12, 172 38 C 186 48, 194 36, 200 22 C 228 50, 256 48, 284 22 C 312 6, 344 12, 372 38 C 386 48, 394 36, 400 22 L 400 56 L 0 56 Z"
                    fill="url(#gs-wave-grad-2)"
                  />
                  <path
                    d="M 0 22 C 28 50, 56 48, 84 22 C 112 6, 144 12, 172 38 C 186 48, 194 36, 200 22 C 228 50, 256 48, 284 22 C 312 6, 344 12, 372 38 C 386 48, 394 36, 400 22"
                    className="spark-line-secondary"
                  />
                </g>
              </g>
            </g>
          </svg>

          <div className="orion-stat-label">
            {jobStatus === "idle" ? "Total tokens & latency" : "Elapsed execution"}
          </div>
          <div className="orion-stat-big">
            {jobStatus === "idle" ? (
              <>{totalTokens.toLocaleString()} tok</>
            ) : (
              <>
                <ClockIcon /> {(elapsedMs / 1000).toFixed(1)}s
              </>
            )}
          </div>
          <div className="orion-stat-sub">
            {analyticsSummary?.avgResponseTimeMs
              ? `Avg latency ${analyticsSummary.avgResponseTimeMs}ms · $${(analyticsSummary.estimatedCostUsd || 0).toFixed(4)}`
              : "Live telemetry updates after AI generation"}
          </div>

          <div className="mini-bars-list">
            {[
              { label: "Research", st: ragCombinedStatus },
              { label: "Writing", st: s4.status },
              { label: "Sandbox", st: s6.status }
            ].map((item) => (
              <div key={item.label} className="mini-bar-row">
                <span>{item.label}</span>
                <div className="mini-bar-track">
                  <div
                    className={`mini-bar-fill fill-${item.st}`}
                    style={{
                      width:
                        item.st === "completed"
                          ? "100%"
                          : item.st === "running"
                            ? "65%"
                            : "24%"
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
