<template>
  <div>
    <div class="page-header" style="display:flex; justify-content:space-between; align-items:center;">
      <div>
        <span class="eyebrow page-eyebrow">03 · Archive</span>
        <h1 class="page-title">同人</h1>
        <p class="page-subtitle">
          来自吸尘器的爱<template v-if="filteredItems.length"> · 共 {{ filteredItems.length }} 件作品</template>
        </p>
        <p class="guide-entry">
          <RouterLink to="/guide" class="guide-link">投稿指南</RouterLink>
        </p>
      </div>
      <button class="btn-hero-primary" @click="showModal = true">发布同人</button>
    </div>

    <!-- 搜索 + 标签筛选 -->
    <div class="filter-bar">
      <input
        v-model="searchQuery"
        type="text"
        placeholder="搜索标题 / 作者…"
        class="search-input"
      />
      <div class="tag-tabs">
        <button
          class="tag-tab"
          :class="{ active: activeTag === '' }"
          @click="selectTag('')"
        >
          全部
        </button>
        <button
          v-for="tag in tags"
          :key="tag.id"
          class="tag-tab"
          :class="{ active: activeTag === tag.name }"
          @click="selectTag(tag.name)"
        >
          {{ tag.name }}
        </button>
      </div>
    </div>

    <div v-if="filteredItems.length > 0" class="card-grid">
      <FanartCard v-for="item in filteredItems" :key="item.id" :item="item" />
    </div>
    <EmptyState v-else message="没有找到匹配的同人作品" />

    <FanartContribute
      v-if="showModal"
      @close="showModal = false"
      @success="refresh"
    />
  </div>
</template>

<script setup>
import { ref, computed, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { fetchAPI } from '../../shared/api.js';
import FanartCard from '../components/FanartCard.vue';
import EmptyState from '../components/EmptyState.vue';
import FanartContribute from '../components/FanartContribute.vue';

const route = useRoute();
const router = useRouter();
const items = ref([]);
const tags = ref([]);
const showModal = ref(false);
const searchQuery = ref('');
// 详情页的标签点击会带 ?tag=xxx 过来，直接落到对应筛选
const activeTag = ref(typeof route.query.tag === 'string' ? route.query.tag : '');

watch(
  () => route.query.tag,
  (tag) => {
    activeTag.value = typeof tag === 'string' ? tag : '';
  }
);

// 点标签时同步到地址栏，刷新 / 返回也能保持筛选
function selectTag(name) {
  activeTag.value = name;
  const query = { ...route.query };
  if (name) query.tag = name;
  else delete query.tag;
  router.replace({ path: '/fanart', query });
}

function getItemTags(item) {
  if (!item.tags) return [];
  try {
    const arr = JSON.parse(item.tags);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

const filteredItems = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return items.value.filter((item) => {
    // 标签筛选：作品 type 命中，或者 tags 数组包含
    if (activeTag.value) {
      const itemTags = getItemTags(item);
      const matchType = item.type === activeTag.value;
      const matchTag = itemTags.includes(activeTag.value);
      if (!matchType && !matchTag) return false;
    }
    // 搜索：标题或作者包含关键词
    if (q) {
      const title = (item.title || '').toLowerCase();
      const author = (item.author || '').toLowerCase();
      if (!title.includes(q) && !author.includes(q)) return false;
    }
    return true;
  });
});

async function loadItems() {
  try {
    const [listData, tagsData] = await Promise.all([
      fetchAPI('/fanart'),
      fetchAPI('/tags'),
    ]);
    items.value = Array.isArray(listData) ? listData : [];
    tags.value = Array.isArray(tagsData) ? tagsData : [];
  } catch (e) {
    console.error('加载同人数据失败:', e);
  }
}

function refresh() {
  loadItems();
}

onMounted(loadItems);
</script>

<style scoped>
.filter-bar {
  margin-bottom: 24px;
  padding: 16px 20px;
  background: var(--paper-raised);
  border: 1px solid var(--line);
  border-radius: var(--radius);
}

.search-input {
  width: 100%;
  min-height: var(--control-height);
  padding: 10px 14px 10px 42px;
  background-color: var(--paper);
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='18' height='18' viewBox='0 0 18 18'%3E%3Ccircle cx='7.5' cy='7.5' r='5' fill='none' stroke='%2385889f' stroke-width='1.5'/%3E%3Cpath d='M11.5 11.5 16 16' fill='none' stroke='%2385889f' stroke-width='1.5' stroke-linecap='round'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: 14px center;
  background-size: 18px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  color: var(--ink);
  font-family: var(--font-body);
  font-size: 0.92rem;
  margin-bottom: 12px;
  transition: border-color 0.18s var(--ease), box-shadow 0.18s var(--ease);
}

.search-input::placeholder {
  color: var(--ink-faint);
  opacity: 1;
}

.search-input:hover {
  border-color: var(--line-strong);
}

.search-input:focus {
  outline: none;
  border-color: var(--cobalt);
  box-shadow: var(--control-ring);
}

.tag-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.tag-tab {
  display: inline-flex;
  align-items: center;
  min-height: 32px;
  padding: 0 14px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: transparent;
  color: var(--ink-muted);
  font-family: var(--font-body);
  font-size: 0.82rem;
  letter-spacing: 0.01em;
  cursor: pointer;
  transition: border-color 0.18s var(--ease), color 0.18s var(--ease), background 0.18s var(--ease);
}

.tag-tab:hover {
  border-color: var(--line-strong);
  color: var(--ink);
}

.tag-tab.active {
  border-color: var(--cobalt);
  color: var(--cobalt);
  background: var(--cobalt-wash);
}

.tag-tab:focus-visible {
  outline: 2px solid var(--cobalt-soft);
  outline-offset: 2px;
}
</style>