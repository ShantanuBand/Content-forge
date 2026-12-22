import axios from "axios";

let accessTokenRef = null;
let onTokensUpdated = null;
let onAuthExpired = null;

export function configureApiAuth({ getAccessToken, setAccessToken, handleAuthExpired }) {
  accessTokenRef = getAccessToken;
  onTokensUpdated = setAccessToken;
  onAuthExpired = handleAuthExpired;
}

export const api = axios.create({
  baseURL: "/api",
  withCredentials: true,
  headers: {
    "Content-Type": "application/json"
  }
});

let refreshPromise = null;

function isTokenExpiringSoon(token, bufferMs = 45000) {
  if (!token) return false;
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return false;
    const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
    return typeof payload.exp === "number" && payload.exp * 1000 <= Date.now() + bufferMs;
  } catch {
    return false;
  }
}

export async function performTokenRefresh() {
  if (!refreshPromise) {
    // Rely on HttpOnly cookie (cf_refresh_token) sent via withCredentials; never store refresh tokens in localStorage
    refreshPromise = axios
      .post("/api/auth/refresh", {}, { withCredentials: true })
      .then((res) => {
        const { accessToken, user } = res.data || {};
        if (accessToken && onTokensUpdated) {
          onTokensUpdated(accessToken, user);
        }
        return res.data;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

api.interceptors.request.use(async (config) => {
  let token = accessTokenRef ? accessTokenRef() : null;
  const isAuthEndpoint =
    config?.url?.includes("/auth/login") ||
    config?.url?.includes("/auth/register") ||
    config?.url?.includes("/auth/refresh") ||
    config?.url?.includes("/auth/logout");

  if (token && !isAuthEndpoint && isTokenExpiringSoon(token)) {
    try {
      const refreshed = await performTokenRefresh();
      if (refreshed?.accessToken) token = refreshed.accessToken;
    } catch {
      // Response interceptor handles expired/invalid refresh cleanly
    }
  }

  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    if (
      error.response?.status === 401 &&
      !originalRequest?._retry &&
      !originalRequest?.url?.includes("/auth/login") &&
      !originalRequest?.url?.includes("/auth/register") &&
      !originalRequest?.url?.includes("/auth/refresh")
    ) {
      originalRequest._retry = true;
      try {
        const refreshed = await performTokenRefresh();
        if (refreshed?.accessToken) {
          originalRequest.headers.Authorization = `Bearer ${refreshed.accessToken}`;
          return api(originalRequest);
        }
      } catch {
        if (onAuthExpired) onAuthExpired();
      }
    }
    return Promise.reject(error);
  }
);

export function getAuthHeaders() {
  const token = accessTokenRef ? accessTokenRef() : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
}
