import { AuthError, authJson, clearLimit, digest, limit, randomId } from './authState.js';

export async function generateCodes(state, account) {
    const { db, role, owner, table } = state;
    if (role === 'user' && !account.has_totp) throw new AuthError('请先启用动态验证码', 409);
    const codes = Array.from({ length: 8 }, () => randomId().slice(0, 24));
    const hashes = await Promise.all(codes.map(digest));
    const result = await db.batch([
        db.prepare(`DELETE FROM auth_recovery_codes WHERE ${owner} = ?
            AND EXISTS (SELECT 1 FROM ${table} WHERE id = ? AND auth_version = ?)`)
            .bind(account.id, account.id, account.auth_version),
        ...hashes.map(hash => db.prepare(`
            INSERT INTO auth_recovery_codes (${owner}, code_hash)
            SELECT id, ? FROM ${table} WHERE id = ? AND auth_version = ?
        `).bind(hash, account.id, account.auth_version)),
    ]);
    if (!result[1].meta.changes) throw new AuthError('账号已变更，请重新登录', 409);
    if (role === 'admin') state.audit('update', account, { action: 'recovery_codes' });
    return authJson({ codes });
}

export async function verifyRecoveryCode(state, account) {
    const { db, role, owner, body } = state;
    const bucket = `recovery:${role}:${account.id}`;
    await limit(db, bucket, 5);
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    const invalid = new AuthError('恢复码无效或已使用', 401);
    if (!/^[\w-]{24}$/.test(code)) throw invalid;
    const result = await db.prepare(`
        DELETE FROM auth_recovery_codes WHERE code_hash = ? AND ${owner} = ?
    `).bind(await digest(code), account.id).run();
    if (result.meta.changes !== 1) throw invalid;
    await clearLimit(db, bucket);
}
