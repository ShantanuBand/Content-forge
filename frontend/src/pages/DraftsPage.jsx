import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../services/api";
import {
  FileTextIcon,
  SearchIcon,
  ClockIcon,
  EditIcon,
  TrashIcon,
  GlobeIcon,
  LockIcon,
  SparklesIcon
} from "../components/Icons";

export default function DraftsPage() {
  const navigate = useNavigate();
  const [drafts, setDrafts] = useState([]);
  const [search, setSearch] = useState("");
  const [visibility, setVisibility] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadDrafts = async () => {
    try {
      setLoading(true);
      const res = await api.get("/drafts", {
        params: {
          limit: 50,
          ...(search.trim() ? { search: search.trim() } : {}),
          ...(visibility ? { visibility } : {})
        }
      });
      setDrafts(res.data?.drafts || []);
      setError("");
    } catch (err) {
      setError(err.response?.data?.message || "Failed to load drafts");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDrafts();
  }, [search, visibility]);

  const handleDelete = async (id, e) => {
    e.stopPropagation();
    if (!window.confirm("Delete this draft permanently?")) return;
    try {
      await api.delete(`/drafts/${id}`);
      setDrafts((prev) => prev.filter((d) => d._id !== id));
    } catch {
      alert("Failed to delete draft");
    }
  };

  return (
    <div className="workspace-page">
      <div className="page-header-bar">
        <div>
          <h1 className="page-title">
            <FileTextIcon /> Articles &amp; Drafts ({drafts.length})
          </h1>
          <p className="page-subtitle">
            Open, edit, compare versions, or export any saved technical article.
          </p>
        </div>

        <button type="button" className="orion-primary-pill-btn" onClick={() => navigate("/")}>
          <SparklesIcon className="w-4 h-4" /> New AI Article
        </button>
      </div>

      {error && <div className="alert-banner error-banner">{error}</div>}

      <div className="panel-card">
        <div className="drafts-header" style={{ marginBottom: "20px" }}>
          <div className="search-box" style={{ width: "320px" }}>
            <SearchIcon />
            <input
              type="text"
              className="search-input"
              placeholder="Search title, topic, or content..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <select
            className="mini-select"
            value={visibility}
            onChange={(e) => setVisibility(e.target.value)}
            aria-label="Filter by visibility"
          >
            <option value="">All Visibility</option>
            <option value="private">Private</option>
            <option value="public">Public</option>
          </select>
        </div>

        {loading ? (
          <p className="muted-empty">Loading drafts...</p>
        ) : drafts.length === 0 ? (
          <div className="no-drafts">
            No saved drafts found. Generate an article in Pipeline Studio to create your first draft.
          </div>
        ) : (
          <div className="draft-grid">
            {drafts.map((draft) => (
              <div
                key={draft._id}
                className="draft-card"
                onClick={() => navigate(`/draft/${draft._id}`)}
              >
                <div className="draft-card-top">
                  <div className="file-icon-badge">
                    <FileTextIcon />
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <span className="visibility-mini-badge" title={draft.visibility || "private"}>
                      {draft.visibility === "public" ? <GlobeIcon /> : <LockIcon />}
                    </span>
                    <button
                      type="button"
                      className="mini-action-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate(`/draft/${draft._id}/edit`);
                      }}
                      title="Edit in Studio"
                    >
                      <EditIcon />
                    </button>
                    <button
                      type="button"
                      className="icon-danger-btn"
                      onClick={(e) => handleDelete(draft._id, e)}
                      title="Delete draft"
                    >
                      <TrashIcon />
                    </button>
                  </div>
                </div>

                <div className="draft-card-content">
                  <h3 className="draft-card-title">{draft.title}</h3>
                  <p className="draft-card-snippet">
                    {draft.content
                      ? draft.content
                          .replace(/```[\s\S]*?```/g, "")
                          .replace(/^#+\s+/gm, "")
                          .replace(/[*`_]/g, "")
                          .replace(/\s*\n+\s*/g, " · ")
                          .slice(0, 140) + "..."
                      : "No content."}
                  </p>
                </div>

                <div className="draft-card-footer">
                  <div className="draft-time">
                    <ClockIcon />
                    <span>
                      v{draft.currentVersion || 1} · {draft.wordCount || 0} words
                    </span>
                  </div>
                  <button
                    type="button"
                    className="view-card-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      navigate(`/draft/${draft._id}`);
                    }}
                  >
                    Open
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
