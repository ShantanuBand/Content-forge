import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { LogoIcon, SparklesIcon, ArrowRightIcon } from "../components/Icons";

export default function AuthPage() {
  const { login, register } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    try {
      setLoading(true);
      if (mode === "login") {
        await login(email.trim(), password);
      } else {
        await register(name.trim(), email.trim(), password);
      }
      navigate("/");
    } catch (err) {
      const apiDetails = err.response?.data?.details;
      if (Array.isArray(apiDetails) && apiDetails.length > 0) {
        setError(apiDetails.map((d) => d.message).join(". "));
      } else {
        setError(err.response?.data?.message || "Authentication failed");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleInstantWorkspace = async () => {
    setError("");
    try {
      setLoading(true);
      const randBytes = new Uint8Array(12);
      window.crypto.getRandomValues(randBytes);
      const randHex = Array.from(randBytes, (b) => b.toString(16).padStart(2, "0")).join("");
      const uniqueSuffix = randHex.slice(0, 8);
      await register(
        "Demo Architect",
        `architect.${uniqueSuffix}@contentforge.local`,
        `Cf!${randHex}`
      );
      navigate("/");
    } catch (err) {
      setError(err.response?.data?.message || "Could not provision workspace session");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="orion-auth-split">
      {/* Left: Visual Orion Pipeline Showcase */}
      <div className="orion-auth-showcase">
        <div className="orion-auth-showcase-top">
          <span className="orion-eyebrow">INTELLIGENT CONTENT PLATFORM</span>
          <h1 className="orion-showcase-title">
            Multi-Agent AI Pipeline &amp; RAG Studio
          </h1>
          <p className="orion-showcase-sub">
            Uploaded document context combined with AI synthesis, real-time streaming, and draft versioning.
          </p>
        </div>

        {/* Mini Orion Sankey Visual Preview (percentage-aligned so ribbons always tuck cleanly under cards) */}
        <div className="orion-mini-sankey">
          <svg viewBox="0 0 600 250" className="orion-ribbons-svg" preserveAspectRatio="none">
            <defs>
              <linearGradient id="auth-b-c" gradientUnits="userSpaceOnUse" x1="125" y1="0" x2="240" y2="0">
                <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.82" />
                <stop offset="100%" stopColor="#fb7185" stopOpacity="0.82" />
              </linearGradient>
              <linearGradient id="auth-c-p" gradientUnits="userSpaceOnUse" x1="355" y1="0" x2="462" y2="0">
                <stop offset="0%" stopColor="#fb7185" stopOpacity="0.82" />
                <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0.85" />
              </linearGradient>
            </defs>
            {[
              { d: "M 130 116 C 185 116, 185 42, 236 42", grad: "url(#auth-b-c)", pulse: "#7dd3fc", delay: "0s" },
              { d: "M 130 125 C 185 125, 185 125, 236 125", grad: "url(#auth-b-c)", pulse: "#93c5fd", delay: "0.4s" },
              { d: "M 130 134 C 185 134, 185 208, 236 208", grad: "url(#auth-b-c)", pulse: "#fda4af", delay: "0.8s" },
              { d: "M 358 38 C 408 38, 408 38, 458 38", grad: "url(#auth-c-p)", pulse: "#f9a8d4", delay: "0.25s" },
              { d: "M 358 50 C 408 50, 408 120, 458 120", grad: "url(#auth-c-p)", pulse: "#c4b5fd", delay: "0.55s" },
              { d: "M 358 120 C 408 120, 408 48, 458 48", grad: "url(#auth-c-p)", pulse: "#f9a8d4", delay: "0.85s" },
              { d: "M 358 128 C 408 128, 408 128, 458 128", grad: "url(#auth-c-p)", pulse: "#c4b5fd", delay: "1.1s" },
              { d: "M 358 204 C 408 204, 408 136, 458 136", grad: "url(#auth-c-p)", pulse: "#a5b4fc", delay: "0.65s" },
              { d: "M 358 212 C 408 212, 408 212, 458 212", grad: "url(#auth-c-p)", pulse: "#a5b4fc", delay: "1.25s" }
            ].map((rc, i) => (
              <g key={i}>
                <path d={rc.d} className="sankey-ribbon ribbon-active" stroke={rc.grad} />
                <path d={rc.d} className="sankey-sheen-stream" stroke={rc.pulse} style={{ animationDelay: rc.delay }} />
                <path d={rc.d} className="sankey-light-packet" stroke={rc.pulse} style={{ animationDelay: rc.delay }} />
              </g>
            ))}
          </svg>

          <div className="flow-rect-node theme-blue" style={{ left: "2%", top: "32%", width: "21%" }}>
            <span className="flow-rect-title">RAG Docs</span>
            <span className="flow-rect-metric">384d</span>
            <span className="flow-rect-sub">Vector Search</span>
          </div>

          <div className="flow-rect-node theme-coral" style={{ left: "38%", top: "5%", width: "23%" }}>
            <span className="flow-rect-title">Planning</span>
            <span className="flow-rect-sub">Outline Agent</span>
          </div>
          <div className="flow-rect-node theme-coral" style={{ left: "38%", top: "38%", width: "23%" }}>
            <span className="flow-rect-title">Writing</span>
            <span className="flow-rect-sub">SSE Stream</span>
          </div>
          <div className="flow-rect-node theme-coral" style={{ left: "38%", top: "71%", width: "23%" }}>
            <span className="flow-rect-title">Verification</span>
            <span className="flow-rect-sub">Claim Audit</span>
          </div>

          <div className="flow-rect-node theme-purple" style={{ left: "75%", top: "5%", width: "23%" }}>
            <span className="flow-rect-title">Sandbox</span>
            <span className="flow-rect-sub">JS / Py / TS</span>
          </div>
          <div className="flow-rect-node theme-purple" style={{ left: "75%", top: "38%", width: "23%" }}>
            <span className="flow-rect-title">Editor</span>
            <span className="flow-rect-sub">Doc + AI Blend</span>
          </div>
          <div className="flow-rect-node theme-indigo" style={{ left: "75%", top: "71%", width: "23%" }}>
            <span className="flow-rect-title">Publish</span>
            <span className="flow-rect-sub">PDF / DOCX</span>
          </div>
        </div>
      </div>

      {/* Right: Crisp Dark Auth Card */}
      <div className="auth-card">
        <div className="auth-card-header">
          <div className="auth-logo-row">
            <LogoIcon />
            <h2>Access Studio</h2>
          </div>
          <p className="auth-subtitle">
            {mode === "login"
              ? "Sign in to open your RAG Knowledge Base and Multi-Agent Pipeline."
              : "Create an authenticated account with isolated document & article storage."}
          </p>
        </div>

        <div className="auth-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "login"}
            className={`auth-tab-btn ${mode === "login" ? "active" : ""}`}
            onClick={() => {
              setMode("login");
              setError("");
            }}
          >
            Sign In
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "register"}
            className={`auth-tab-btn ${mode === "register" ? "active" : ""}`}
            onClick={() => {
              setMode("register");
              setError("");
            }}
          >
            Create Account
          </button>
        </div>

        {error && <div className="alert-banner error-banner">{error}</div>}

        <form onSubmit={handleSubmit} className="auth-form">
          {mode === "register" && (
            <div className="form-field">
              <label htmlFor="auth-name">Full Name</label>
              <input
                id="auth-name"
                type="text"
                className="edit-input"
                placeholder="Ada Lovelace"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                minLength={2}
              />
            </div>
          )}

          <div className="form-field">
            <label htmlFor="auth-email">Email Address</label>
            <input
              id="auth-email"
              type="email"
              className="edit-input"
              placeholder="you@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          <div className="form-field">
            <label htmlFor="auth-password">Password</label>
            <input
              id="auth-password"
              type="password"
              className="edit-input"
              placeholder={mode === "register" ? "Min 8 chars with letter & number" : "••••••••"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={mode === "register" ? 8 : 1}
            />
          </div>

          <button type="submit" className="orion-primary-pill-btn auth-submit-btn" disabled={loading}>
            <SparklesIcon className="w-4 h-4" />
            <span>
              {loading
                ? "Authenticating..."
                : mode === "login"
                  ? "Sign In to Workspace"
                  : "Create Workspace Account"}
            </span>
          </button>
        </form>

        <div className="auth-divider">
          <span>or</span>
        </div>

        <button
          type="button"
          className="orion-instant-btn"
          onClick={handleInstantWorkspace}
          disabled={loading}
        >
          <span>Launch Instant Workspace Session</span>
          <ArrowRightIcon />
        </button>

        <div className="auth-security-note">
          <span>Sign in or launch an instant session to access Home, Drafts, and RAG.</span>
        </div>
      </div>
    </div>
  );
}
