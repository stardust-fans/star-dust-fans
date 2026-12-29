<template>
  <div id="module-lyrics-blacklist" class="module-content">
    <div class="panel-header">
      <h2><i class="fas fa-file-circle-xmark"></i> 歌词黑名单</h2>
      <button class="btn btn-outline" type="button" :disabled="loading || busy" @click="loadData">
        <i class="fas fa-rotate"></i> 刷新
      </button>
    </div>

    <p class="lyrics-note">
      黑名单全站生效（含所有分站）。命中后仅从本项目的歌词页隐藏，不会修改或拦截上游词站 / LRC / ZIP 的下载；解除后立即恢复。
    </p>

    <section class="lyrics-panel">
      <h3>已隐藏（{{ entries.length }}）</h3>
      <div v-if="loadError" class="notice error">
        <span>{{ loadError }}</span>
        <button class="btn btn-outline btn-sm" type="button" @click="loadData">重试</button>
      </div>
      <div class="table-wrapper">
        <table>
          <thead>
            <tr>
              <th>类型</th>
              <th>专辑</th>
              <th>歌曲</th>
              <th>时间</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="loading"><td colspan="5" class="loading-state">加载中...</td></tr>
            <tr v-else-if="!entries.length"><td colspan="5" class="empty-state">暂无隐藏的歌词</td></tr>
            <tr v-else v-for="entry in entries" :key="entry.id">
              <td>
                <span class="lrc-badge" :class="{ whole: !entry.song_title }">
                  {{ entry.song_title ? '单曲' : '整张专辑' }}
                </span>
              </td>
              <td>{{ albumTitle(entry.album_slug) }}</td>
              <td>{{ entry.song_title || '全部曲目' }}</td>
              <td class="lrc-time">{{ entry.created_at || '—' }}</td>
              <td>
                <button class="btn btn-outline btn-sm" type="button" :disabled="busy" @click="unblock(entry)">解除</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="lyrics-panel">
      <div class="catalog-heading">
        <h3>从歌词目录选择要隐藏的歌词</h3>
        <span v-if="catalog" class="catalog-count">{{ catalog.count }} 张专辑 · {{ catalog.song_count }} 首歌词</span>
      </div>
      <input v-model="query" class="catalog-search" type="search" maxlength="200" placeholder="搜索专辑、歌姬、出品或曲目" />
      <div v-if="loading" class="loading-state">正在加载歌词目录…</div>
      <div v-else-if="!filteredAlbums.length" class="empty-state">没有找到匹配的专辑</div>
      <div v-else class="catalog-list">
        <article v-for="album in filteredAlbums" :key="album.slug" class="catalog-album">
          <div class="catalog-row">
            <div class="catalog-meta">
              <strong>{{ album.name }}</strong>
              <small>{{ album.song_count }} 首 · {{ album.vocal.join('、') || '—' }}</small>
            </div>
            <div class="catalog-actions">
              <span v-if="isAlbumBlocked(album)" class="lrc-state is-blocked">整张已隐藏</span>
              <button v-else class="btn btn-danger btn-sm" type="button" :disabled="busy" @click="blockAlbum(album)">隐藏整张专辑</button>
              <button class="btn btn-outline btn-sm" type="button" @click="toggleAlbum(album.slug)">
                {{ expanded.has(album.slug) ? '收起曲目' : '展开曲目' }}
              </button>
            </div>
          </div>
          <ul v-if="expanded.has(album.slug)" class="catalog-songs">
            <li v-for="song in album.songs" :key="song.title">
              <span>{{ song.title }}</span>
              <span v-if="isAlbumBlocked(album)" class="lrc-state is-blocked">整张已隐藏</span>
              <span v-else-if="isSongBlocked(album, song)" class="lrc-state is-blocked">已隐藏</span>
              <button v-else class="btn btn-outline btn-sm" type="button" :disabled="busy" @click="blockSong(album, song)">隐藏</button>
            </li>
          </ul>
        </article>
      </div>
    </section>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { useAdminApi } from '../composables/useAdminApi.js';
