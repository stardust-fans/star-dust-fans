const CATALOG_PATH = '/data/lrc/catalog.json';

async function fetchAssetResponse(env, request, assetPath) {
    const assetUrl = new URL(assetPath, request.url);
    return env.ASSETS.fetch(new Request(assetUrl.toString(), { method: 'GET' }));
}

async function fetchCatalog(env, request) {
    const response = await fetchAssetResponse(env, request, CATALOG_PATH);
    if (!response.ok) throw new Error(`歌词目录读取失败（HTTP ${response.status}）`);
    return await response.json();
}

async function loadBlacklist(env) {
    const result = await env.DB.prepare(
        'SELECT id, album_slug, song_title, created_at FROM lrc_blacklist ORDER BY id ASC'
    ).all();
    return result.results || [];
}

function indexBlacklist(entries) {
    const blockedAlbums = new Set();
    const blockedSongs = new Map();
    for (const entry of entries) {
        const slug = String(entry.album_slug || '');
        if (!slug) continue;
        if (!entry.song_title) {
            blockedAlbums.add(slug);
            continue;
        }
        let titles = blockedSongs.get(slug);
        if (!titles) {
            titles = new Set();
            blockedSongs.set(slug, titles);
        }
        titles.add(entry.song_title);
    }
    return { blockedAlbums, blockedSongs };
}

/**
 * 返回按黑名单隐藏后的目录；没有命中任何黑名单条目时返回 null，便于调用方直接透传静态文件。
 * 这里只改歌词页拿到的目录数据，不改下载文件本身。
 */
export function applyCatalogBlacklist(catalog, entries) {
    if (!entries?.length) return null;
    const { blockedAlbums, blockedSongs } = indexBlacklist(entries);
    let changed = false;
    const albums = [];
    for (const album of catalog.albums || []) {
        if (blockedAlbums.has(album.slug)) {
            changed = true;
            continue;
        }
        const blockedTitles = blockedSongs.get(album.slug);
        if (!blockedTitles?.size) {
            albums.push(album);
            continue;
        }
        const songs = (album.songs || []).filter((song) => !blockedTitles.has(song.title));
        if (songs.length === (album.songs || []).length) {
            albums.push(album);
            continue;
        }
        changed = true;
        if (!songs.length) continue;
        albums.push({ ...album, songs, song_count: songs.length });
    }
    if (!changed) return null;
    return {
        ...catalog,
        count: albums.length,
        song_count: albums.reduce((total, album) => total + (album.song_count ?? album.songs?.length ?? 0), 0),
        albums,
    };
}

function catalogResponse(catalog, method) {
    const body = JSON.stringify(catalog);
    const bytes = new TextEncoder().encode(body);
    return new Response(method === 'HEAD' ? null : bytes, {
        headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Length': String(bytes.length),
            'Cache-Control': 'no-store',
        },
    });
}

async function serveCatalog(request, env) {
    const entries = await loadBlacklist(env);
    if (!entries.length) return null;
    const catalog = await fetchCatalog(env, request);
    const filtered = applyCatalogBlacklist(catalog, entries);
    if (!filtered) return null;
    return catalogResponse(filtered, request.method);
}

export async function handleLrcCatalogRequest(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname !== CATALOG_PATH) return env.ASSETS.fetch(request);
    if (request.method !== 'GET' && request.method !== 'HEAD') return env.ASSETS.fetch(request);
    const response = await serveCatalog(request, env);
    return response || env.ASSETS.fetch(request);
}

/* -------------------------------------------------------------------------- */
/* 后台管理 API                                                                */
/* -------------------------------------------------------------------------- */

