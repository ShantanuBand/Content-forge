import { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { api } from "../services/api";
import MarkdownRenderer from "../components/MarkdownRenderer";
import {
  EditIcon,
  TrashIcon,
  DownloadIcon,
  GlobeIcon,
  LockIcon
} from "../components/Icons";

export default function DraftDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [draft, setDraft] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const res = await api.get(`/drafts/${id}`);
        if (active) {
          setDraft(res.data);
          setError(null);
        }
      } catch (err) {
        if (active) {
          setError(err.response?.data?.message || "Article not found");
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [id]);

  const handleDelete = async () => {
    if (!window.confirm("Delete this article permanently?")) return;
    try {
      await api.delete(`/drafts/${id}`);
      navigate("/");
    } catch (err) {
      alert(err.response?.data?.message || "Failed to delete draft");
    }
  };

  const handleToggleVisibility = async () => {
    if (!draft) return;
    const nextVis = draft.visibility === "public" ? "private" : "public";
    try {
      const res = await api.patch(`/drafts/${id}/visibility`, { visibility: nextVis });
      setDraft((prev) => ({
        ...prev,
        visibility: res.data.visibility,
        shareSlug: res.data.shareSlug
      }));
    } catch (err) {
      alert(err.response?.data?.message || "Failed to toggle visibility");
    }
  };

  const handleExport = async (format) => {
    try {
      const res = await api.get(`/export/${id}?format=${format}`, { responseType: "blob" });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${(draft?.title || "article").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      alert(`Export failed for ${format}`);
    }
  };

  if (loading) {
    return (
      <div className="detail-container">
        <p className="muted-empty" style={{ paddingTop: "80px" }}>Loading article...</p>
      </div>
    );
  }

  if (error || !draft) {
    return (
      <div className="detail-container" style={{ textAlign: "center", paddingTop: "80px" }}>
        <h2 style={{ color: "#ef4444", marginBottom: "16px" }}>{error || "Article Not Found"}</h2>
        <button className="back-btn-link" onClick={() => navigate("/")}>
          ← Back to Workspace
        </button>
      </div>
    );
  }

  return (
    <div className="detail-container" style={{ maxWidth: "1060px" }}>
      <div className="detail-nav-row">
        <button className="back-btn-link" style={{ marginBottom: 0 }} onClick={() => navigate("/")}>
          ← Back to Workspace
        </button>

        <div className="export-dropdown-group">
          <DownloadIcon />
          {["md", "pdf", "docx", "html", "txt"].map((fmt) => (
            <button key={fmt} type="button" className="mini-action-btn" onClick={() => handleExport(fmt)}>
              {fmt.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      <div className="edit-card">
        <div className="result-header" style={{ flexWrap: "wrap", gap: "12px" }}>
          <div>
            <h1 className="result-title">{draft.title}</h1>
            <div className="doc-row-meta" style={{ marginTop: "6px" }}>
              <span>v{draft.currentVersion || 1}</span>
              <span>{draft.wordCount || 0} words</span>
              <span>{draft.readingTimeMinutes || 1} min read</span>
              {draft.difficulty && <span className="type-badge">{draft.difficulty}</span>}
            </div>
          </div>

          {draft.isOwner && (
            <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
              <button type="button" className="mini-action-btn" onClick={handleToggleVisibility}>
                {draft.visibility === "public" ? <GlobeIcon /> : <LockIcon />}
                <span>{draft.visibility === "public" ? "Public" : "Private"}</span>
              </button>

              {draft.visibility === "public" && draft.shareSlug && (
                <button
                  type="button"
                  className="mini-action-btn"
                  onClick={() => {
                    navigator.clipboard.writeText(`${window.location.origin}/share/${draft.shareSlug}`);
                    alert("Share link copied!");
                  }}
                >
                  Copy Share Link
                </button>
              )}

              <button
                className="view-card-btn"
                onClick={() => navigate(`/draft/${id}/edit`)}
                style={{ display: "flex", alignItems: "center", gap: "6px" }}
              >
                <EditIcon /> Studio Editor
              </button>

              <button
                className="view-card-btn"
                onClick={handleDelete}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                  background: "rgba(239, 68, 68, 0.15)",
                  borderColor: "rgba(239, 68, 68, 0.3)",
                  color: "#f87171"
                }}
              >
                <TrashIcon /> Delete
              </button>
            </div>
          )}
        </div>

        {draft.citations?.length > 0 && (
          <div className="rag-context-panel" style={{ marginBottom: "22px" }}>
            <div className="rag-context-header">
              <div className="rag-context-title">
                <span>Context Retrieved from Uploaded Document{draft.citations.length > 1 ? "s" : ""}</span>
              </div>
              <span className="rag-context-badge">
                {draft.citations.length} excerpt{draft.citations.length > 1 ? "s" : ""} combined with AI output
              </span>
            </div>
            <div className="rag-context-grid">
              {draft.citations.map((chunk, idx) => (
                <div key={chunk.chunkId || idx} className="rag-context-item">
                  <div className="rag-context-item-top">
                    <strong>{chunk.documentName}</strong>
                    {chunk.pageNumber && <span className="muted-hint">p. {chunk.pageNumber}</span>}
                  </div>
                  <p className="rag-context-excerpt">{chunk.excerpt}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="result-body">
          <MarkdownRenderer content={draft.content} />
        </div>
      </div>
    </div>
  );
}
