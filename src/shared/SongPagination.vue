<template>
  <nav v-if="total > 0" class="song-pagination" aria-label="歌曲分页">
    <span class="page-summary" aria-live="polite">共 {{ total }} 首 · 第 {{ page }} / {{ pageCount }} 页</span>
    <div class="page-buttons">
      <button type="button" :disabled="disabled || page <= 1" @click="$emit('update:page', page - 1)">上一页</button>
      <template v-for="(item, index) in pages" :key="index">
        <span v-if="item === '…'" class="page-ellipsis">…</span>
        <button v-else type="button" :aria-label="`第 ${item} 页`" :aria-current="item === page ? 'page' : undefined"
          :disabled="disabled" @click="$emit('update:page', item)">{{ item }}</button>
      </template>
      <button type="button" :disabled="disabled || page >= pageCount" @click="$emit('update:page', page + 1)">下一页</button>
    </div>
  </nav>
</template>

<script setup>
import { computed } from 'vue';

const props = defineProps({
  page: { type: Number, required: true },
  pageCount: { type: Number, required: true },
  total: { type: Number, required: true },
  disabled: { type: Boolean, default: false },
});
defineEmits(['update:page']);

const pages = computed(() => {
  const start = Math.max(1, Math.min(props.page - 1, props.pageCount - 2));
  const end = Math.min(props.pageCount, start + 2);
  const items = [];
  if (start > 1) items.push(1);
  if (start > 2) items.push('…');
  for (let page = start; page <= end; page++) items.push(page);
  if (end < props.pageCount - 1) items.push('…');
  if (end < props.pageCount) items.push(props.pageCount);
  return items;
});
</script>

<style scoped>
.song-pagination {
  position: relative;
  z-index: 901;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-top: 24px;
  padding-top: 20px;
  border-top: 1px solid var(--line);
  color: var(--ink-muted);
  font-family: var(--font-body);
  font-size: 0.84rem;
}
.page-buttons { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.page-buttons button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 38px;
  min-width: 38px;
  padding: 0 12px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: transparent;
  color: var(--ink-soft);
  font-family: var(--font-body);
  font-size: 0.82rem;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition: border-color 0.18s var(--ease), color 0.18s var(--ease), background 0.18s var(--ease);
}
.page-buttons button:hover:not(:disabled) { border-color: var(--cobalt-soft); color: var(--ink); background: var(--cobalt-wash); }
.page-buttons button[aria-current="page"] { border-color: var(--cobalt); color: var(--cobalt); background: var(--cobalt-wash); }
.page-buttons button:focus-visible { outline: 2px solid var(--cobalt-soft); outline-offset: 2px; }
.page-buttons button:disabled { opacity: 0.35; cursor: default; }
.page-ellipsis { padding: 0 4px; color: var(--ink-faint); }
@media (max-width: 480px) {
  .song-pagination { justify-content: center; }
  .page-summary { width: 100%; text-align: center; }
}
</style>
