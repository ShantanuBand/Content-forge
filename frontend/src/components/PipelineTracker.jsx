import { useState } from "react";
import { CheckIcon, StopIcon, RefreshIcon, DatabaseIcon } from "./Icons";

const PIPELINE_VIEWS = [
  { id: "RAG", label: "RAG" },
  { id: "AGENTS", label: "AGENTS" },
  { id: "SANDBOX", label: "SANDBOX" },
  { id: "SSE", label: "SSE" },
  { id: "LIVE", label: "LIVE" }
];

/**
 * Orion-inspired Sankey Curved-Ribbon Multi-Agent Pipeline Flow.
 * Supports 5 interactive workflow lenses (RAG, AGENTS, SANDBOX, SSE, LIVE)
 * with subtle animated light packets flowing along every curved ribbon.
 */
export default function PipelineTracker({
  stages = [],
  jobStatus = "idle",
  analyticsSummary = null,
  kbDocsCount = 0,
  onCancel,
  onRetryStage,
  errorMessage = ""
}) {
  const [zoom, setZoom] = useState(1);
  const [activeView, setActiveView] = useState("LIVE");

  const defaultStages = [
    { name: "understanding_topic", label: "Understanding topic", status: "pending" },
    { name: "retrieving_references", label: "Retrieving reference materials", status: "pending" },
    { name: "preparing_outline", label: "Preparing article outline", status: "pending" },
    { name: "generating_content", label: "Generating technical content", status: "pending" },
    { name: "verifying_claims", label: "Verifying factual claims", status: "pending" },
    { name: "validating_code", label: "Validating code examples", status: "pending" },
    { name: "editing_formatting", label: "Editing and formatting", status: "pending" },
    { name: "finalizing_article", label: "Finalizing article", status: "pending" }
  ];

  const activeStages = stages && stages.length > 0 ? stages : defaultStages;
  const getStage = (name) =>
    activeStages.find((s) => s.name === name) || { name, label: name, status: "pending" };

  const s1 = getStage("understanding_topic");
  const s2 = getStage("retrieving_references");
  const s3 = getStage("preparing_outline");
  const s4 = getStage("generating_content");
  const s5 = getStage("verifying_claims");
  const s6 = getStage("validating_code");
  const s7 = getStage("editing_formatting");
  const s8 = getStage("finalizing_article");

  const ragCombinedStatus =
    s1.status === "failed" || s2.status === "failed"
      ? "failed"
      : s1.status === "running" || s2.status === "running"
        ? "running"
        : s1.status === "completed" && s2.status === "completed"
          ? "completed"
          : "pending";
  const ragDurationMs = (s1.durationMs || 0) + (s2.durationMs || 0);

  const totalRequests = analyticsSummary?.totalRequests || 0;

  // Build workflow configuration based on selected pill tab
  const getWorkflowSpec = () => {
    if (activeView === "RAG") {
      return {
        eyebrow: "RETRIEVAL-AUGMENTED GENERATION",
        title: "RAG Knowledge Pipeline",
        leftNode: {
          keyName: "rag-ingest",
          title: "Docs & URLs",
          metric: `${kbDocsCount} Indexed`,
          subtitle: "PDF · MD · DOCX · URL",
          status: "completed",
          badgeText: "ACTIVE",
          icon: <DatabaseIcon className="w-4 h-4" />
        },
        midNodes: [
          {
            keyName: "rag-extract",
            title: "Text Extractor",
            metric: "Page Map",
            subtitle: "Magic bytes + Injection scrub",
            status: "completed",
            badgeText: "STEP 1"
          },
          {
            keyName: "rag-chunk",
            title: "Chunker",
            metric: "900 chars",
            subtitle: "180-char boundary overlap",
            status: "completed",
            badgeText: "STEP 2"
          },
          {
            keyName: "rag-embed",
            title: "Embeddings",
            metric: "384-Dim",
            subtitle: "Normalized + SHA-256 cache",
            status: "completed",
            badgeText: "STEP 3"
          }
        ],
        rightNodes: [
          {
            keyName: "rag-store",
            title: "Vector Store",
            metric: "MongoDB",
            subtitle: "User-scoped DocumentChunk",
            status: "completed",
            badgeText: "STORE"
          },
          {
            keyName: "rag-search",
            title: "Hybrid Search",
            metric: "0.52 / 0.36 / 0.12",
            subtitle: "Cosine + Lexical + Title or Atlas",
            status: "completed",
            badgeText: "RETRIEVE"
          },
          {
            keyName: "rag-cite",
            title: "Doc Context",
            metric: "[1] [2] [n]",
            subtitle: "Page # + source excerpt",
            status: "completed",
            badgeText: "CITE"
          }
        ],
        ribbonsActive: [true, true, true, true, true, true, true, true, true]
      };
    }

    if (activeView === "AGENTS") {
      return {
        eyebrow: "ORCHESTRATION & INTELLIGENT ROUTING",
        title: "Agent & Router Topology",
        leftNode: {
          keyName: "ag-orch",
          title: "Orchestrator",
          metric: "8 Stages",
          subtitle: "Zod schemas + bounded retries",
          status: "completed",
          badgeText: "CORE",
          icon: <DatabaseIcon className="w-4 h-4" />
        },
        midNodes: [
          {
            keyName: "ag-res-plan",
            title: "Research & Plan",
            metric: "Outline",
            subtitle: "Concepts + technical depth",
            status: "completed",
            badgeText: "STAGE 1-3"
          },
          {
            keyName: "ag-router",
            title: "AI Router",
            metric: "Auto Score",
            subtitle: "Latency · Cost · Circuit Breaker",
            status: "completed",
            badgeText: "ROUTER"
          },
          {
            keyName: "ag-verify",
            title: "Verify & Edit",
            metric: "Claim Audit",
            subtitle: "Grounded vs unverified flags",
            status: "completed",
            badgeText: "STAGE 5-7"
          }
        ],
        rightNodes: [
          {
            keyName: "ag-providers",
            title: "Provider Pool",
            metric: "3 Engines",
            subtitle: "Groq · Gemini · OpenAI failover",
            status: "completed",
            badgeText: "FAILOVER"
          },
          {
            keyName: "ag-budget",
            title: "Budget Guard",
            metric: "Cost Cap",
            subtitle: "Exponential backoff + jitter",
            status: "completed",
            badgeText: "POLICY"
          },
          {
            keyName: "ag-telemetry",
            title: "Usage Telemetry",
            metric: `${totalRequests} Calls`,
            subtitle: "Recorded in ProviderUsage",
            status: "completed",
            badgeText: "METRICS"
          }
        ],
        ribbonsActive: [true, true, true, true, true, true, true, true, true]
      };
    }

    if (activeView === "SANDBOX") {
      return {
        eyebrow: "ISOLATED RUNTIME VERIFICATION",
        title: "Code Verification Sandbox",
        leftNode: {
          keyName: "sb-extract",
          title: "Code Extractor",
          metric: "AST Parse",
          subtitle: "Fenced blocks from Markdown",
          status: "completed",
          badgeText: "SCAN",
          icon: <DatabaseIcon className="w-4 h-4" />
        },
        midNodes: [
          {
            keyName: "sb-js",
            title: "JS / Node",
            metric: "64MB Cap",
            subtitle: "Syntax & runtime check",
            status: "completed",
            badgeText: "ISOLATED"
          },
          {
            keyName: "sb-py",
            title: "Python -I -S",
            metric: "No OS/Net",
            subtitle: "Blocked fs/socket/subprocess",
            status: "completed",
            badgeText: "ISOLATED"
          },
          {
            keyName: "sb-ts",
            title: "TS & JSON",
            metric: "Syntax Only",
            subtitle: "Compiler API diagnostics",
            status: "completed",
            badgeText: "CHECK"
          }
        ],
        rightNodes: [
          {
            keyName: "sb-limits",
            title: "Resource Caps",
            metric: "3s · 16KB",
            subtitle: "SIGKILL timeout + scrubbed env",
            status: "completed",
            badgeText: "LIMITS"
          },
          {
            keyName: "sb-result",
            title: "Sandbox Output",
            metric: "6 Statuses",
            subtitle: "stdout / stderr / durationMs",
            status: "completed",
            badgeText: "REPORT"
          },
          {
            keyName: "sb-fix",
            title: "AI Fix & Re-Run",
            metric: "Revalidate",
            subtitle: "Requires re-execution pass",
            status: "completed",
            badgeText: "RECHECK"
          }
        ],
        ribbonsActive: [true, true, true, true, true, true, true, true, true]
      };
    }

    if (activeView === "SSE") {
      return {
        eyebrow: "REAL-TIME STREAMING & RECOVERY",
        title: "SSE Event & State Pipeline",
        leftNode: {
          keyName: "sse-job",
          title: "Job Queue",
          metric: "BullMQ",
          subtitle: "Redis or In-Memory fallback",
          status: "completed",
          badgeText: "ASYNC",
          icon: <DatabaseIcon className="w-4 h-4" />
        },
        midNodes: [
          {
            keyName: "sse-bus",
            title: "Event Bus",
            metric: "Persisted",
            subtitle: "Milestones saved in MongoDB",
            status: "completed",
            badgeText: "EVENTS"
          },
          {
            keyName: "sse-stream",
            title: "Token Stream",
            metric: "SSE Frame",
            subtitle: "fetch ReadableStream + Auth",
            status: "completed",
            badgeText: "LIVE"
          },
          {
            keyName: "sse-abort",
            title: "AbortControl",
            metric: "Stop Signal",
            subtitle: "Cancels upstream AI requests",
            status: "completed",
            badgeText: "CANCEL"
          }
        ],
        rightNodes: [
          {
            keyName: "sse-reconnect",
            title: "Auto Reconnect",
            metric: "Last-Event-ID",
            subtitle: "Replays missed frames cleanly",
            status: "completed",
            badgeText: "RESUME"
          },
          {
            keyName: "sse-retry",
            title: "Stage Retry",
            metric: "Checkpointed",
            subtitle: "Resumes from failed stage",
            status: "completed",
            badgeText: "RECOVER"
          },
          {
            keyName: "sse-version",
            title: "Git Snapshot",
            metric: "v1 Created",
            subtitle: "Diffs + non-destructive restore",
            status: "completed",
            badgeText: "HISTORY"
          }
        ],
        ribbonsActive: [true, true, true, true, true, true, true, true, true]
      };
    }

    // Default: LIVE multi-agent runtime view
    return {
      eyebrow: "MULTI-AGENT EXECUTION",
      title: "Multi-Agent Pipeline",
      leftNode: {
        keyName: "rag_input",
        title: "Topic & RAG",
        metric: kbDocsCount > 0 ? `${kbDocsCount} Sources` : "Knowledge",
        subtitle:
          ragDurationMs > 0
            ? `Retrieved in ${(ragDurationMs / 1000).toFixed(2)}s`
            : "Vector search & context",
        status: ragCombinedStatus,
        retryStageName: s1.status === "failed" ? "understanding_topic" : "retrieving_references",
        icon: <DatabaseIcon className="w-4 h-4" />
      },
      midNodes: [
        {
          keyName: s3.name,
          title: "Planning Agent",
          metric: s3.durationMs > 0 ? `${(s3.durationMs / 1000).toFixed(2)}s` : "Outline",
          subtitle: s3.provider
            ? `${s3.provider} · ${s3.model?.split("/").pop()}`
            : "Headings & technical depth",
          status: s3.status,
          retryStageName: s3.name
        },
        {
          keyName: s4.name,
          title: "Writing Agent",
          metric:
            s4.tokenUsage?.totalTokens > 0
              ? `${s4.tokenUsage.totalTokens} tok`
              : s4.durationMs > 0
                ? `${(s4.durationMs / 1000).toFixed(2)}s`
                : "Markdown",
          subtitle: s4.provider ? `${s4.provider} · SSE stream` : "Grounded article synthesis",
          status: s4.status,
          retryStageName: s4.name
        },
        {
          keyName: s5.name,
          title: "Verification Agent",
          metric: s5.durationMs > 0 ? `${(s5.durationMs / 1000).toFixed(2)}s` : "Fact Audit",
          subtitle: s5.provider ? `${s5.provider} · Fact Audit` : "Claims vs uploaded docs",
          status: s5.status,
          retryStageName: s5.name
        }
      ],
      rightNodes: [
        {
          keyName: s6.name,
          title: "Code Sandbox",
          metric: s6.durationMs > 0 ? `${s6.durationMs}ms` : "JS / Py / TS",
          subtitle:
            s6.status === "completed" ? "Syntax & execution checked" : "JS / Py / TS validation",
          status: s6.status,
          retryStageName: s6.name
        },
        {
          keyName: s7.name,
          title: "Editor Agent",
          metric: s7.durationMs > 0 ? `${(s7.durationMs / 1000).toFixed(2)}s` : "Polish",
          subtitle: s7.provider ? `${s7.provider} · Formatting` : "Grammar & clarity",
          status: s7.status,
          retryStageName: s7.name
        },
        {
          keyName: s8.name,
          title: "Finalized Output",
          metric:
            jobStatus === "completed"
              ? "Verified"
              : jobStatus === "running"
                ? "Streaming"
                : "Publish",
          subtitle:
            jobStatus === "completed" ? "Doc context + AI combined" : "RAG + AI combined",
          status: s8.status,
          retryStageName: s8.name
        }
      ],
      ribbonsActive: [
        jobStatus === "idle" || s2.status === "completed" || s3.status === "running" || s3.status === "completed",
        jobStatus === "idle" || s2.status === "completed" || s4.status === "running" || s4.status === "completed",
        jobStatus === "idle" || s2.status === "completed" || s5.status === "running" || s5.status === "completed",
        jobStatus === "idle" || s3.status === "completed" || s6.status === "running" || s6.status === "completed",
        jobStatus === "idle" || s3.status === "completed" || s7.status === "running" || s7.status === "completed",
        jobStatus === "idle" || s4.status === "completed" || s6.status === "running" || s6.status === "completed",
        jobStatus === "idle" || s4.status === "completed" || s7.status === "running" || s7.status === "completed",
        jobStatus === "idle" || s5.status === "completed" || s7.status === "running" || s7.status === "completed",
        jobStatus === "idle" || s5.status === "completed" || s8.status === "running" || s8.status === "completed"
      ]
    };
  };

  const spec = getWorkflowSpec();

  const ribbonPath = (x1, y1, x2, y2) => {
    const cx = (x1 + x2) / 2;
    return `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`;
  };

  const ribbonConfigs = [
    { d: ribbonPath(205, 225, 388, 72), grad: "url(#orion-blue-coral)", pulse: "#7dd3fc", delay: "0s" },
    { d: ribbonPath(205, 255, 388, 215), grad: "url(#orion-blue-coral-dim)", pulse: "#93c5fd", delay: "0.4s" },
    { d: ribbonPath(205, 285, 388, 358), grad: "url(#orion-blue-coral-dim)", pulse: "#fda4af", delay: "0.8s" },
    { d: ribbonPath(585, 65, 760, 62), grad: "url(#orion-coral-purple)", pulse: "#f9a8d4", delay: "0.25s" },
    { d: ribbonPath(585, 92, 760, 198), grad: "url(#orion-coral-indigo)", pulse: "#c4b5fd", delay: "0.65s" },
    { d: ribbonPath(585, 215, 760, 82), grad: "url(#orion-coral-purple)", pulse: "#f9a8d4", delay: "1.05s" },
    { d: ribbonPath(585, 232, 760, 218), grad: "url(#orion-coral-purple)", pulse: "#c4b5fd", delay: "0.45s" },
    { d: ribbonPath(585, 358, 760, 235), grad: "url(#orion-coral-indigo)", pulse: "#a5b4fc", delay: "0.85s" },
    { d: ribbonPath(585, 372, 760, 360), grad: "url(#orion-coral-purple)", pulse: "#c4b5fd", delay: "1.25s" }
  ];

  const renderRectNode = (node, theme, pos) => {
    const isRunning = node.status === "running";
    const isDone = node.status === "completed";
    const isFailed = node.status === "failed";
    const badgeLabel =
      node.badgeText ||
      (isDone ? (
        <CheckIcon className="w-3.5 h-3.5" />
      ) : isRunning ? (
        <span className="pulse-dot" />
      ) : node.status === "pending" && jobStatus === "idle" ? (
        "ready"
      ) : (
        node.status
      ));

    return (
      <div
        key={`${activeView}-${node.keyName}`}
        className={`flow-rect-node theme-${theme} state-${node.status}`}
        style={pos}
      >
        <div className="flow-rect-top">
          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            {node.icon}
            <span className="flow-rect-title">{node.title}</span>
          </div>
          <span className="flow-rect-badge">{badgeLabel}</span>
        </div>

        <div className="flow-rect-metric">{node.metric}</div>
        <div className="flow-rect-sub">{node.subtitle}</div>

        {isFailed && onRetryStage && node.retryStageName && (
          <button
            type="button"
            className="flow-retry-btn"
            onClick={() => onRetryStage(node.retryStageName)}
          >
            <RefreshIcon /> Retry
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="orion-pipeline-full">
      {/* Full-Width Interactive Sankey Pipeline */}
      <div className="orion-flow-stage">
        <div className="orion-flow-header-centered">
          <div className="orion-flow-top-actions">
            <span className="orion-eyebrow">{spec.eyebrow}</span>
            {["queued", "running"].includes(jobStatus) && onCancel && (
              <button type="button" className="danger-outline-btn" onClick={onCancel}>
                <StopIcon />
                <span>Stop Generation</span>
              </button>
            )}
          </div>
          <div className="orion-timeline-pills" role="tablist" aria-label="Pipeline workflows">
            {PIPELINE_VIEWS.map((pill) => (
              <button
                key={pill.id}
                type="button"
                role="tab"
                aria-selected={activeView === pill.id}
                className={`timeline-pill ${activeView === pill.id ? "active" : ""}`}
                onClick={() => setActiveView(pill.id)}
              >
                {pill.label}
              </button>
            ))}
          </div>
          <h3 className="orion-watermark-title">{spec.title}</h3>
        </div>

        {errorMessage && <div className="alert-banner error-banner">{errorMessage}</div>}

        <div className="orion-canvas-scroll">
          <div
            className="orion-flow-canvas"
            style={{ transform: `scale(${zoom})`, transformOrigin: "center top" }}
          >
            {/* Base Translucent Ribbons + Subtle Animated Data Light Pulses */}
            <svg viewBox="0 0 1000 430" className="orion-ribbons-svg" preserveAspectRatio="none">
              <defs>
                <linearGradient id="orion-blue-coral" gradientUnits="userSpaceOnUse" x1="200" y1="0" x2="395" y2="0">
                  <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.72" />
                  <stop offset="100%" stopColor="#fb7185" stopOpacity="0.72" />
                </linearGradient>
                <linearGradient id="orion-blue-coral-dim" gradientUnits="userSpaceOnUse" x1="200" y1="0" x2="395" y2="0">
                  <stop offset="0%" stopColor="#2563eb" stopOpacity="0.46" />
                  <stop offset="100%" stopColor="#e11d48" stopOpacity="0.46" />
                </linearGradient>
                <linearGradient id="orion-coral-purple" gradientUnits="userSpaceOnUse" x1="580" y1="0" x2="765" y2="0">
                  <stop offset="0%" stopColor="#fb7185" stopOpacity="0.74" />
                  <stop offset="100%" stopColor="#7c3aed" stopOpacity="0.78" />
                </linearGradient>
                <linearGradient id="orion-coral-indigo" gradientUnits="userSpaceOnUse" x1="580" y1="0" x2="765" y2="0">
                  <stop offset="0%" stopColor="#f43f5e" stopOpacity="0.5" />
                  <stop offset="100%" stopColor="#6366f1" stopOpacity="0.58" />
                </linearGradient>
              </defs>

              {ribbonConfigs.map((rc, idx) => {
                const active = spec.ribbonsActive[idx];
                const isFast = ["queued", "running"].includes(jobStatus) && activeView === "LIVE";
                return (
                  <g key={idx}>
                    {/* Soft translucent gradient pipe */}
                    <path
                      d={rc.d}
                      className={`sankey-ribbon ${active ? "ribbon-active" : ""}`}
                      stroke={rc.grad}
                    />
                    {/* Subtle animated lighting packet gliding along the pipe */}
                    {active && (
                      <>
                        <path
                          d={rc.d}
                          className={`sankey-sheen-stream ${isFast ? "fast-flow" : ""}`}
                          stroke={rc.pulse}
                          style={{ animationDelay: rc.delay }}
                        />
                        <path
                          d={rc.d}
                          className={`sankey-light-packet ${isFast ? "fast-flow" : ""}`}
                          stroke={rc.pulse}
                          style={{ animationDelay: rc.delay }}
                        />
                      </>
                    )}
                  </g>
                );
              })}
            </svg>

            {/* Column 1: 1 Tall Blue Card (percentage-aligned inside 1000px viewBox) */}
            {renderRectNode(spec.leftNode, "blue", {
              left: "1.5%",
              top: "168px",
              width: "19.5%",
              minHeight: "152px",
              justifyContent: "space-between"
            })}

            {/* Column 2: 3 Coral / Pink Rectangular Cards */}
            {renderRectNode(spec.midNodes[0], "coral", {
              left: "38%",
              top: "22px",
              width: "21%",
              minHeight: "108px"
            })}
            {renderRectNode(spec.midNodes[1], "coral", {
              left: "38%",
              top: "162px",
              width: "21%",
              minHeight: "108px"
            })}
            {renderRectNode(spec.midNodes[2], "coral", {
              left: "38%",
              top: "302px",
              width: "21%",
              minHeight: "108px"
            })}

            {/* Column 3: 3 Purple / Indigo Rectangular Cards */}
            {renderRectNode(spec.rightNodes[0], "purple", {
              left: "75.5%",
              top: "14px",
              width: "22.5%",
              minHeight: "108px"
            })}
            {renderRectNode(spec.rightNodes[1], "purple", {
              left: "75.5%",
              top: "154px",
              width: "22.5%",
              minHeight: "108px"
            })}
            {renderRectNode(spec.rightNodes[2], "indigo", {
              left: "75.5%",
              top: "294px",
              width: "22.5%",
              minHeight: "108px"
            })}
          </div>
        </div>

        {/* Right Floating Control Rail */}
        <div className="orion-right-rail" aria-label="Pipeline view controls">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(1.15, Number((z + 0.1).toFixed(1))))}
            title="Zoom in"
          >
            +
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.7, Number((z - 0.1).toFixed(1))))}
            title="Zoom out"
          >
            −
          </button>
          <button type="button" onClick={() => setZoom(1)} title="Reset zoom">
            ◎
          </button>
        </div>
      </div>
    </div>
  );
}
