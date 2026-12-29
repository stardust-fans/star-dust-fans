import { adminHasPermission } from '../shared/adminPermissions.js';
import { adminIdentity, AuthError, authJson, digest, randomId } from './authState.js';

const lifetime = 90 * 86400;

export async function importStatus(db, account) {
    if (!adminHasPermission(adminIdentity(account), 'songs')) return null;
    const current = await db.prepare(`
        SELECT expires_at FROM idp_admin_sessions WHERE admin_id = ? AND auth_method = 'song-import'
        AND auth_version = ? AND expires_at > unixepoch() AND revoked_at IS NULL
    `).bind(account.id, account.auth_version).first();
    return { expiresAt: current?.expires_at ?? null };
}

export async function manageImportToken(state, account, issue) {
    if (!adminHasPermission(adminIdentity(account), 'songs')) throw new AuthError('没有歌曲管理权限', 403);
    const { db } = state;
    const remove = db.prepare(`
        DELETE FROM idp_admin_sessions WHERE admin_id = ? AND auth_method = 'song-import'
    `).bind(account.id);
    if (!issue) {
        await remove.run();
        state.audit('update', account, { action: 'revoke_song_import' });
        return authJson({ success: true });
    }
    const token = `sdi_${randomId()}`;
    const [, added] = await db.batch([
        remove,
        db.prepare(`
            INSERT INTO idp_admin_sessions (token_hash, admin_id, auth_method, auth_version, created_at, expires_at)
            SELECT ?, id, 'song-import', auth_version, unixepoch(), unixepoch() + ?
            FROM admins WHERE id = ? AND auth_version = ?
        `).bind(await digest(token), lifetime, account.id, account.auth_version),
    ]);
    if (!added.meta.changes) throw new AuthError('请重新登录', 401);
    state.audit('update', account, { action: 'issue_song_import' });
    return authJson({ success: true, token });
}

export async function importOperator(request, env) {
    const token = request.headers.get('Authorization')?.match(/^Bearer (sdi_[\w-]{43})$/)?.[1];
    if (!token) return null;
    const row = await env.DB.prepare(`
        SELECT a.id, a.username, a.role, a.permissions FROM idp_admin_sessions s
        JOIN admins a ON a.id = s.admin_id AND a.auth_version = s.auth_version
        WHERE s.token_hash = ? AND s.auth_method = 'song-import'
          AND s.revoked_at IS NULL AND s.expires_at > unixepoch()
    `).bind(await digest(token)).first();
    if (!row || !adminHasPermission(adminIdentity(row), 'songs')) return null;
    return { sub: row.id, username: row.username, role: 'admin', permissions: ['songs'] };
}
