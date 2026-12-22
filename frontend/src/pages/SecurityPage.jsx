import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { LockIcon, TrashIcon, ShieldCheckIcon } from "../components/Icons";

export default function SecurityPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const loadSessions = async () => {
    try {
      setLoading(true);
      const res = await api.get("/auth/sessions");
      setSessions(res.data.sessions || []);
    } catch (err) {
      setError(err.response?.data?.message || "Failed to load sessions");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSessions();
  }, []);

  const revokeSession = async (id) => {
    try {
      await api.delete(`/auth/sessions/${id}`);
      setSessions((prev) => prev.filter((s) => s.id !== id));
    } catch (err) {
      setError(err.response?.data?.message || "Failed to revoke session");
    }
  };

  const revokeAll = async () => {
    if (!window.confirm("Log out from all active devices and revoke all refresh tokens?")) return;
    try {
      await api.post("/auth/logout-all");
      await logout();
      navigate("/auth");
    } catch (err) {
      setError(err.response?.data?.message || "Failed to revoke all sessions");
    }
  };

  const claimLegacy = async () => {
    try {
      const res = await api.post("/drafts/claim-legacy");
      setMessage(res.data.message);
    } catch (err) {
      setError(err.response?.data?.message || "Failed to claim legacy drafts");
    }
  };

  return (
    <div className="workspace-page">
      <div className="page-header-bar">
        <div>
          <h1 className="page-title">
            <LockIcon /> Sessions & Account Security
          </h1>
          <p className="page-subtitle">
            Manage active refresh token sessions for <strong>{user?.email}</strong>.
          </p>
        </div>
        <div style={{ display: "flex", gap: "10px" }}>
          {user?.role === "admin" && (
            <button type="button" className="secondary-btn" onClick={claimLegacy}>
              Claim Legacy Drafts
            </button>
          )}
          <button type="button" className="danger-outline-btn" onClick={revokeAll}>
            Revoke All Sessions
          </button>
        </div>
      </div>

      {message && <div className="alert-banner success-banner">{message}</div>}
      {error && <div className="alert-banner error-banner">{error}</div>}

      <div className="panel-card">
        <h3 className="panel-section-title">
          <ShieldCheckIcon /> Active Refresh Token Sessions ({sessions.length})
        </h3>
        {loading ? (
          <p className="muted-empty">Loading sessions...</p>
        ) : sessions.length === 0 ? (
          <p className="muted-empty">No active sessions found.</p>
        ) : (
          <div className="docs-table-list">
            {sessions.map((s) => (
              <div key={s.id} className="doc-row-item">
                <div>
                  <div className="doc-row-title">
                    {s.userAgent || "Browser / API Session"}{" "}
                    {s.isCurrent && <span className="status-chip status-ready">Current</span>}
                  </div>
                  <div className="doc-row-meta">
                    <span>IP: {s.ipAddress || "Unknown"}</span>
                    <span>Created: {new Date(s.createdAt).toLocaleString()}</span>
                    <span>Expires: {new Date(s.expiresAt).toLocaleDateString()}</span>
                  </div>
                </div>
                <button
                  type="button"
                  className="icon-danger-btn"
                  onClick={() => revokeSession(s.id)}
                  title="Revoke session"
                >
                  <TrashIcon />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
