import { useEffect, useState, useRef, useMemo, useCallback } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { api } from "../services/api";
import MarkdownRenderer from "../components/MarkdownRenderer";
import DiffViewer from "../components/DiffViewer";
import {
  SparklesIcon,
  HistoryIcon,
  DownloadIcon,
  GlobeIcon,
  LockIcon,
  CheckIcon,
  SearchIcon
} from "../components/Icons";

const CONTEXTUAL_ACTIONS = [
  { key: "rewrite", label: "Rewrite" },
  { key: "simplify", label: "Simplify" },
  { key: "expand", label: "Expand" },
  { key: "summarize", label: "Summarize" },
  { key: "improve_grammar", label: "Fix Grammar" },
  { key: "generate_examples", label: "Add Examples" },
  { key: "explain_code", label: "Explain Code" },
  { key: "change_tone", label: "Change Tone" },
  { key: "adjust_difficulty", label: "Adjust Depth" }
];

function EditDraft() {
  const { id } = useParams();
  const navigate = useNavigate();

  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [visibility, setVisibility] = useState("private");
  const [shareSlug, setShareSlug] = useState(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [autoSaveEnabled, setAutoSaveEnabled] = useState(true);
  const [autoSaveStatus, setAutoSaveStatus] = useState("");
  const [error, setError] = useState(null);

  // Editor UX state
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showPreview, setShowPreview] = useState(true);
  const [articleSearch, setArticleSearch] = useState("");
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);

  // Contextual AI state
  const [selectionRange, setSelectionRange] = useState({ start: 0, end: 0, text: "" });
  const [targetTone, setTargetTone] = useState("technical");
  const [targetDifficulty, setTargetDifficulty] = useState("intermediate");
  const [aiPreview, setAiPreview] = useState(null); // { action, originalText, suggestedText }
  const [aiLoading, setAiLoading] = useState(false);

  // Version Control state
  const [showVersions, setShowVersions] = useState(false);
  const [versions, setVersions] = useState([]);
  const [checkpointName, setCheckpointName] = useState("");
  const [compareFrom, setCompareFrom] = useState("");
  const [compareTo, setCompareTo] = useState("");
  const [diffResult, setDiffResult] = useState(null);

  const textareaRef = useRef(null);
  const lastSavedRef = useRef({ title: "", content: "" });

  const loadArticle = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await api.get(`/drafts/${id}`);
      const d = res.data;
      setTitle(d.title || "");
      setContent(d.content || "");
      setVisibility(d.visibility || "private");
      setShareSlug(d.shareSlug || null);
      lastSavedRef.current = { title: d.title || "", content: d.content || "" };
    } catch (err) {
      setError(err.response?.data?.message || "Failed to load article");
    } finally {
      setLoading(false);
    }
  }, [id]);

  const loadVersions = useCallback(async () => {
    try {
      const res = await api.get(`/drafts/${id}/versions`);
      const list = res.data.versions || [];
      setVersions(list);
      if (list.length >= 2) {
        setCompareFrom(String(list[1].versionNumber));
        setCompareTo(String(list[0].versionNumber));
      }
    } catch {
      // ignore
    }
  }, [id]);

  useEffect(() => {
    loadArticle();
    loadVersions();
  }, [loadArticle, loadVersions]);

  // Warn before closing tab with unsaved edits
  useEffect(() => {
    const onBeforeUnload = (e) => {
      if (
        title.trim() !== lastSavedRef.current.title.trim() ||
        content.trim() !== lastSavedRef.current.content.trim()
      ) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [title, content]);

  // Auto-save debounced
  useEffect(() => {
    if (!autoSaveEnabled || loading) return;
    const trimmedTitle = title.trim();
    const trimmedContent = content.trim();
    if (
      trimmedTitle === lastSavedRef.current.title.trim() &&
      trimmedContent === lastSavedRef.current.content.trim()
    ) {
      return;
    }
    if (!trimmedTitle || !trimmedContent) return;

    const timer = setTimeout(async () => {
      try {
        setAutoSaveStatus("Auto-saving...");
        await api.put(`/drafts/${id}`, {
          title: trimmedTitle,
          content: trimmedContent,
          summary: "Auto-saved revision"
        });
        lastSavedRef.current = { title: trimmedTitle, content: trimmedContent };
        setAutoSaveStatus(`Saved at ${new Date().toLocaleTimeString()}`);
        loadVersions();
      } catch {
        setAutoSaveStatus("Auto-save failed");
      }
    }, 3000);

    return () => clearTimeout(timer);
  }, [title, content, autoSaveEnabled, loading, id, loadVersions]);

  const wordCount = useMemo(
    () => (content ? content.trim().split(/\s+/).filter(Boolean).length : 0),
    [content]
  );
  const readingTime = Math.max(1, Math.ceil(wordCount / 200));

  const searchMatchesCount = useMemo(() => {
    if (!articleSearch.trim() || !content) return 0;
    const escaped = articleSearch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const matches = content.match(new RegExp(escaped, "gi"));
    return matches ? matches.length : 0;
  }, [articleSearch, content]);

  const updateContentWithHistory = (nextContent) => {
    setUndoStack((prev) => [...prev.slice(-30), content]);
    setRedoStack([]);
    setContent(nextContent);
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    setRedoStack((prev) => [...prev, content]);
    setUndoStack((prev) => prev.slice(0, -1));
    setContent(previous);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((prev) => [...prev, content]);
    setRedoStack((prev) => prev.slice(0, -1));
    setContent(next);
  };

  const handleSelectionCapture = () => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart || 0;
    const end = el.selectionEnd || 0;
    const text = content.slice(start, end);
    setSelectionRange({ start, end, text });
  };

  const triggerContextualAI = async (action) => {
    const selectedText = selectionRange.text.trim() || content.slice(0, 2000);
    if (!selectedText) return;

    try {
      setAiLoading(true);
      const res = await api.post("/ai/contextual", {
        action,
        selectedText,
        surroundingContext: content.slice(0, 2000),
        targetTone,
        targetDifficulty
      });
      setAiPreview({
        action,
        originalText: selectedText,
        suggestedText: res.data.suggestedText,
        provider: res.data.provider,
        isFullReplace: !selectionRange.text.trim()
      });
    } catch (err) {
      alert(err.response?.data?.message || "Contextual AI action failed");
    } finally {
      setAiLoading(false);
    }
  };

  const acceptAiPreview = () => {
    if (!aiPreview) return;
    if (aiPreview.isFullReplace) {
      if (!content.startsWith(aiPreview.originalText)) {
        alert("Content changed while AI suggestion was running. Please select text and re-run.");
        setAiPreview(null);
        return;
      }
      updateContentWithHistory(aiPreview.suggestedText + content.slice(aiPreview.originalText.length));
    } else {
      const updated =
        content.slice(0, selectionRange.start) +
        aiPreview.suggestedText +
        content.slice(selectionRange.end);
      updateContentWithHistory(updated);
    }
    setAiPreview(null);
  };

  const handleSaveChanges = async () => {
    if (!title.trim() || !content.trim()) {
      alert("Title and content cannot be empty");
      return;
    }
    try {
      setSaving(true);
      await api.put(`/drafts/${id}`, {
        title: title.trim(),
        content: content.trim(),
        summary: "Manual save"
      });
      lastSavedRef.current = { title: title.trim(), content: content.trim() };
      setAutoSaveStatus("Saved");
      await loadVersions();
    } catch (err) {
      alert(err.response?.data?.message || "Failed to update draft");
    } finally {
      setSaving(false);
    }
  };

  const handleCreateCheckpoint = async () => {
    if (!checkpointName.trim()) return;
    try {
      await api.put(`/drafts/${id}`, {
        title: title.trim(),
        content: content.trim(),
        checkpointName: checkpointName.trim(),
        summary: `Checkpoint: ${checkpointName.trim()}`
      });
      lastSavedRef.current = { title: title.trim(), content: content.trim() };
      setCheckpointName("");
      await loadVersions();
    } catch (err) {
      alert(err.response?.data?.message || "Failed to create checkpoint");
    }
  };

  const handleCompareVersions = async () => {
    if (!compareFrom || !compareTo) return;
    try {
      const res = await api.get(
        `/drafts/${id}/versions/compare?from=${compareFrom}&to=${compareTo}`
      );
      setDiffResult(res.data);
    } catch (err) {
      alert(err.response?.data?.message || "Comparison failed");
    }
  };

  const handleRestoreVersion = async (verNum) => {
    if (!window.confirm(`Restore version v${verNum}? This preserves all subsequent history.`)) return;
    try {
      const res = await api.post(`/drafts/${id}/versions/${verNum}/restore`);
      setTitle(res.data.draft.title);
      setContent(res.data.draft.content);
      lastSavedRef.current = {
        title: res.data.draft.title,
        content: res.data.draft.content
      };
      await loadVersions();
    } catch (err) {
      alert(err.response?.data?.message || "Restore failed");
    }
  };

  const handleToggleVisibility = async () => {
    const nextVis = visibility === "public" ? "private" : "public";
    try {
      const res = await api.patch(`/drafts/${id}/visibility`, { visibility: nextVis });
      setVisibility(res.data.visibility);
      setShareSlug(res.data.shareSlug);
    } catch (err) {
      alert(err.response?.data?.message || "Failed to update visibility");
    }
  };

  const handleExport = async (format) => {
    try {
      const res = await api.get(`/export/${id}?format=${format}`, { responseType: "blob" });
      const blobUrl = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "article"}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
    } catch {
      alert(`Failed to export ${format.toUpperCase()}`);
    }
  };

  if (loading) return <div className="workspace-page"><p className="muted-empty">Loading editor...</p></div>;
  if (error) {
    return (
      <div className="workspace-page">
        <div className="alert-banner error-banner">{error}</div>
        <button className="back-btn-link" onClick={() => navigate("/")}>← Back to Workspace</button>
      </div>
    );
  }

  return (
    <div className={`editor-workspace ${isFullscreen ? "editor-fullscreen" : ""}`}>
      {/* Top Editor Action Bar */}
      <div className="editor-topbar">
        <div className="editor-topbar-left">
          <button type="button" className="secondary-btn" onClick={() => navigate(`/draft/${id}`)}>
            ← View
          </button>
          <span className="editor-metrics-pill">
            {wordCount} words · {readingTime} min read
          </span>
          {autoSaveStatus && <span className="muted-hint">{autoSaveStatus}</span>}
        </div>

        <div className="editor-topbar-right">
          <label className="autosave-toggle">
            <input
              type="checkbox"
              checked={autoSaveEnabled}
              onChange={(e) => setAutoSaveEnabled(e.target.checked)}
            />
            <span>Auto-save</span>
          </label>

          <button type="button" className="mini-action-btn" onClick={handleUndo} disabled={undoStack.length === 0}>
            Undo
          </button>
          <button type="button" className="mini-action-btn" onClick={handleRedo} disabled={redoStack.length === 0}>
            Redo
          </button>
          <button type="button" className="mini-action-btn" onClick={() => setShowPreview((p) => !p)}>
            {showPreview ? "Hide Preview" : "Split Preview"}
          </button>
          <button type="button" className="mini-action-btn" onClick={() => setIsFullscreen((f) => !f)}>
            {isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
          </button>
          <button type="button" className="mini-action-btn" onClick={() => setShowVersions((v) => !v)}>
            <HistoryIcon /> History ({versions.length})
          </button>

          <button type="button" className="mini-action-btn" onClick={handleToggleVisibility}>
            {visibility === "public" ? <GlobeIcon /> : <LockIcon />}
            <span>{visibility === "public" ? "Public" : "Private"}</span>
          </button>

          {visibility === "public" && shareSlug && (
            <button
              type="button"
              className="mini-action-btn"
              onClick={() => {
                navigator.clipboard
                  ?.writeText(`${window.location.origin}/share/${shareSlug}`)
                  .then(() => alert("Share link copied to clipboard!"))
                  .catch(() => alert("Unable to copy share link automatically."));
              }}
            >
              Copy Share Link
            </button>
          )}

          <div className="export-dropdown-group">
            <DownloadIcon />
            {["md", "pdf", "docx", "html", "txt"].map((fmt) => (
              <button key={fmt} type="button" className="mini-action-btn" onClick={() => handleExport(fmt)}>
                {fmt.toUpperCase()}
              </button>
            ))}
          </div>

          <button type="button" className="save-draft-btn" onClick={handleSaveChanges} disabled={saving}>
            <CheckIcon /> {saving ? "Saving..." : "Save"}
          </button>
        </div>
      </div>

      {/* Title & Search Bar */}
      <div className="editor-title-row">
        <input
          className="edit-input editor-title-input"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Article Title"
        />
        <div className="search-box" style={{ width: "260px" }}>
          <SearchIcon />
          <input
            type="text"
            className="search-input"
            placeholder="Find in article..."
            value={articleSearch}
            onChange={(e) => setArticleSearch(e.target.value)}
          />
          {articleSearch && <small className="muted-hint">{searchMatchesCount}</small>}
        </div>
      </div>

      {/* Contextual AI Actions Bar */}
      <div className="contextual-ai-bar">
        <span className="contextual-label">
          <SparklesIcon className="w-4 h-4" />
          {selectionRange.text ? `Selected (${selectionRange.text.length} chars):` : "AI Actions (or highlight text):"}
        </span>
        <div className="contextual-buttons-row">
          {CONTEXTUAL_ACTIONS.map((act) => (
            <button
              key={act.key}
              type="button"
              className="mini-action-btn"
              disabled={aiLoading}
              onClick={() => triggerContextualAI(act.key)}
            >
              {act.label}
            </button>
          ))}
          <select
            className="mini-select"
            value={targetTone}
            onChange={(e) => setTargetTone(e.target.value)}
            aria-label="Target tone"
          >
            <option value="technical">Tone: Technical</option>
            <option value="tutorial">Tone: Tutorial</option>
            <option value="concise">Tone: Concise</option>
            <option value="academic">Tone: Academic</option>
          </select>
          <select
            className="mini-select"
            value={targetDifficulty}
            onChange={(e) => setTargetDifficulty(e.target.value)}
            aria-label="Target difficulty"
          >
            <option value="beginner">Depth: Beginner</option>
            <option value="intermediate">Depth: Intermediate</option>
            <option value="advanced">Depth: Advanced</option>
          </select>
        </div>
      </div>

      {/* AI Edit Preview / Accept-Reject Panel */}
      {aiPreview && (
        <div className="ai-preview-modal-card">
          <div className="ai-preview-header">
            <strong>
              AI Suggestion ({aiPreview.action.replace("_", " ")}) via {aiPreview.provider}
            </strong>
            <div style={{ display: "flex", gap: "8px" }}>
              <button type="button" className="save-draft-btn" onClick={acceptAiPreview}>
                Accept & Apply
              </button>
              <button type="button" className="danger-outline-btn" onClick={() => setAiPreview(null)}>
                Reject
              </button>
            </div>
          </div>
          <div className="ai-preview-compare">
            <div>
              <span className="muted-hint">Original</span>
              <pre className="sandbox-output">{aiPreview.originalText}</pre>
            </div>
            <div>
              <span className="muted-hint">Suggested Replacement</span>
              <pre className="sandbox-output stdout-box">{aiPreview.suggestedText}</pre>
            </div>
          </div>
        </div>
      )}

      {/* Version Control Drawer */}
      {showVersions && (
        <div className="panel-card version-drawer-card">
          <div className="version-drawer-header">
            <h3>
              <HistoryIcon /> Revision History & Diff
            </h3>
            <div className="checkpoint-form">
              <input
                type="text"
                className="edit-input"
                placeholder="Checkpoint name (e.g. Before refactor)"
                value={checkpointName}
                onChange={(e) => setCheckpointName(e.target.value)}
              />
              <button type="button" className="secondary-btn" onClick={handleCreateCheckpoint}>
                Create Checkpoint
              </button>
            </div>
          </div>

          {versions.length >= 2 && (
            <div className="compare-controls-row">
              <span>Compare:</span>
              <select className="mini-select" value={compareFrom} onChange={(e) => setCompareFrom(e.target.value)}>
                {versions.map((v) => (
                  <option key={v._id} value={v.versionNumber}>
                    v{v.versionNumber} ({v.authorType})
                  </option>
                ))}
              </select>
              <span>→</span>
              <select className="mini-select" value={compareTo} onChange={(e) => setCompareTo(e.target.value)}>
                {versions.map((v) => (
                  <option key={v._id} value={v.versionNumber}>
                    v{v.versionNumber} ({v.authorType})
                  </option>
                ))}
              </select>
              <button type="button" className="mini-action-btn" onClick={handleCompareVersions}>
                View Diff
              </button>
            </div>
          )}

          {diffResult && (
            <DiffViewer
              hunks={diffResult.hunks}
              stats={diffResult.stats}
              title={`Diff v${diffResult.from?.versionNumber} → v${diffResult.to?.versionNumber}`}
            />
          )}

          <div className="versions-list">
            {versions.map((v) => (
              <div key={v._id} className="version-row-item">
                <div>
                  <strong>v{v.versionNumber}</strong>{" "}
                  <span className="type-badge">{v.authorType}</span>{" "}
                  {v.checkpointName && <span className="status-chip status-ready">{v.checkpointName}</span>}
                  <div className="doc-row-meta">
                    <span>{v.summary}</span>
                    <span>{new Date(v.createdAt).toLocaleString()}</span>
                    <span>+{v.diffStats?.addedLines || 0} / -{v.diffStats?.removedLines || 0}</span>
                  </div>
                </div>
                <button
                  type="button"
                  className="mini-action-btn"
                  onClick={() => handleRestoreVersion(v.versionNumber)}
                >
                  Restore v{v.versionNumber}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Split-Screen Markdown Editor & Live Preview */}
      <div className={`split-editor-grid ${showPreview ? "two-cols" : "one-col"}`}>
        <div className="editor-pane">
          <div className="pane-label">Markdown Source</div>
          <textarea
            ref={textareaRef}
            className="edit-textarea split-textarea"
            value={content}
            onChange={(e) => updateContentWithHistory(e.target.value)}
            onSelect={handleSelectionCapture}
            onMouseUp={handleSelectionCapture}
            onKeyUp={handleSelectionCapture}
            placeholder="Write technical Markdown here..."
          />
        </div>

        {showPreview && (
          <div className="preview-pane">
            <div className="pane-label">Live Preview</div>
            <div className="result-body preview-scroll">
              <MarkdownRenderer content={content} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default EditDraft;
