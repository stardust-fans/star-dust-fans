import { computed, ref } from 'vue';
import { API_BASE } from '../../shared/api.js';
import { adminHasPermission, adminIsSuper } from '../../shared/adminPermissions.js';

const admin = ref(null);
const profileLoaded = ref(false);
const isAuthenticated = computed(() => Boolean(admin.value));
const isSuperAdmin = computed(() => adminIsSuper(admin.value));

function authenticated(profile) {
  admin.value = profile;
  profileLoaded.value = true;
}

function expire() {
  authenticated(null);
}

async function fetchMe() {
  try {
    const res = await fetch(`${API_BASE}/admin/me`, { cache: 'no-store' });
    authenticated(res.ok ? await res.json() : null);
  } catch {
    expire();
  }
  return admin.value;
}

async function logout() {
  const res = await fetch(`${API_BASE}/admin/auth/logout`, { method: 'POST' });
  if (!res.ok) throw new Error('未能退出登录，请重试');
  expire();
}

function can(scope) {
  return adminHasPermission(admin.value, scope);
}

export function useAdminAuth() {
  return { admin, profileLoaded, isAuthenticated, isSuperAdmin, can, authenticated, expire, logout, fetchMe };
}
