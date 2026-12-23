<template>
  <div class="page-header">
    <span class="eyebrow page-eyebrow">01 · Archive</span>
    <h1 class="page-title">视频</h1>
    <p class="page-subtitle">她唱过的每一首</p>
  </div>

  <div class="song-toolbar">
    <label class="song-search">
      <span class="sr-only">搜索歌曲</span>
      <input v-model="query" type="search" maxlength="200" placeholder="搜索歌曲标题、BV 号或 UP 主" />
    </label>
    <label class="song-sort">
      排序
      <select v-model="sort">
        <option value="latest">最新</option>
        <option value="oldest">最早</option>
        <option value="view-desc">播放量 ↓</option>
        <option value="view-asc">播放量 ↑</option>
      </select>
    </label>
  </div>

  <div v-if="loading" class="loading-state" role="status">加载中...</div>
  <div v-else-if="error" class="empty-state" role="alert">
    {{ error }} <button type="button" class="sort-btn" @click="reload">重试</button>
  </div>
  <div v-else-if="songs.length > 0" class="card-grid">
    <SongCard v-for="song in songs" :key="song.id" :song="song" />
  </div>
  <EmptyState v-else :message="query.trim() ? '没有找到匹配的歌曲，换个关键词试试' : '这里还是空的'" />
  <SongPagination v-model:page="page" :page-count="pageCount" :total="total" :disabled="loading" />
</template>

<script setup>
import { useSongList } from '../../shared/useSongList.js';
import SongPagination from '../../shared/SongPagination.vue';
import SongCard from '../components/SongCard.vue';
import EmptyState from '../components/EmptyState.vue';

const { songs, total, page, pageCount, query, sort, loading, error, reload } = useSongList();
</script>

<style scoped>
.song-toolbar { display: flex; align-items: center; gap: 14px; margin-bottom: 24px; }
.song-search { flex: 1; min-width: 0; }
.song-search input {
  width: 100%;
  min-height: var(--control-height);
  padding: 10px 14px 10px 42px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background-color: var(--paper-raised);
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='18' height='18' viewBox='0 0 18 18'%3E%3Ccircle cx='7.5' cy='7.5' r='5' fill='none' stroke='%2385889f' stroke-width='1.5'/%3E%3Cpath d='M11.5 11.5 16 16' fill='none' stroke='%2385889f' stroke-width='1.5' stroke-linecap='round'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: 14px center;
  background-size: 18px;
  color: var(--ink);
  font: inherit;
  font-size: 0.92rem;
  transition: border-color 0.18s var(--ease), box-shadow 0.18s var(--ease);
}
.song-search input::placeholder { color: var(--ink-faint); opacity: 1; }
.song-search input:hover { border-color: var(--line-strong); }
.song-search input:focus { outline: none; border-color: var(--cobalt); box-shadow: var(--control-ring); }
.song-sort { display: flex; align-items: center; gap: 8px; color: var(--ink-soft); font-size: 0.85rem; white-space: nowrap; }
.song-sort select {
  appearance: none;
  -webkit-appearance: none;
  min-height: var(--control-height);
  padding: 10px 38px 10px 14px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background-color: var(--paper-raised);
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8'%3E%3Cpath d='M1 1.5 6 6.5 11 1.5' fill='none' stroke='%2385889f' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 14px center;
  background-size: 12px;
  color: var(--ink);
  font: inherit;
  font-size: 0.9rem;
  cursor: pointer;
  color-scheme: dark;
  transition: border-color 0.18s var(--ease), box-shadow 0.18s var(--ease);
}
.song-sort select:hover { border-color: var(--line-strong); }
.song-sort select:focus { outline: none; border-color: var(--cobalt); box-shadow: var(--control-ring); }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
@media (max-width: 480px) {
  .song-toolbar { flex-wrap: wrap; }
  .song-search { flex-basis: 100%; }
  .song-sort { margin-left: auto; }
}
</style>
