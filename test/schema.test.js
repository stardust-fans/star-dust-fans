import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';

async function columns(table) {
    const result = await env.DB.prepare(`PRAGMA table_info(${table})`).all();
    return new Set((result.results || []).map(column => column.name));
}

async function indexes(table) {
    const result = await env.DB.prepare(`PRAGMA index_list(${table})`).all();
    return new Set((result.results || []).map(index => index.name));
}

describe('submission schema', () => {
    it('contains the columns used by submission APIs', async () => {
        for (const [table, expected] of Object.entries({
            fanart: ['images', 'user_id', 'flag_reason'],
            shop: ['images', 'user_id', 'ship_time', 'flag_reason', 'other_url'],
            users: ['avatar_url', 'display_name', 'bio', 'deleted_at'],
        })) {
            const actual = await columns(table);
            for (const column of expected) expect(actual.has(column)).toBe(true);
        }
    });

    it('indexes submission ownership and status', async () => {
        const fanartIndexes = await indexes('fanart');
        const shopIndexes = await indexes('shop');
        expect(fanartIndexes.has('idx_fanart_user_id')).toBe(true);
        expect(fanartIndexes.has('idx_fanart_status')).toBe(true);
        expect(shopIndexes.has('idx_shop_user_id')).toBe(true);
        expect(shopIndexes.has('idx_shop_status')).toBe(true);
    });

    it('contains IdP admin GPG columns and challenge/session tables', async () => {
        const adminColumns = await columns('admins');
        for (const column of ['gpg_public_key', 'gpg_key_fingerprint', 'gpg_key_uid', 'gpg_key_updated_at']) {
            expect(adminColumns.has(column)).toBe(true);
        }
        for (const column of ['id', 'admin_id', 'challenge_hash', 'expires_at', 'consumed_at']) {
            expect((await columns('idp_admin_challenges')).has(column)).toBe(true);
        }
        for (const column of ['token_hash', 'admin_id', 'expires_at', 'revoked_at', 'created_at']) {
            expect((await columns('idp_admin_sessions')).has(column)).toBe(true);
        }
    });
});
