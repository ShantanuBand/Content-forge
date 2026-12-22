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

async function performTokenRefresh() {
  if (!refreshPromise) {
    const storedRefresh = localStorage.getItem("cf_refresh_token");
    refreshPromise = axios
      .post(
        "/api/auth/refresh",
        storedRefresh ? { refreshToken: storedRefresh } : {},
        { withCredentials: true }
      )
      .then((res) => {
        const { accessToken, refreshToken } = res.data;
        if (accessToken) {
          localStorage.setItem("cf_access_token", accessToken);
          if (refreshToken) localStorage.setItem("cf_refresh_token", refreshToken);
          if (onTokensUpdated) onTokensUpdated(accessToken);
        }
        return accessToken;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

api.interceptors.request.use(async (config) => {
  let token = accessTokenRef ? accessTokenRef() : localStorage.getItem("cf_access_token");
  const isAuthEndpoint =
    config?.url?.includes("/auth/login") ||
    config?.url?.includes("/auth/register") ||
    config?.url?.includes("/auth/refresh") ||
    config?.url?.includes("/auth/logout");

  if (token && !isAuthEndpoint && isTokenExpiringSoon(token)) {
    try {
      const refreshed = await performTokenRefresh();
      if (refreshed) token = refreshed;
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
        const accessToken = await performTokenRefresh();
        if (accessToken) {
          originalRequest.headers.Authorization = `Bearer ${accessToken}`;
          return api(originalRequest);
        }
      } catch {
        localStorage.removeItem("cf_access_token");
        localStorage.removeItem("cf_refresh_token");
        if (onAuthExpired) onAuthExpired();
      }
    }
    return Promise.reject(error);
  }
);

export function getAuthHeaders() {
  const token = accessTokenRef ? accessTokenRef() : localStorage.getItem("cf_access_token");
  return token ? { Authorization: `Bearer ${token}` } : {};
}
