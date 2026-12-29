<template>
  <div class="topbar">
    <div>
      <button class="hamburger" aria-label="切换导航" @click="$emit('toggle-sidebar')">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path d="M3 5h18M3 12h18M3 19h18" />
        </svg>
      </button>
      <h1><img class="brand-logo" src="/logo.svg" alt="" />{{ adminSite.name }}粉丝站 <span>· 后台管理</span></h1>
      <div class="subtitle">{{ title }}</div>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { adminSite } from '../site.js';

defineEmits(['toggle-sidebar']);

const route = useRoute();

const titles = {
  songs: '管理歌曲数据',
  daily: '管理吸尘器日报',
  fanart: '管理同人作品',
  shop: '管理量贩商品',
  lyrics: '全站歌词黑名单',
  tags: '管理分类标签',
  pending: '审核投稿',
  thanks: '特别感谢名单',
  'audit-log': '安全记录',
  admins: '管理员账户',
  idp: '身份服务',
  security: '个人安全',
};

const title = computed(() => titles[route.name] || '');
</script>
