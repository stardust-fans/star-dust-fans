import { AuthError, authJson, clearLimit, limit, sameOrigin } from './authState.js';
import { verifyTotp } from './authFactors.js';
import { DUMMY_PASSWORD_HASH, maxPasswordLength, verifyPassword } from './credentials.js';

export async function passwordCheck(state, account) {
    const { db, role, body } = state;
    const password = body.password;
    if (typeof password !== 'string' || !password || password.length > maxPasswordLength) {
        throw new AuthError('请输入有效密码');
    }
    const bucket = account && `password:${role}:${account.id}`;
    if (bucket) await limit(db, bucket, 8);
    const ok = await verifyPassword(password, account?.password_hash || DUMMY_PASSWORD_HASH);
    if (!ok || !account) throw new AuthError('用户名或密码错误', 401);
    await clearLimit(db, bucket);
}

export async function verifyReauth(state, account) {
    const proof = state.body?.reauth;
    const method = account.has_totp ? 'totp' : 'password';
    if (!proof || typeof proof !== 'object' || Array.isArray(proof)) {
        throw Object.assign(new AuthError('请先确认身份', 428), { code: 'reauth_required', method });
    }
    delete state.body.reauth;
    const challenge = { ...state, body: proof };
    try {
        if (account.has_totp) await verifyTotp(challenge, account);
        else await passwordCheck(challenge, account);
    } catch (error) {
        if (!(error instanceof AuthError) || ![400, 401].includes(error.status)) throw error;
        const message = account.has_totp ? '动态验证码无效或已使用，请输入新验证码' : '当前密码不正确';
        throw Object.assign(new AuthError(message, 403), { code: 'reauth_failed', method });
    }
}

export async function requireReauth(request, env, role, session, body) {
    if (!sameOrigin(request)) return authJson({ error: '请求来源无效' }, 403);
    const table = role === 'admin' ? 'admins' : 'users';
    const owner = role === 'admin' ? 'admin_id' : 'user_id';
    const account = await env.DB.prepare(`
        SELECT a.id, a.username, a.password_hash,
            EXISTS (SELECT 1 FROM auth_totp WHERE ${owner} = a.id) AS has_totp
        FROM ${table} a WHERE a.id = ? AND a.auth_version = ?
    `).bind(session.sub, session.auth_version).first();
    if (!account) return authJson({ error: '会话已过期，请重新登录', code: 'session_expired' }, 401);
    try {
        await verifyReauth({ db: env.DB, env, role, owner, url: new URL(request.url), body }, account);
        return null;
    } catch (error) {
        if (!(error instanceof AuthError)) throw error;
        return authJson({ error: error.message, code: error.code, method: error.method }, error.status);
    }
}
