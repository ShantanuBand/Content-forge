/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useState, useEffect, useCallback } from "react";
import { api, configureApiAuth } from "../services/api";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [accessToken, setAccessToken] = useState(() => localStorage.getItem("cf_access_token"));
  const [initializing, setInitializing] = useState(true);

  const clearSession = useCallback(() => {
    localStorage.removeItem("cf_access_token");
    localStorage.removeItem("cf_refresh_token");
    setAccessToken(null);
    setUser(null);
  }, []);

  useEffect(() => {
    configureApiAuth({
      getAccessToken: () => localStorage.getItem("cf_access_token"),
      setAccessToken: (tok) => setAccessToken(tok),
      handleAuthExpired: clearSession
    });
  }, [clearSession]);

  useEffect(() => {
    let mounted = true;
    async function hydrateUser() {
      const token = localStorage.getItem("cf_access_token");
      if (!token) {
        if (mounted) setInitializing(false);
        return;
      }
      try {
        const res = await api.get("/auth/me");
        if (mounted && res.data?.user) {
          setUser(res.data.user);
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
  }, [clearSession]);

  const login = async (email, password) => {
    const res = await api.post("/auth/login", { email, password });
    localStorage.setItem("cf_access_token", res.data.accessToken);
    if (res.data.refreshToken) {
      localStorage.setItem("cf_refresh_token", res.data.refreshToken);
    }
    setAccessToken(res.data.accessToken);
    setUser(res.data.user);
    return res.data.user;
  };

  const register = async (name, email, password) => {
    const res = await api.post("/auth/register", { name, email, password });
    localStorage.setItem("cf_access_token", res.data.accessToken);
    if (res.data.refreshToken) {
      localStorage.setItem("cf_refresh_token", res.data.refreshToken);
    }
    setAccessToken(res.data.accessToken);
    setUser(res.data.user);
    return res.data.user;
  };

  const logout = async () => {
    try {
      const refreshToken = localStorage.getItem("cf_refresh_token");
      await api.post("/auth/logout", refreshToken ? { refreshToken } : {});
    } catch {
      // ignore network error on logout
    } finally {
      clearSession();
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
