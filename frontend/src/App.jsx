import { Suspense, lazy, useState } from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ThemeProvider } from "./context/ThemeContext";
import Navbar from "./components/Navbar";
import EditorialLoader from "./components/EditorialLoader";
import "./App.css";

const WorkspaceDashboard = lazy(() => import("./pages/WorkspaceDashboard"));
const DraftsPage = lazy(() => import("./pages/DraftsPage"));
const KnowledgeBase = lazy(() => import("./pages/KnowledgeBase"));
const AuthPage = lazy(() => import("./pages/AuthPage"));
const DraftDetail = lazy(() => import("./pages/DraftDetail"));
const EditDraft = lazy(() => import("./pages/EditDraft"));
const PublicArticle = lazy(() => import("./pages/PublicArticle"));

function ProtectedRoute({ children }) {
  const { isAuthenticated, initializing } = useAuth();
  if (initializing) {
    return (
      <div className="workspace-page">
        <p className="muted-empty">Verifying session...</p>
      </div>
    );
  }
  if (!isAuthenticated) {
    return <Navigate to="/auth" replace />;
  }
  return children;
}

function AppRoutes() {
  const { isAuthenticated, initializing } = useAuth();

  return (
    <Suspense
      fallback={
        <div className="workspace-page">
          <p className="muted-empty">Loading workspace...</p>
        </div>
      }
    >
      <Routes>
        <Route
          path="/auth"
          element={
            !initializing && isAuthenticated ? <Navigate to="/" replace /> : <AuthPage />
          }
        />
        <Route path="/share/:slug" element={<PublicArticle />} />
        <Route
          path="/"
          element={
            <ProtectedRoute>
              <WorkspaceDashboard />
            </ProtectedRoute>
          }
        />
        <Route
          path="/drafts"
          element={
            <ProtectedRoute>
              <DraftsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/rag"
          element={
            <ProtectedRoute>
              <KnowledgeBase />
            </ProtectedRoute>
          }
        />
        <Route
          path="/knowledge-base"
          element={
            <ProtectedRoute>
              <KnowledgeBase />
            </ProtectedRoute>
          }
        />
        <Route
          path="/draft/:id"
          element={
            <ProtectedRoute>
              <DraftDetail />
            </ProtectedRoute>
          }
        />
        <Route
          path="/draft/:id/edit"
          element={
            <ProtectedRoute>
              <EditDraft />
            </ProtectedRoute>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}

export default function App() {
  const [showLoader, setShowLoader] = useState(true);

  return (
    <ThemeProvider>
      <AuthProvider>
        <div className="app-wrapper">
          {showLoader && <EditorialLoader onComplete={() => setShowLoader(false)} />}
          <div className="page-content">
            <Navbar />
            <AppRoutes />
          </div>
        </div>
      </AuthProvider>
    </ThemeProvider>
  );
}
