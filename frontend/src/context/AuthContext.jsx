/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useState, useEffect, useCallback, useRef } from "react";
import { api, configureApiAuth, performTokenRefresh } from "../services/api";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [accessToken, setAccessToken] = useState(null);
  const [initializing, setInitializing] = useState(true);
  const accessTokenRef = useRef(null);

  const applyAccessToken = useCallback((tok) => {
    accessTokenRef.current = tok || null;
    setAccessToken(tok || null);
  }, []);

  const clearSession = useCallback(() => {
    // Remove any legacy tokens previously persisted in localStorage
    localStorage.removeItem("cf_access_token");
    localStorage.removeItem("cf_refresh_token");
    accessTokenRef.current = null;
    setAccessToken(null);
    setUser(null);
  }, []);

  useEffect(() => {
    configureApiAuth({
      getAccessToken: () => accessTokenRef.current,
      setAccessToken: (tok, nextUser) => {
        applyAccessToken(tok);
        if (nextUser) setUser(nextUser);
      },
      handleAuthExpired: clearSession
    });
  }, [applyAccessToken, clearSession]);

  // Synchronize logout across open browser tabs without storing tokens in localStorage
  useEffect(() => {
    const onStorage = (event) => {
      if (event.key === "cf_logout_event") {
        clearSession();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [clearSession]);

  useEffect(() => {
    let mounted = true;
    async function hydrateUser() {
      try {
        // Purge legacy localStorage tokens from older builds
        localStorage.removeItem("cf_access_token");
        localStorage.removeItem("cf_refresh_token");
        const data = await performTokenRefresh();
        if (mounted && data?.user) {
          applyAccessToken(data.accessToken);
          setUser(data.user);
        }
      } catch {
        if (mounted) clearSession();
      } finally {
        if (mounted) setInitializing(false);
      }
    }
    hydrateUser();
    return () => {
      mounted = false;
    };
  }, [applyAccessToken, clearSession]);

  const login = async (email, password) => {
    const res = await api.post("/auth/login", { email, password });
    applyAccessToken(res.data.accessToken);
    setUser(res.data.user);
    return res.data.user;
  };

  const register = async (name, email, password) => {
    const res = await api.post("/auth/register", { name, email, password });
    applyAccessToken(res.data.accessToken);
    setUser(res.data.user);
    return res.data.user;
  };

  const logout = async () => {
    try {
      await api.post("/auth/logout", {});
    } catch {
      // ignore network error on logout
    } finally {
      clearSession();
      try {
        localStorage.setItem("cf_logout_event", String(Date.now()));
      } catch {
        // ignore storage restrictions
      }
    }
  };

  const updatePreferences = async (prefs) => {
    const res = await api.patch("/auth/preferences", prefs);
    setUser(res.data.user);
    return res.data.user;
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        accessToken,
        initializing,
        isAuthenticated: Boolean(user),
        login,
        register,
        logout,
        updatePreferences
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