import { useToast } from '../composables/useToast.js';

const { adminFetch } = useAdminApi();
const { showToast } = useToast();

const catalog = ref(null);
const entries = ref([]);
const query = ref('');
const expanded = ref(new Set());
const loading = ref(true);
const busy = ref(false);
const loadError = ref('');

const blockedAlbums = computed(() => new Set(
  entries.value.filter((entry) => !entry.song_title).map((entry) => entry.album_slug),
));
const blockedSongs = computed(() => new Set(
  entries.value.filter((entry) => entry.song_title).map((entry) => `${entry.album_slug}\u0000${entry.song_title}`),
));
const albumTitleMap = computed(() => new Map(
  (catalog.value?.albums || []).map((album) => [album.slug, album.name]),
));

const filteredAlbums = computed(() => {
  const albums = catalog.value?.albums || [];
  const term = query.value.trim().toLocaleLowerCase();
  if (!term) return albums;
  return albums.filter((album) => [
    album.name,
    ...(album.vocal || []),
    ...(album.produce || []),
    ...(album.songs || []).map((song) => song.title),
  ].some((value) => String(value).toLocaleLowerCase().includes(term)));
});

function albumTitle(slug) {
  return albumTitleMap.value.get(slug) || slug;
}

function isAlbumBlocked(album) {
  return blockedAlbums.value.has(album.slug);
}

function isSongBlocked(album, song) {
  return blockedSongs.value.has(`${album.slug}\u0000${song.title}`);
}

function toggleAlbum(slug) {
  const next = new Set(expanded.value);
  if (next.has(slug)) next.delete(slug);
  else next.add(slug);
  expanded.value = next;
}

async function loadEntries() {
  const data = await adminFetch('/admin/lrc/blacklist');
  entries.value = Array.isArray(data?.entries) ? data.entries : [];
}

async function loadData() {
  loading.value = true;
  loadError.value = '';
  try {
    const [catalogData, blacklistData] = await Promise.all([
      adminFetch('/admin/lrc/catalog'),
      adminFetch('/admin/lrc/blacklist'),
    ]);
    catalog.value = catalogData;
    entries.value = Array.isArray(blacklistData?.entries) ? blacklistData.entries : [];
  } catch (error) {
    loadError.value = error.message || '加载失败';
    showToast(loadError.value, 'error');
  } finally {
    loading.value = false;
  }
}

async function blockAlbum(album) {
  busy.value = true;
  try {
    await adminFetch('/admin/lrc/blacklist', {
      method: 'POST',
      action: `隐藏《${album.name}》的整张专辑歌词`,
      detail: '该专辑下所有曲目都会从全站歌词页隐藏。',
      body: JSON.stringify({ album_slug: album.slug, song_title: '' }),
    });
    await loadEntries();
    showToast(`已隐藏整张专辑「${album.name}」`, 'success');
  } catch (error) {
    if (error.name === 'AbortError') return;
    showToast(error.message || '隐藏失败', 'error');
  } finally {
    busy.value = false;
  }
}

async function blockSong(album, song) {
  busy.value = true;
  try {
    await adminFetch('/admin/lrc/blacklist', {
      method: 'POST',
      action: `隐藏《${album.name}》中的「${song.title}」`,
      body: JSON.stringify({ album_slug: album.slug, song_title: song.title }),
    });
    await loadEntries();
    showToast(`已隐藏「${song.title}」`, 'success');
  } catch (error) {
    if (error.name === 'AbortError') return;
    showToast(error.message || '隐藏失败', 'error');
  } finally {
    busy.value = false;
  }
}

