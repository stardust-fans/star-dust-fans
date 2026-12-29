<template>
  <nav class="navbar">
    <div class="nav-container">
      <RouterLink to="/" class="nav-brand">
        <img
          class="nav-brand-logo"
          src="/logo.svg"
          alt=""
          width="26"
          height="26"
        />
        {{ brandName }}
        <span
          class="nav-brand-mark"
          role="button"
          tabindex="0"
          title="切换站点"
          @click.prevent.stop="openStations"
          @keydown.enter.prevent.stop="openStations"
          @keydown.space.prevent.stop="openStations"
        >{{ copy.mark }}</span>
        <span v-if="siteHint" class="nav-brand-site">{{ siteHint }}</span>
      </RouterLink>
      <ul id="site-nav-menu" class="nav-menu" :class="{ open: menuOpen }">
        <li><RouterLink to="/" @click="closeMenu">{{ copy.nav.home }}</RouterLink></li>
        <li><RouterLink to="/videos" @click="closeMenu">{{ copy.nav.videos }}</RouterLink></li>
        <li><RouterLink to="/lyrics" @click="closeMenu">{{ copy.nav.lyrics }}</RouterLink></li>
        <li><RouterLink to="/fanart" @click="closeMenu">{{ copy.nav.fanart }}</RouterLink></li>
        <li><RouterLink to="/shop" @click="closeMenu">{{ copy.nav.shop }}</RouterLink></li>
        <li><RouterLink to="/daily" @click="closeMenu">{{ copy.nav.daily }}</RouterLink></li>
        <li><RouterLink to="/starmap" @click="closeMenu">{{ copy.nav.starmap }}</RouterLink></li>
        <li><RouterLink to="/omew" @click="closeMenu">{{ copy.nav.forum }}</RouterLink></li>
        <li><RouterLink to="/about" @click="closeMenu">{{ copy.nav.about }}</RouterLink></li>
        <li v-if="!user">
          <RouterLink to="/login" @click="closeMenu">登录</RouterLink>
        </li>
        <li v-else>
          <RouterLink to="/user" class="nav-user" @click="closeMenu">
            {{ user.display_name || user.username }}
          </RouterLink>
        </li>
      </ul>
      <button
        type="button"
        class="nav-toggle"
        aria-label="菜单"
        aria-controls="site-nav-menu"
        :aria-expanded="menuOpen"
        @click="menuOpen = !menuOpen"
      >
        <span></span><span></span><span></span>
      </button>
    </div>
  </nav>

  <StationSwitcher v-model:open="stationsOpen" />
</template>

<script setup>
import { ref, computed, watch, onMounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useLogin } from "../composables/useLogin.js";
import { useSite } from "../composables/useSite.js";
import StationSwitcher from "./StationSwitcher.vue";
import { siteCopy, DEFAULT_SITE } from "../../shared/sites.js";

const route = useRoute();
const router = useRouter();
const menuOpen = ref(false);
const stationsOpen = ref(false);
const { getUser, refreshUser } = useLogin();
const { site } = useSite();

// 导航文案随站点走，没写 copy 的站回落尘站
const copy = computed(() => siteCopy(site.value?.key));

// 品牌名也跟着站点走（默认站是「星尘」）
// 品牌名默认用站名；copy.brandName 可以固定成别的（全员站就固定显示星尘粉丝站）
const brandName = computed(() => copy.value.brandName || site.value?.name || "星尘");

// 子站才提示「您当前在 XX 站点」，默认站不显示
const siteHint = computed(() => {
  const current = site.value;
  if (!current || current.key === DEFAULT_SITE) return "";
  // copy.siteHint 可整句覆盖（全员站用的是「你当前在全员站点」）
  return copy.value.siteHint || `（您当前在${current.name}站点）`;
});

function openStations() {
  stationsOpen.value = true;
}

const user = ref(getUser());

onMounted(async () => {
  const current = await refreshUser().catch((error) => {
    if (error.code === "mfa_required") {
      user.value = null;
    }
    return null;
  });
  if (current) {
    user.value = current;
    if (current.username_change_required && !["login", "register", "change-username"].includes(route.name)) {
      router.replace({ name: "change-username", query: { return_to: route.fullPath } });
    }
  }
});

function closeMenu() {
  menuOpen.value = false;
}

watch(
  () => route.fullPath,
  () => {
    menuOpen.value = false;
  },
);
</script>