function isValidAlbumSlug(value) {
    return /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

function isValidSongTitle(value) {
    return typeof value === 'string'
        && value.length > 0
        && value.length <= 512
        && !/[\\/\u0000-\u001f]/.test(value)
        && !['.', '..'].includes(value);
}

async function readJsonBody(request) {
    try {
        return await request.json();
    } catch {
        return null;
    }
}

export async function handleLrcAdminRequest(request, env, ctx, { isAdmin, requirePermission, jsonResponse, logAuditEvent }) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;
    const deleteMatch = path.match(/^\/api\/admin\/lrc\/blacklist\/(\d+)$/);
    const isRoute = path === '/api/admin/lrc/catalog'
        || path === '/api/admin/lrc/blacklist'
        || Boolean(deleteMatch);
    if (!isRoute) return null;

    const denied = requirePermission(isAdmin, 'lyrics');
    if (denied) return denied;

    const respond = (data, status = 200) => {
        const response = jsonResponse(data, status);
        response.headers.set('Cache-Control', 'no-store');
        return response;
    };

    try {
        if (path === '/api/admin/lrc/catalog' && method === 'GET') {
            const catalog = await fetchCatalog(env, request);
            return respond(catalog);
        }

        if (path === '/api/admin/lrc/blacklist' && method === 'GET') {
            const entries = await loadBlacklist(env);
            return respond({ entries });
        }

        if (path === '/api/admin/lrc/blacklist' && method === 'POST') {
            const body = await readJsonBody(request);
            if (!body || typeof body !== 'object') {
                return respond({ error: '请求内容不是有效 JSON' }, 400);
            }
            const albumSlug = typeof body.album_slug === 'string' ? body.album_slug.trim() : '';
            if (!isValidAlbumSlug(albumSlug)) {
                return respond({ error: 'album_slug 格式不正确' }, 400);
            }
            if (body.song_title !== undefined && body.song_title !== null && typeof body.song_title !== 'string') {
                return respond({ error: 'song_title 必须是字符串' }, 400);
            }
            const songTitle = typeof body.song_title === 'string' ? body.song_title : '';
            if (songTitle && !isValidSongTitle(songTitle)) {
                return respond({ error: 'song_title 格式不正确' }, 400);
            }

            const albumBlocked = await env.DB.prepare(
                'SELECT id FROM lrc_blacklist WHERE album_slug = ? AND song_title = ?'
            ).bind(albumSlug, '').first();

            if (!songTitle) {
                if (albumBlocked) return respond({ error: '该专辑已在隐藏名单中' }, 409);
                const removed = await env.DB.prepare(
                    "DELETE FROM lrc_blacklist WHERE album_slug = ? AND song_title <> ''"
                ).bind(albumSlug).run();
                const result = await env.DB.prepare(
                    'INSERT INTO lrc_blacklist (album_slug, song_title, created_by) VALUES (?, ?, ?)'
                ).bind(albumSlug, '', isAdmin?.sub ?? null).run();
                const entryId = result.meta?.last_row_id;
                const entry = entryId
                    ? await env.DB.prepare('SELECT id, album_slug, song_title, created_at FROM lrc_blacklist WHERE id = ?').bind(entryId).first()
                    : { id: entryId, album_slug: albumSlug, song_title: '', created_at: null };
                if (ctx?.waitUntil && logAuditEvent) {
                    ctx.waitUntil(logAuditEvent(env, {
                        eventType: 'create',
                        actorAdminId: isAdmin?.sub ?? null,
                        actorUsername: isAdmin?.username ?? null,
                        targetTable: 'lrc_blacklist',
                        targetId: Number(entryId) || null,
                        summary: { album_slug: albumSlug, whole_album: true, removed_songs: removed.meta?.changes || 0 },
                        request,
                    }));
                }
                return respond({ success: true, entry }, 201);
            }

            if (albumBlocked) {
                return respond({ error: '整张专辑已隐藏，请先解除整张专辑' }, 409);
            }
            const existing = await env.DB.prepare(
                'SELECT id FROM lrc_blacklist WHERE album_slug = ? AND song_title = ?'
            ).bind(albumSlug, songTitle).first();
            if (existing) return respond({ error: '该歌词已在隐藏名单中' }, 409);
            const result = await env.DB.prepare(
                'INSERT INTO lrc_blacklist (album_slug, song_title, created_by) VALUES (?, ?, ?)'
            ).bind(albumSlug, songTitle, isAdmin?.sub ?? null).run();
            const entryId = result.meta?.last_row_id;
            const entry = entryId
                ? await env.DB.prepare('SELECT id, album_slug, song_title, created_at FROM lrc_blacklist WHERE id = ?').bind(entryId).first()
                : { id: entryId, album_slug: albumSlug, song_title: songTitle, created_at: null };
            if (ctx?.waitUntil && logAuditEvent) {
                ctx.waitUntil(logAuditEvent(env, {
                    eventType: 'create',
                    actorAdminId: isAdmin?.sub ?? null,
                    actorUsername: isAdmin?.username ?? null,
                    targetTable: 'lrc_blacklist',
                    targetId: Number(entryId) || null,
                    summary: { album_slug: albumSlug, song_title: songTitle },
                    request,
                }));
            }
            return respond({ success: true, entry }, 201);
        }

        if (deleteMatch && method === 'DELETE') {
            const id = Number(deleteMatch[1]);
            const entry = await env.DB.prepare(
                'SELECT id, album_slug, song_title FROM lrc_blacklist WHERE id = ?'
            ).bind(id).first();
            if (!entry) return respond({ error: '黑名单条目不存在' }, 404);
            await env.DB.prepare('DELETE FROM lrc_blacklist WHERE id = ?').bind(id).run();
            if (ctx?.waitUntil && logAuditEvent) {
                ctx.waitUntil(logAuditEvent(env, {
                    eventType: 'delete',
                    actorAdminId: isAdmin?.sub ?? null,
                    actorUsername: isAdmin?.username ?? null,
                    targetTable: 'lrc_blacklist',
                    targetId: id,
                    summary: { album_slug: entry.album_slug, song_title: entry.song_title || null },
                    request,
                }));
            }
            return respond({ success: true });
        }

        return respond({ error: '不支持的请求方法' }, 405);
    } catch (error) {
        console.error('❌ LRC 黑名单接口错误:', error.message);
        return respond({ error: error.message || '服务器错误' }, 500);
    }
}
