<template>
  <div class="fanart-card" @click="goDetail">
    <img
      v-if="coverSrc && !imageError"
      class="fanart-image"
      :src="coverSrc"
      :alt="item.title"
      referrerpolicy="no-referrer"
      @error="imageError = true"
    />
    <div class="fanart-info">
      <div class="fanart-type">{{ typeLabel }}</div>
      <h3>{{ item.title }}</h3>
      <div v-if="tagList.length" class="fanart-tags">
        <span v-for="tag in tagList" :key="tag" class="fanart-tag">{{ tag }}</span>
      </div>
      <p class="fanart-author">作者：{{ item.author || '匿名' }}</p>
      <p v-if="item.description" class="fanart-desc">{{ item.description }}</p>
      <div class="fanart-links">
        <a v-if="item.bilibili_url" :href="item.bilibili_url" target="_blank" rel="noopener" class="link" @click.stop>B站观看</a>
        <a v-if="item.source_url" :href="item.source_url" target="_blank" rel="noopener" class="link" @click.stop>查看原帖</a>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { FANART_TYPE_LABELS } from '../../shared/constants.js';
import { SITES } from '../../shared/sites.js';

const props = defineProps({
  item: { type: Object, required: true },
});

const router = useRouter();
const imageError = ref(false);

const typeLabel = computed(() => FANART_TYPE_LABELS[props.item.type] || props.item.type || '插画');

const tagList = computed(() => {
  if (!props.item.tags) return [];
  try {
    const arr = JSON.parse(props.item.tags);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
});

const coverSrc = computed(() => {
  if (props.item.images) {
    try {
      const arr = JSON.parse(props.item.images);
      if (arr.length > 0) return arr[0];
    } catch {}
  }
  return props.item.image_url || '';
});

function goDetail() {
  // 全员站聚合来的数据带 site：跳到内容所属站点，避免本站在自己的库里查不到
  const host = SITES[props.item.site]?.origins?.[0];
  if (host && host !== window.location.host) {
    window.location.href = `https://${host}/fanart/${props.item.id}`;
    return;
  }
  router.push(`/fanart/${props.item.id}`);
}
</script>

<style scoped>
.fanart-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  margin: 6px 0 8px;
}

.fanart-tag {
  font-family: var(--font-mono);
  font-size: 0.68rem;
  color: var(--cobalt);
  padding: 2px 8px;
  border: 1px solid var(--cobalt-soft);
  border-radius: 100px;
}
</style>