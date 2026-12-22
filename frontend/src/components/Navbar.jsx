import { NavLink, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import {
  LogoIcon,
  DatabaseIcon,
  SparklesIcon,
  SunIcon,
  MoonIcon,
  FileTextIcon,
  BarChartIcon,
  LockIcon
} from "./Icons";

export default function Navbar() {
  const { user, isAuthenticated, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();

  const handleLogout = async () => {
    await logout();
    navigate("/auth");
  };

  return (
    <header className="orion-topbar">
      <div className="logo-brand" onClick={() => navigate("/")}>
        <LogoIcon />
        <span className="logo-text">CONTENTFORGE</span>
        <span className="brand-badge">STUDIO</span>
      </div>

      {isAuthenticated && (
        <nav className="orion-nav-pills" aria-label="Primary navigation">
          <NavLink
            to="/"
            end
            className={({ isActive }) => `orion-nav-link ${isActive ? "active" : ""}`}
          >
            <SparklesIcon className="w-4 h-4" />
            <span>Home</span>
          </NavLink>
          <NavLink
            to="/drafts"
            className={({ isActive }) => `orion-nav-link ${isActive ? "active" : ""}`}
          >
            <FileTextIcon />
            <span>Drafts</span>
          </NavLink>
          <NavLink
            to="/rag"
            className={({ isActive }) => `orion-nav-link ${isActive ? "active" : ""}`}
          >
            <DatabaseIcon />
            <span>RAG</span>
          </NavLink>
          <NavLink
            to="/analytics"
            className={({ isActive }) => `orion-nav-link ${isActive ? "active" : ""}`}
          >
            <BarChartIcon />
            <span>Analytics</span>
          </NavLink>
          <NavLink
            to="/security"
            className={({ isActive }) => `orion-nav-link ${isActive ? "active" : ""}`}
          >
            <LockIcon />
            <span>Security</span>
          </NavLink>
        </nav>
      )}

      <div className="nav-actions">
        <button
          type="button"
          className="icon-btn"
          onClick={toggleTheme}
          title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          aria-label="Toggle color theme"
        >
          {theme === "dark" ? <SunIcon /> : <MoonIcon />}
        </button>

        {isAuthenticated ? (
          <div className="user-pill-group">
            <span className="user-name-badge" title={user?.email}>
              {user?.name || user?.email}
            </span>
            <button type="button" className="orion-logout-btn" onClick={handleLogout}>
              Logout
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="orion-primary-pill-btn"
            onClick={() => navigate("/auth")}
          >
            Sign In
          </button>
        )}
      </div>
    </header>
  );
}