async function unblock(entry) {
  const label = entry.song_title
    ? `「${entry.song_title}」（${albumTitle(entry.album_slug)}）`
    : `《${albumTitle(entry.album_slug)}》整张专辑`;
  busy.value = true;
  try {
    await adminFetch(`/admin/lrc/blacklist/${entry.id}`, { method: 'DELETE', action: `解除 ${label} 的隐藏` });
    await loadEntries();
    showToast('已解除隐藏', 'success');
  } catch (error) {
    if (error.name === 'AbortError') return;
    showToast(error.message || '解除失败', 'error');
  } finally {
    busy.value = false;
  }
}

onMounted(loadData);
</script>

<style scoped>
.lyrics-note {
  margin: -8px 0 22px;
  padding: 12px 16px;
  border: 1px solid rgba(153, 153, 255, 0.18);
  border-radius: 8px;
  background: rgba(153, 153, 255, 0.06);
  color: #b9bce0;
  font-size: 0.82rem;
  line-height: 1.7;
}
.lyrics-panel {
  margin-bottom: 24px;
  padding: 20px 22px;
  border: 1px solid rgba(255, 255, 255, 0.05);
  border-radius: 12px;
  background: rgba(20, 20, 40, 0.55);
}
.lyrics-panel h3 {
  margin-bottom: 14px;
  color: #fff;
  font-size: 0.98rem;
}
.notice {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
  padding: 10px 12px;
  border-radius: 8px;
  font-size: 0.8rem;
}
.notice.error {
  border: 1px solid rgba(255, 100, 100, 0.25);
  background: rgba(255, 100, 100, 0.08);
  color: #ff9999;
}
.lrc-badge {
  display: inline-block;
  padding: 2px 9px;
  border: 1px solid rgba(153, 153, 255, 0.25);
  border-radius: 100px;
  color: #b9bcff;
  font-size: 0.68rem;
  white-space: nowrap;
}
.lrc-badge.whole {
  border-color: rgba(255, 100, 100, 0.35);
  color: #ff9c9c;
}
.lrc-time {
  color: #777a99;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 0.74rem;
  white-space: nowrap;
}
.catalog-heading {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 14px;
}
.catalog-heading h3 {
  margin-bottom: 0;
}
.catalog-count {
  color: #777a99;
  font-size: 0.74rem;
}
.catalog-search {
  width: 100%;
  margin-bottom: 14px;
  padding: 9px 14px;
  border: 1px solid #333;
  border-radius: 6px;
  background: #1a1a2a;
  color: #fff;
  font: inherit;
  font-size: 0.86rem;
}
.catalog-search:focus {
  outline: none;
  border-color: #9999ff;
}
.catalog-list {
  max-height: 520px;
  overflow-y: auto;
  border: 1px solid rgba(255, 255, 255, 0.04);
  border-radius: 10px;
}
.catalog-album + .catalog-album {
  border-top: 1px solid rgba(255, 255, 255, 0.05);
}
.catalog-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 14px;
}
.catalog-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.catalog-meta strong {
  color: #eceefe;
  font-size: 0.86rem;
  overflow-wrap: anywhere;
}
.catalog-meta small {
  color: #777a99;
  font-size: 0.72rem;
}
.catalog-actions {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
}
.catalog-songs {
  margin: 0;
  padding: 0 14px 10px 32px;
  list-style: none;
}
.catalog-songs li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 7px 0;
  border-top: 1px dashed rgba(255, 255, 255, 0.06);
  color: #b9bce0;
  font-size: 0.82rem;
}
.catalog-songs li span:first-child {
  min-width: 0;
  overflow-wrap: anywhere;
}
.lrc-state {
  color: #777a99;
  font-size: 0.72rem;
  white-space: nowrap;
}
.lrc-state.is-blocked {
  color: #ff8080;
}
.actions-inline {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
@media (max-width: 760px) {
  .catalog-row,
  .catalog-heading {
    align-items: flex-start;
    flex-direction: column;
  }
  .catalog-actions {
    justify-content: flex-start;
  }
  .lyrics-panel {
    padding: 16px;
  }
}
</style>
