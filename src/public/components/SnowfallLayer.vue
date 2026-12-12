<template>
  <div id="snowfall" aria-hidden="true"></div>
</template>

<script setup>
import { onMounted, onBeforeUnmount } from 'vue';
import snowfall from '@erikwatson/snowfall';
import { useSite } from '../composables/useSite.js';
import { siteBackground } from '../../shared/sites.js';

const { site } = useSite();

let running = false;

function reducedMotion() {
  return typeof window !== 'undefined'
    && window.matchMedia
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function startSnow() {
  if (running) return;
  if (reducedMotion()) return;
  const config = siteBackground(site.value?.key).snow;
  if (!config || config.enabled === false) return;
  try {
    snowfall.start({
      layers: [
        {
          colour: config.colour || '#ffffff',
          density: config.density ?? 90,
        },
      ],
    });
    running = true;
  } catch (error) {
    console.warn('❄ 雪花层启动失败:', error.message);
  }
}

function stopSnow() {
  if (!running) return;
  try {
    snowfall.stop();
  } catch {
    // 库内部已经停了就忽略
  }
  running = false;
}

// 页面不可见时停掉，回来再开（和背景粒子层的行为保持一致）
function handleVisibility() {
  if (document.hidden) stopSnow();
  else startSnow();
}

onMounted(() => {
  startSnow();
  document.addEventListener('visibilitychange', handleVisibility);
});

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', handleVisibility);
  stopSnow();
});
</script>
