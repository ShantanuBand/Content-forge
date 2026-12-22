import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../services/api";
import {
  FileTextIcon,
  SearchIcon,
  ClockIcon,
  MoreVerticalIcon,
  EditIcon,
  TrashIcon,
  GlobeIcon,
  LockIcon
} from "./Icons";

function getRelativeTime(dateString) {
  if (!dateString) return "Recently";
  const date = new Date(dateString);
  const now = new Date();
  const diffInSeconds = Math.floor((now - date) / 1000);

  if (diffInSeconds < 60) return "Just now";
  const diffInMinutes = Math.floor(diffInSeconds / 60);
  if (diffInMinutes < 60) return `${diffInMinutes} min ago`;
  const diffInHours = Math.floor(diffInMinutes / 60);
  if (diffInHours < 24) return `${diffInHours} ${diffInHours === 1 ? "hour" : "hours"} ago`;
  const diffInDays = Math.floor(diffInHours / 24);
  return `${diffInDays} ${diffInDays === 1 ? "day" : "days"} ago`;
}

export default function DraftList({ drafts = [], setDrafts, totalCount = null }) {
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState("");
  const [activeMenuId, setActiveMenuId] = useState(null);
  const sectionRef = useRef(null);

  useEffect(() => {
    const handleOutsideClick = (event) => {
      if (activeMenuId && sectionRef.current && !sectionRef.current.contains(event.target)) {
        setActiveMenuId(null);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [activeMenuId]);

  const handleDelete = async (id, e) => {
    if (e) e.stopPropagation();
    setActiveMenuId(null);
    if (!window.confirm("Delete this article and its revision history?")) return;

    try {
      await api.delete(`/drafts/${id}`);
      if (typeof setDrafts === "function") {
        setDrafts((prev) => (Array.isArray(prev) ? prev.filter((d) => d._id !== id) : []));
      }
    } catch {
      alert("Failed to delete draft");
    }
  };

  const handleEdit = (id, e) => {
    if (e) e.stopPropagation();
    setActiveMenuId(null);
    navigate(`/draft/${id}/edit`);
  };

  const safeDrafts = Array.isArray(drafts) ? drafts : [];

  const filteredDrafts = safeDrafts
    .filter((draft) => {
      if (!draft) return false;
      const query = searchQuery.toLowerCase();
      return (
        (draft.title && draft.title.toLowerCase().includes(query)) ||
        (draft.content && draft.content.toLowerCase().includes(query))
      );
    })
    .slice(0, 6);

  return (
    <section ref={sectionRef} className="drafts-section">
      <div className="drafts-header">
        <div className="drafts-title-group">
          <h2>Your Articles & Drafts</h2>
          <p>
            {safeDrafts.length === 0
              ? "Your saved technical articles and drafts."
              : `Showing ${filteredDrafts.length} of ${totalCount ?? safeDrafts.length} technical article${(totalCount ?? safeDrafts.length) === 1 ? "" : "s"}.`}
          </p>
        </div>

        <div className="search-box">
          <SearchIcon className="search-icon" />
          <input
            type="text"
            className="search-input"
            placeholder="Search articles..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
      </div>

      {filteredDrafts.length === 0 ? (
        <div className="no-drafts">
          {searchQuery
            ? `No articles found matching "${searchQuery}"`
            : "No articles saved yet. Generate your first technical article above!"}
        </div>
      ) : (
        <div className="draft-grid">
          {filteredDrafts.map((draft) => (
            <div
              key={draft._id}
              className="draft-card"
              onClick={() => navigate(`/draft/${draft._id}`)}
            >
              <div className="draft-card-top">
                <div className="file-icon-badge">
                  <FileTextIcon />
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "8px", position: "relative" }}>
                  <span className="visibility-mini-badge" title={draft.visibility || "private"}>
                    {draft.visibility === "public" ? <GlobeIcon /> : <LockIcon />}
                  </span>

                  <button
                    className="menu-trigger"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveMenuId(activeMenuId === draft._id ? null : draft._id);
                    }}
                    title="Options"
                  >
                    <MoreVerticalIcon />
                  </button>

                  {activeMenuId === draft._id && (
                    <div
                      className="dropdown-popover"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        className="dropdown-item"
                        onClick={(e) => handleEdit(draft._id, e)}
                      >
                        <EditIcon /> Edit
                      </button>
                      <button
                        className="dropdown-item delete"
                        onClick={(e) => handleDelete(draft._id, e)}
                      >
                        <TrashIcon /> Delete
                      </button>
                    </div>
                  )}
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
                    : "No description provided."}
                </p>
              </div>

              <div className="draft-card-footer">
                <div className="draft-time">
                  <ClockIcon />
                  <span>
                    {getRelativeTime(draft.createdAt)} · v{draft.currentVersion || 1}
                  </span>
                </div>

                <button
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
    </section>
  );
}
