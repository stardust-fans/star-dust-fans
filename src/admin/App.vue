<template>
  <div v-if="!profileLoaded" class="admin-gate">正在加载登录状态…</div>
  <LoginPanel v-else-if="!isAuthenticated" @authenticated="onAuthenticated" />
  <template v-else>
    <Sidebar :sidebar-open="sidebarOpen" @close-sidebar="sidebarOpen = false" />
    <div class="main-content">
      <TopBar @toggle-sidebar="sidebarOpen = !sidebarOpen" />
      <router-view v-if="can(scopeOfRoute(route.name))" v-slot="{ Component }">
        <component :is="Component" @expired="expire" />
      </router-view>
    </div>
  </template>
  <ToastContainer />
</template>
<script setup>
import { ref, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAdminAuth } from './composables/useAdminAuth.js';
import { NAV_ITEMS, scopeOfRoute } from './navItems.js';
import LoginPanel from './components/LoginPanel.vue';
import Sidebar from './components/Sidebar.vue';
import TopBar from './components/TopBar.vue';
import ToastContainer from './components/ToastContainer.vue';
const { isAuthenticated, profileLoaded, can, fetchMe, authenticated, expire } = useAdminAuth();
const route = useRoute();
const router = useRouter();
const sidebarOpen = ref(false);
function checkRoute() {
  const scope = scopeOfRoute(route.name);
  if (scope && !can(scope)) {
    const fallback = NAV_ITEMS.find((item) => can(item.scope));
    router.replace({ name: fallback?.key || 'security' });
  }
}
function onAuthenticated(profile) {
  sidebarOpen.value = false;
  authenticated(profile);
  checkRoute();
}
onMounted(async () => { if (await fetchMe()) checkRoute(); });
</script>
<style scoped>
.admin-gate { display: grid; place-items: center; min-height: 100vh; color: var(--ink-soft); }
</style>
