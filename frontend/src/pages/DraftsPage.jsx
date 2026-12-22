import { useEffect, useState, useCallback } from "react";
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
  const [totalDrafts, setTotalDrafts] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [visibility, setVisibility] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);

  const loadDrafts = useCallback(async () => {
    try {
      setLoading(true);
      const res = await api.get("/drafts", {
        params: {
          page,
          limit: 12,
          ...(debouncedSearch ? { search: debouncedSearch } : {}),
          ...(visibility ? { visibility } : {})
        }
      });
      setDrafts(res.data?.drafts || []);
      setTotalDrafts(res.data?.total ?? (res.data?.drafts?.length || 0));
      setTotalPages(res.data?.totalPages || 1);
      setError("");
    } catch (err) {
      setError(err.response?.data?.message || "Failed to load drafts");
    } finally {
      setLoading(false);
    }
  }, [page, debouncedSearch, visibility]);

  useEffect(() => {
    loadDrafts();
  }, [loadDrafts]);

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
            <FileTextIcon /> Articles &amp; Drafts ({totalDrafts})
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
            onChange={(e) => {
              setVisibility(e.target.value);
              setPage(1);
            }}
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

        {totalPages > 1 && (
          <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: "12px", marginTop: "20px" }}>
            <button
              type="button"
              className="secondary-btn"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </button>
            <span className="muted-hint">
              Page {page} of {totalPages}
            </span>
            <button
              type="button"
              className="secondary-btn"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Next
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
