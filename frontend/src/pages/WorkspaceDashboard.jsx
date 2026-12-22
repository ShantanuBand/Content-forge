import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { api, getAuthHeaders } from "../services/api";
import DraftList from "../components/DraftList";
import PipelineTracker from "../components/PipelineTracker";
import MarkdownRenderer from "../components/MarkdownRenderer";
import {
  SparklesIcon,
  ArrowRightIcon,
  EditIcon,
  CheckIcon,
  DatabaseIcon
} from "../components/Icons";

const INITIAL_STAGES = [
  { name: "understanding_topic", label: "Understanding topic", status: "pending" },
  { name: "retrieving_references", label: "Retrieving reference materials", status: "pending" },
  { name: "preparing_outline", label: "Preparing article outline", status: "pending" },
  { name: "generating_content", label: "Generating technical content", status: "pending" },
  { name: "verifying_claims", label: "Verifying factual claims", status: "pending" },
  { name: "validating_code", label: "Validating code examples", status: "pending" },
  { name: "editing_formatting", label: "Editing and formatting", status: "pending" },
  { name: "finalizing_article", label: "Finalizing article", status: "pending" }
];

export default function WorkspaceDashboard() {
  const navigate = useNavigate();

  const [topic, setTopic] = useState("");

  const [kbDocs, setKbDocs] = useState([]);
  const [kbDocTotal, setKbDocTotal] = useState(0);
  const [selectedDocIds, setSelectedDocIds] = useState([]);
  const [articleType, setArticleType] = useState("guide");
  const [difficulty, setDifficulty] = useState("intermediate");
  const [tone, setTone] = useState("technical");
  const [preferredProvider, setPreferredProvider] = useState("auto");
  const [drafts, setDrafts] = useState([]);
  const [draftTotal, setDraftTotal] = useState(0);
  const [recentJobs, setRecentJobs] = useState([]);

  const [jobId, setJobId] = useState(null);
  const [jobStatus, setJobStatus] = useState("idle");
  const [stages, setStages] = useState([]);
  const [jobError, setJobError] = useState("");

  const [streamingContent, setStreamingContent] = useState("");
  const [retrievedContext, setRetrievedContext] = useState([]);
  const [topicCorrection, setTopicCorrection] = useState(null);
  const [aiData, setAiData] = useState(null);

  const [saving, setSaving] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [savedDraftId, setSavedDraftId] = useState(null);

  const sseAbortRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const lastEventIdRef = useRef(0);

  const loadDashboardData = async () => {
    try {
      const [draftRes, docRes, jobsRes] = await Promise.all([
        api.get("/drafts?limit=6"),
        api.get("/documents?status=ready&limit=30"),
        api.get("/generations?limit=5")
      ]);
      setDrafts(draftRes.data?.drafts || []);
      setDraftTotal(draftRes.data?.total ?? (draftRes.data?.drafts?.length || 0));
      setKbDocs(docRes.data?.documents || []);
      setKbDocTotal(docRes.data?.total ?? (docRes.data?.documents?.length || 0));
      setRecentJobs(jobsRes.data?.jobs || []);
    } catch (err) {
      console.error("Dashboard load warning:", err);
    }
  };

  useEffect(() => {
    loadDashboardData();
    return () => {
      sseAbortRef.current?.abort();
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
    };
  }, []);

  const connectSseStream = async (targetJobId, attempt = 0) => {
    sseAbortRef.current?.abort();
    const controller = new AbortController();
    sseAbortRef.current = controller;

    try {
      const headers = {
        ...getAuthHeaders(),
        Accept: "text/event-stream",
        ...(lastEventIdRef.current > 0 ? { "Last-Event-ID": String(lastEventIdRef.current) } : {})
      };

      const response = await fetch(
        `/api/generations/${targetJobId}/stream?lastEventId=${lastEventIdRef.current}`,
        { headers, signal: controller.signal }
      );

      if (!response.ok || !response.body) {
        throw new Error(`Stream connection failed (${response.status})`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split("\n\n");
        buffer = frames.pop() || "";

        for (const frame of frames) {
          const lines = frame.split("\n");
          let eventId = null;
          let dataLine = "";
          for (const line of lines) {
            if (line.startsWith("id:")) eventId = parseInt(line.slice(3).trim(), 10);
            if (line.startsWith("data:")) dataLine += line.slice(5).trim();
          }
          if (eventId) lastEventIdRef.current = eventId;
          if (!dataLine) continue;

          try {
            const event = JSON.parse(dataLine);
            handleStreamEvent(event, targetJobId);
          } catch {
            // Skip malformed SSE event frame rather than terminating stream
          }
        }
      }
    } catch (err) {
      if (err.name === "AbortError") return;
      // Reconnect automatically after temporary interruption if job is still running
      if (attempt < 3) {
        if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = setTimeout(() => connectSseStream(targetJobId, attempt + 1), 1500);
      } else {
        setJobError("Streaming connection interrupted. Checking final job status...");
        const jobRes = await api.get(`/generations/${targetJobId}`).catch(() => null);
        if (jobRes?.data?.job) {
          const j = jobRes.data.job;
          setJobStatus(j.status);
          setStages(j.stages || []);
          if (j.partialContent) setStreamingContent(j.partialContent);
        }
      }
    }
  };

  const handleStreamEvent = (event, targetJobId) => {
    if (event.type === "stage_started") {
      setJobStatus("running");
      setStages((prev) =>
        prev.map((s) => (s.name === event.stage ? { ...s, status: "running" } : s))
      );
    } else if (event.type === "token") {
      const delta = event.data?.delta || "";
      setStreamingContent((prev) => prev + delta);
    } else if (event.type === "stage_completed") {
      setStages((prev) =>
        prev.map((s) =>
          s.name === event.stage
            ? { ...s, status: "completed", durationMs: event.data?.durationMs || s.durationMs }
            : s
        )
      );
      if (event.stage === "understanding_topic" && event.data?.wasCorrected) {
        setTopicCorrection({
          originalTopic: event.data.originalTopic,
          correctedTopic: event.data.correctedTopic
        });
      }
      if (event.stage === "retrieving_references" && Array.isArray(event.data?.retrievedChunks)) {
        setRetrievedContext(event.data.retrievedChunks);
      }
      if (event.stage === "generating_content" && event.data?.partialContent) {
        setStreamingContent(event.data.partialContent);
      }
      if (event.stage === "preparing_outline" && event.data?.title) {
        setAiData((prev) => ({ ...(prev || {}), title: event.data.title }));
      }
    } else if (event.type === "stage_failed") {
      setJobStatus("failed");
      setJobError(event.message || "A pipeline stage failed");
      setStages((prev) =>
        prev.map((s) => (s.name === event.stage ? { ...s, status: "failed" } : s))
      );
    } else if (event.type === "job_cancelled") {
      setJobStatus("cancelled");
      setJobError("Generation stopped by user. Any partial content is preserved below.");
    } else if (event.type === "job_completed") {
      setJobStatus("completed");
      const d = event.data || {};
      const chunks = d.citations || [];
      setRetrievedContext(chunks);
      setStreamingContent(d.content || "");
      setAiData({
        jobId: targetJobId,
        title: d.title || `Guide to ${d.correctedTopic || topic}`,
        content: d.content || "",
        citations: chunks,
        codeValidations: d.codeValidations || [],
        verificationSummary: d.verificationSummary || null,
        providersUsed: d.providersUsed || [],
        totalTokens: d.totalTokens || 0,
        estimatedCostUsd: d.estimatedCostUsd || 0,
        resultDraftId: d.resultDraftId || null,
        wasCorrected: Boolean(d.wasCorrected),
        originalTopic: d.originalTopic,
        correctedTopic: d.correctedTopic
      });
      if (d.wasCorrected && d.correctedTopic) {
        setTopicCorrection({
          originalTopic: d.originalTopic || topic,
          correctedTopic: d.correctedTopic
        });
      }
      if (d.resultDraftId) {
        setIsSaved(true);
        setSavedDraftId(d.resultDraftId);
      }
      loadDashboardData();
    }
  };

  const startGeneration = async () => {
    if (!topic.trim() || ["queued", "running"].includes(jobStatus)) return;

    setJobError("");
    setIsSaved(false);
    setSavedDraftId(null);
    setAiData(null);
    setTopicCorrection(null);
    setRetrievedContext([]);
    setStreamingContent("");
    lastEventIdRef.current = 0;

    try {
      setStages(INITIAL_STAGES.map((s) => ({ ...s })));
      setJobStatus("queued");

      const res = await api.post("/generations/start", {
        topic: topic.trim(),
        articleType,
        audience: "software engineers",
        difficulty,
        tone,
        selectedDocumentIds: selectedDocIds,
        preferredProvider,
        autoSaveDraft: false
      });

      const newJobId = res.data.jobId;
      setJobId(newJobId);
      connectSseStream(newJobId);
    } catch (err) {
      setJobStatus("failed");
      setJobError(err.response?.data?.message || "Failed to start AI generation pipeline");
    }
  };

  const cancelGeneration = async () => {
    if (!jobId) return;
    try {
      await api.post(`/generations/${jobId}/cancel`);
      sseAbortRef.current?.abort();
      setJobStatus("cancelled");
    } catch (err) {
      setJobError(err.response?.data?.message || "Failed to cancel generation");
    }
  };

  const retryFailedStage = async (stageName) => {
    if (!jobId) return;
    setJobError("");
    try {
      setJobStatus("running");
      await api.post(`/generations/${jobId}/retry/${stageName}`);
      connectSseStream(jobId);
    } catch (err) {
      setJobError(err.response?.data?.message || "Failed to retry stage");
    }
  };

  const saveDraft = async () => {
    const contentToSave = aiData?.content || streamingContent;
    const titleToSave = aiData?.title || `Guide to ${topic}`;
    if (!titleToSave || !contentToSave || saving || isSaved) return;

    try {
      setSaving(true);
      const res = await api.post("/drafts", {
        title: titleToSave,
        content: contentToSave,
        topic,
        articleType,
        audience: "software engineers",
        difficulty,
        tone,
        generationJobId: aiData?.jobId || jobId || undefined,
        providersUsed: aiData?.providersUsed || [],
        verificationSummary: aiData?.verificationSummary || undefined,
        citations: (retrievedContext.length > 0 ? retrievedContext : (aiData?.citations || []))
          .filter((c) => c?.documentId && c?.chunkId)
          .map((c, idx) => ({
            citationNumber: c.citationNumber || idx + 1,
            documentId: c.documentId,
            chunkId: c.chunkId
          }))
      });

      setDrafts((prev) => [res.data, ...prev].slice(0, 6));
      setDraftTotal((prev) => prev + 1);
      setIsSaved(true);
      setSavedDraftId(res.data._id);
    } catch (err) {
      setJobError(err.response?.data?.message || "Failed to save draft");
    } finally {
      setSaving(false);
    }
  };

  const openRecentJob = async (jobItem) => {
    if (jobItem.resultDraftId) {
      navigate(`/draft/${jobItem.resultDraftId}`);
      return;
    }
    try {
      const res = await api.get(`/generations/${jobItem._id}`);
      const j = res.data.job;
      const state = j?.intermediateState || {};
      const content = state.finalMarkdown || j?.partialContent || "";
      const title = j?.partialTitle || state.outline?.proposedTitle || `Guide to ${j?.topic}`;
      if (!content) {
        setJobError(j?.errorMessage || `Pipeline run ended with status "${j?.status}" and no saved content.`);
        return;
      }

      const chunks = res.data.citations || state.retrievedChunks || [];
      setJobError("");
      setJobId(j._id);
      setTopic(j.topic || "");
      setStages(j.stages || []);
      setJobStatus(j.status || "completed");
      setRetrievedContext(chunks);
      setStreamingContent(content);
      setIsSaved(Boolean(j.resultDraftId));
      setSavedDraftId(j.resultDraftId || null);
      setAiData({
        jobId: j._id,
        title,
        content,
        citations: chunks,
        codeValidations: res.data.codeValidations || state.codeResults || [],
        verificationSummary: state.verificationSummary || null,
        providersUsed: Array.from(new Set((j.stages || []).map((s) => s.provider).filter(Boolean))),
        totalTokens: j.totalTokens || 0,
        estimatedCostUsd: j.estimatedCostUsd || 0,
        resultDraftId: j.resultDraftId || null
      });
      window.scrollTo({ top: 380, behavior: "smooth" });
    } catch {
      setJobError("Unable to load pipeline run details");
    }
  };

  const toggleSelectedDoc = (docId) => {
    setSelectedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  };

  const isGenerating = ["queued", "running"].includes(jobStatus);
  const displayContent = aiData?.content || streamingContent;
  const displayTitle = aiData?.title || (topic ? `Draft: ${topic}` : "Generated Article");

  return (
    <div className="workspace-page">
      {/* Compact Orion Command & Topic Bar */}
      <section className="orion-command-header">
        <div className="orion-command-top">
          <div>
            <span className="orion-eyebrow">INTELLIGENT TECHNICAL STUDIO</span>
            <h1 className="orion-workspace-title">AI Content &amp; RAG Workspace</h1>
          </div>
          <div className="dashboard-kpi-strip" style={{ marginTop: 0 }}>
            <div className="mini-stat-pill">
              <DatabaseIcon /> <span>{kbDocTotal} RAG Docs</span>
            </div>
            <div className="mini-stat-pill">
              <EditIcon /> <span>{draftTotal} Drafts</span>
            </div>
          </div>
        </div>

        <div className="orion-command-bar-card">
          <div className="generator-box orion-gen-pill">
            <div className="sparkle-icon-wrapper">
              <SparklesIcon color="#38bdf8" />
            </div>
            <input
              className="generator-input"
              placeholder="Enter a technical topic (e.g., C++ Smart Pointers, Raft Consensus, Kubernetes Scheduling)..."
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") startGeneration();
              }}
            />
            <button
              type="button"
              className="generate-btn orion-generate-cta"
              onClick={startGeneration}
              disabled={isGenerating || !topic.trim()}
            >
              {isGenerating ? (
                "Streaming..."
              ) : (
                <>
                  <span>Run Pipeline</span>
                  <ArrowRightIcon />
                </>
              )}
            </button>
          </div>

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "8px",
              alignItems: "center",
              marginTop: "12px"
            }}
          >
            <select
              className="mini-select"
              value={articleType}
              onChange={(e) => setArticleType(e.target.value)}
              aria-label="Article type"
            >
              <option value="guide">Type: Guide</option>
              <option value="tutorial">Type: Tutorial</option>
              <option value="deep-dive">Type: Deep Dive</option>
              <option value="architecture">Type: Architecture</option>
              <option value="reference">Type: Reference</option>
              <option value="overview">Type: Overview</option>
            </select>
            <select
              className="mini-select"
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value)}
              aria-label="Difficulty"
            >
              <option value="beginner">Level: Beginner</option>
              <option value="intermediate">Level: Intermediate</option>
              <option value="advanced">Level: Advanced</option>
            </select>
            <select
              className="mini-select"
              value={tone}
              onChange={(e) => setTone(e.target.value)}
              aria-label="Tone"
            >
              <option value="technical">Tone: Technical</option>
              <option value="tutorial">Tone: Tutorial</option>
              <option value="concise">Tone: Concise</option>
              <option value="academic">Tone: Academic</option>
              <option value="conversational">Tone: Conversational</option>
            </select>
            <select
              className="mini-select"
              value={preferredProvider}
              onChange={(e) => setPreferredProvider(e.target.value)}
              aria-label="AI Provider"
            >
              <option value="auto">Provider: Auto</option>
              <option value="groq">Provider: Groq</option>
              <option value="gemini">Provider: Gemini</option>
              <option value="openai">Provider: OpenAI</option>
            </select>
            {kbDocs.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "center" }}>
                <span className="muted-hint" style={{ fontSize: "12px" }}>
                  Docs ({selectedDocIds.length || "all"}):
                </span>
                {kbDocs.slice(0, 6).map((doc) => {
                  const selected = selectedDocIds.includes(doc._id);
                  return (
                    <button
                      key={doc._id}
                      type="button"
                      className={`mini-action-btn ${selected ? "active" : ""}`}
                      style={
                        selected
                          ? { borderColor: "#38bdf8", background: "rgba(56,189,248,0.16)" }
                          : undefined
                      }
                      onClick={() => toggleSelectedDoc(doc._id)}
                      title={`Toggle reference doc: ${doc.title}`}
                    >
                      {doc.title.length > 22 ? `${doc.title.slice(0, 20)}...` : doc.title}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Real-Time Orion Sankey Pipeline */}
      <div style={{ marginTop: "18px" }}>
        <PipelineTracker
          stages={stages}
          jobStatus={jobStatus}
          kbDocsCount={kbDocs.length}
          onCancel={cancelGeneration}
          onRetryStage={retryFailedStage}
          errorMessage={jobError}
        />
      </div>

      {/* Progressive Streaming / RAG Context + Combined AI Result Card */}
      {(displayContent || aiData || topicCorrection || retrievedContext.length > 0) && (
        <div className="result-section">
          {topicCorrection && (
            <div className="alert-banner topic-correction-banner">
              Showing results for <strong>{topicCorrection.correctedTopic}</strong>{" "}
              <span className="muted-hint">
                (auto-corrected by AI from &ldquo;{topicCorrection.originalTopic}&rdquo;)
              </span>
            </div>
          )}

          {retrievedContext.length > 0 && (
            <div className="rag-context-panel" style={{ textAlign: "left" }}>
              <div className="rag-context-header">
                <div className="rag-context-title">
                  <DatabaseIcon />
                  <span>Context Retrieved from Uploaded Document{retrievedContext.length > 1 ? "s" : ""}</span>
                </div>
                <span className="rag-context-badge">
                  {retrievedContext.length} excerpt{retrievedContext.length > 1 ? "s" : ""} combined with AI output
                </span>
              </div>
              <div className="rag-context-grid">
                {retrievedContext.map((chunk, idx) => (
                  <div key={chunk.chunkId || idx} className="rag-context-item">
                    <div className="rag-context-item-top">
                      <strong>{chunk.documentName}</strong>
                      <div className="rag-context-meta">
                        {chunk.pageNumber && <span>p. {chunk.pageNumber}</span>}
                        {typeof chunk.similarityScore === "number" && (
                          <span className="rag-match-pill">
                            {Math.round(chunk.similarityScore * 100)}% match
                          </span>
                        )}
                      </div>
                    </div>
                    <p className="rag-context-excerpt">{chunk.excerpt}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {(displayContent || aiData) && (
            <div className="result-card" style={{ textAlign: "left" }}>
            <div className="result-header">
              <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                <h2 className="result-title">{displayTitle}</h2>
                {retrievedContext.length > 0 && (
                  <span className="rag-combined-badge">Combined RAG + AI Output</span>
                )}
              </div>
              {aiData?.totalTokens > 0 && (
                <span className="token-cost-badge">
                  {aiData.totalTokens.toLocaleString()} tokens · ${aiData.estimatedCostUsd?.toFixed(5)}
                </span>
              )}
            </div>
            <div className="result-body">
              <MarkdownRenderer content={displayContent} />
            </div>
            <div className="result-actions">
              <button
                type="button"
                className="save-draft-btn"
                onClick={saveDraft}
                disabled={saving || isSaved || isGenerating}
              >
                <CheckIcon />
                <span>{isSaved ? "Saved to Drafts" : saving ? "Saving..." : "Save Draft"}</span>
              </button>
              {savedDraftId && (
                <button
                  type="button"
                  className="orion-primary-pill-btn"
                  onClick={() => navigate(`/draft/${savedDraftId}`)}
                >
                  Open Saved Draft →
                </button>
              )}
            </div>
          </div>
          )}
        </div>
      )}

      {/* Recent Generation History */}
      {recentJobs.length > 0 && (
        <section className="history-strip-section">
          <div className="drafts-header" style={{ marginBottom: "16px" }}>
            <div className="drafts-title-group">
              <h3>Recent Pipeline Runs</h3>
            </div>
          </div>
          <div className="history-chips-grid">
            {recentJobs.map((j) => (
              <div
                key={j._id}
                className="history-job-card"
                style={{ cursor: "pointer" }}
                onClick={() => openRecentJob(j)}
                title="Click to open this generated article"
              >
                <div className="history-job-top">
                  <strong className="history-job-topic">{j.topic}</strong>
                  <span className={`status-chip status-${j.status}`}>{j.status}</span>
                </div>
                <div className="history-job-meta">
                  <span>{j.articleType}</span>
                  <span>{j.difficulty}</span>
                  {j.totalDurationMs > 0 && <span>{(j.totalDurationMs / 1000).toFixed(1)}s</span>}
                  {j.totalTokens > 0 && <span>{j.totalTokens} tok</span>}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Saved Drafts Grid */}
      <DraftList drafts={drafts} setDrafts={setDrafts} totalCount={draftTotal} />
    </div>
  );
}
