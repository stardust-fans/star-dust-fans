import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import worker from '../worker.js';
import { handleLrcCatalogRequest } from '../src/worker/lrc.js';

import { adminCookie, withAdminReauth } from './adminSession.js';

async function req(path, options = {}) {
    return withAdminReauth(path, options, async (requestOptions) => {
        const request = new Request(`http://localhost${path}`, requestOptions);
        const ctx = createExecutionContext();
        const response = await worker.fetch(request, env, ctx);
        await waitOnExecutionContext(ctx);
        return response;
    });
}

function makeAssetEnv(files) {
    return {
        DB: env.DB,
        ASSETS: {
            async fetch(request) {
                const pathname = new URL(request.url).pathname;
                const value = files[pathname];
                if (value === undefined) return new Response('Not Found', { status: 404 });
                return new Response(value, { headers: { 'Content-Type': 'application/json' } });
            },
        },
    };
}

async function addRow(albumSlug, songTitle = '') {
    await env.DB.prepare('INSERT INTO lrc_blacklist (album_slug, song_title) VALUES (?, ?)')
        .bind(albumSlug, songTitle).run();
}

const ALBUM_A = 'alpha';
const ALBUM_B = 'beta';

describe('歌词黑名单', () => {
    let adminSession;
    let reviewerSession;
    beforeAll(async () => {
        env.TOKEN_SECRET = 'test-secret';
        adminSession = await adminCookie(9100, 'lrc-admin');
        reviewerSession = await adminCookie(9101, 'lrc-reviewer', 'admin', ['review']);
    });

    beforeEach(async () => {
        await env.DB.prepare('DELETE FROM lrc_blacklist').run();
    });

    describe('公开歌词目录隐藏', () => {
        let catalog;
        let files;
        let envWithAssets;

        beforeAll(() => {
            catalog = {
                source: { revision: 'test-revision', name: 'Test', repository: 'test/repo' },
                count: 2,
                song_count: 3,
                download_url: '/data/lrc/lrc-lyrics.zip',
                download_bytes: 1,
                download_sha256: 'x',
                albums: [
                    {
                        slug: ALBUM_A,
                        folder: 'Alpha',
                        name: 'Alpha Album',
                        vocal: ['星尘'],
                        produce: [],
                        songs: [
                            { title: 'a-one' },
                            { title: 'a-two' },
                        ],
                        song_count: 2,
                        download_url: `/data/lrc/albums/${ALBUM_A}.zip`,
                        download_bytes: 100,
                    },
                    {
                        slug: ALBUM_B,
                        folder: 'Beta',
                        name: 'Beta Album',
                        vocal: ['诗岸'],
                        produce: [],
                        songs: [{ title: 'b-one' }],
                        song_count: 1,
                        download_url: `/data/lrc/albums/${ALBUM_B}.zip`,
                        download_bytes: 200,
                    },
                ],
            };
            files = {
                '/data/lrc/catalog.json': JSON.stringify(catalog),
            };
            envWithAssets = makeAssetEnv(files);
        });

        it('隐藏单曲并更新目录统计，但下载信息保持原样', async () => {
            await addRow(ALBUM_A, 'a-one');
            const response = await handleLrcCatalogRequest(new Request('http://localhost/data/lrc/catalog.json'), envWithAssets);
            expect(response.status).toBe(200);
            expect(response.headers.get('Cache-Control')).toBe('no-store');
            const result = await response.json();
            expect(result.count).toBe(2);
            expect(result.song_count).toBe(2);
            const album = result.albums.find((item) => item.slug === ALBUM_A);
            expect(album.song_count).toBe(1);
            expect(album.songs.map((song) => song.title)).toEqual(['a-two']);
            expect(album.download_url).toBe(catalog.albums[0].download_url);
            expect(album.download_bytes).toBe(catalog.albums[0].download_bytes);
            expect(result.download_url).toBe(catalog.download_url);
            expect(result.download_bytes).toBe(catalog.download_bytes);
        });

        it('隐藏整张专辑时移除专辑及其所有歌曲', async () => {
            await addRow(ALBUM_A);
            const response = await handleLrcCatalogRequest(new Request('http://localhost/data/lrc/catalog.json'), envWithAssets);
            const result = await response.json();
            expect(result.count).toBe(1);
            expect(result.song_count).toBe(1);
            expect(result.albums.map((item) => item.slug)).toEqual([ALBUM_B]);
        });

        it('Worker 在子站域名下也返回隐藏后的目录', async () => {
            await addRow(ALBUM_A, 'a-one');
            const routedEnv = Object.create(env);
            Object.defineProperty(routedEnv, 'ASSETS', { value: envWithAssets.ASSETS, enumerable: true });
            const request = new Request('http://shian.stardustinfinity.top/data/lrc/catalog.json');
            const ctx = createExecutionContext();
            const response = await worker.fetch(request, routedEnv, ctx);
            await waitOnExecutionContext(ctx);
            expect(response.status).toBe(200);
            const result = await response.json();
            expect(result.albums.find((album) => album.slug === ALBUM_A).songs.map((song) => song.title)).toEqual(['a-two']);
        });

        it('没有黑名单时直接透传静态目录', async () => {
            const response = await handleLrcCatalogRequest(new Request('http://localhost/data/lrc/catalog.json'), envWithAssets);
            expect(response.status).toBe(200);
            expect(await response.text()).toBe(files['/data/lrc/catalog.json']);
        });

        it('只处理目录请求，不拦截歌词文件下载', async () => {
            files['/data/lrc/lyrics/alpha/anything.lrc'] = 'original-lrc';
            const response = await handleLrcCatalogRequest(new Request('http://localhost/data/lrc/lyrics/alpha/anything.lrc'), envWithAssets);
            expect(response.status).toBe(200);
            expect(await response.text()).toBe('original-lrc');
            delete files['/data/lrc/lyrics/alpha/anything.lrc'];
        });
    });

    describe('后台黑名单接口', () => {
        const adminHeaders = () => ({ Cookie: adminSession, 'Content-Type': 'application/json' });

        it('需要 lyrics 权限', async () => {
            const response = await req('/api/admin/lrc/blacklist', { headers: { Cookie: reviewerSession } });
            expect(response.status).toBe(403);
        });

        it('添加、查询与解除单曲', async () => {
            const headers = adminHeaders();
            const added = await req('/api/admin/lrc/blacklist', {
                method: 'POST',
                headers,
                body: JSON.stringify({ album_slug: ALBUM_A, song_title: 'a-one' }),
            });
            expect(added.status).toBe(201);
            const addedData = await added.json();
            expect(addedData.entry).toMatchObject({ album_slug: ALBUM_A, song_title: 'a-one' });

            const listed = await req('/api/admin/lrc/blacklist', { headers });
            const listData = await listed.json();
            expect(listData.entries).toHaveLength(1);
            expect(listData.entries[0].id).toBe(addedData.entry.id);

            const duplicate = await req('/api/admin/lrc/blacklist', {
                method: 'POST',
                headers,
                body: JSON.stringify({ album_slug: ALBUM_A, song_title: 'a-one' }),
            });
            expect(duplicate.status).toBe(409);

            const removed = await req(`/api/admin/lrc/blacklist/${addedData.entry.id}`, { method: 'DELETE', headers });
            expect(removed.status).toBe(200);
            const after = await req('/api/admin/lrc/blacklist', { headers });
            expect((await after.json()).entries).toHaveLength(0);
        });

        it('隐藏整张专辑会清除该专辑已有的单曲条目', async () => {
            const headers = adminHeaders();
            const song = await req('/api/admin/lrc/blacklist', {
                method: 'POST',
                headers,
                body: JSON.stringify({ album_slug: ALBUM_A, song_title: 'a-one' }),
            });
            expect(song.status).toBe(201);
            const album = await req('/api/admin/lrc/blacklist', {
                method: 'POST',
                headers,
                body: JSON.stringify({ album_slug: ALBUM_A, song_title: '' }),
            });
            expect(album.status).toBe(201);
            const list = await (await req('/api/admin/lrc/blacklist', { headers })).json();
            expect(list.entries).toHaveLength(1);
            expect(list.entries[0].song_title).toBe('');
        });

        it('拒绝不合法的 album_slug 并为不存在的条目返回 404', async () => {
            const headers = adminHeaders();
            const invalid = await req('/api/admin/lrc/blacklist', {
                method: 'POST',
                headers,
                body: JSON.stringify({ album_slug: '../bad', song_title: 'x' }),
            });
            expect(invalid.status).toBe(400);
            const missing = await req('/api/admin/lrc/blacklist/999999', { method: 'DELETE', headers });
            expect(missing.status).toBe(404);
        });
    });
});
