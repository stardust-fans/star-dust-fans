import { ref } from "vue";
import { API_BASE } from "../../shared/api.js";
import { sessionCookieDomain } from "../../shared/sites.js";

export function useLogin() {
  const isLoading = ref(false);
  const error = ref(null);

  const EPOCH = "Thu, 01 Jan 1970 00:00:00 GMT";

  function setCookie(name, value, days = 7) {
    const expires = new Date(Date.now() + days * 864e5).toUTCString();
    const domain = sessionCookieDomain(window.location.hostname);
    // 先清掉只属于当前主机的同名旧 cookie，避免它排在主域 cookie 前面
    document.cookie = `${name}=; expires=${EPOCH}; path=/`;
    const scope = domain ? `; domain=${domain}` : "";
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/${scope}; SameSite=Lax${secure}`;
  }

  function getCookie(name) {
    const match = document.cookie.match(
      new RegExp("(^| )" + name + "=([^;]+)"),
    );
    if (!match) return null;
    try {
      return decodeURIComponent(match[2]);
    } catch {
      removeCookie(name);
      return null;
    }
  }

  function removeCookie(name) {
    document.cookie = `${name}=; expires=${EPOCH}; path=/`;
    const domain = sessionCookieDomain(window.location.hostname);
    if (domain) document.cookie = `${name}=; expires=${EPOCH}; path=/; domain=${domain}`;
  }

  function saveSession(data) {
    if (data.token && data.user) {
      setCookie("authToken", data.token, 7);
      setCookie("user", JSON.stringify(data.user), 7);
    }
    return data;
  }

  async function login(credentials) {
    isLoading.value = true;
    error.value = null;

    try {
      const response = await fetch(`${API_BASE}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(credentials),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Object.assign(new Error(data.error || `请求失败（HTTP ${response.status}）`), { code: data.code });
      return saveSession(data);
    } catch (err) {
      error.value = err.message || "登录失败";
      throw err;
    } finally {
      isLoading.value = false;
    }
  }

  function clearSession() {
    removeCookie("authToken");
    removeCookie("user");
  }

  function logout() {
    clearSession();
    window.location.reload();
  }

  function getUser() {
    const raw = getCookie("user");
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      removeCookie("user");
      return null;
    }
  }

  function getToken() {
    return getCookie("authToken");
  }

  function requireMfaLogin() {
    clearSession();
    const { pathname, search } = window.location;
    const query = pathname === "/login" ? new URLSearchParams(search)
      : new URLSearchParams({ return_to: pathname + search });
    if (pathname === "/login" && query.get("reauth") === "mfa") return;
    query.set("reauth", "mfa");
    window.location.replace(`/login?${query}`);
  }

  async function refreshUser() {
    const token = getToken();
    if (!token) return null;
    const response = await fetch(`${API_BASE}/user/profile`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      if (response.status === 401) {
        const data = await response.json().catch(() => ({}));
        if (data.code === "mfa_required") {
          requireMfaLogin();
          throw Object.assign(new Error(data.error || "请重新登录并完成双重验证"), { code: data.code });
        }
      }
      return null;
    }
    const profile = await response.json();
    const user = { id: profile.id, username: profile.username, display_name: profile.display_name, username_change_required: profile.username_change_required };
    setCookie("user", JSON.stringify(user), 7);
    return user;
  }

  function isAuthenticated() {
    return !!getToken();
  }

  return {
    login,
    saveSession,
    clearSession,
    logout,
    getUser,
    getToken,
    refreshUser,
    requireMfaLogin,
    isAuthenticated,
    isLoading,
    error,
  };
}
