<template>
  <SiteComingSoon v-if="comingSoon" :site="site" />

  <template v-else>
    <CosmicBackground v-if="showBackground" />
    <SnowfallLayer v-if="showBackground" />
    <NewYearLanterns v-if="showNewYearLanterns" />
    <NavBar v-if="!hideChrome" />
    <div id="content" :class="{ 'content-full': fullBleed }">
      <RouterView />
    </div>
    <AppFooter v-if="!fullBleed" />
    <ToastContainer />
    <Live2DCompanion v-if="showCompanion" :size="260" />
  </template>
</template>

<script setup>
import { computed, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import CosmicBackground from './components/CosmicBackground.vue';
import SnowfallLayer from './components/SnowfallLayer.vue';
import NewYearLanterns from './components/NewYearLanterns.vue';
import NavBar from './components/NavBar.vue';
import AppFooter from './components/AppFooter.vue';
import ToastContainer from './components/ToastContainer.vue';
import Live2DCompanion from './components/Live2DCompanion.vue';
import SiteComingSoon from './components/SiteComingSoon.vue';
import { useSite } from './composables/useSite.js';
import { useBackgroundPreference } from './composables/useBackgroundPreference.js';
import { useNewYearEffects } from './composables/useNewYearEffects.js';
import { siteBackground } from '../shared/sites.js';

const route = useRoute();
const { site, load } = useSite();
const { backgroundEnabled } = useBackgroundPreference();
const { newYearEffectsActive } = useNewYearEffects();

// 整幅页面不渲染底部栏，也关掉站点背景的 WebGL（被全屏内容完全遮住）
const fullBleed = computed(() => Boolean(route.meta.fullBleed));
const hideChrome = computed(() => Boolean(route.meta.hideChrome));

// 站点可以用 background.enabled = false 整层关掉背景（全员站就是这样）；
// 用户在「设置 → 页面显示」里也可以关闭动态背景特效（本地偏好）。
const showBackground = computed(
  () =>
    backgroundEnabled.value &&
    !fullBleed.value &&
    siteBackground(site.value?.key).enabled !== false
);

// 每年 1 月 1 日至 2 月底挂灯笼；设置里的本地偏好可以随时关掉。
// 隐藏导航栏的彩蛋 / 错误页不挂，避免遮住这些特殊页面。
const showNewYearLanterns = computed(
  () => newYearEffectsActive.value && !hideChrome.value
);

// 未开放的子站只显示「建设中」，不加载任何现有站点的内容
const comingSoon = computed(() => Boolean(site.value) && site.value.status !== 'live');

// 桌宠按站点开关（模型是豆丁星尘，其他站默认不显示）
const showCompanion = computed(
  () =>
    Boolean(route.name) &&
    !hideChrome.value &&
    !route.meta.hideCompanion &&
    site.value?.features?.live2d !== false
);

onMounted(load);
</script>
