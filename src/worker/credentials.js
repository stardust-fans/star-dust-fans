import { base64url } from 'jose';
import { userMfaPolicy } from './userMfa.js';
import { isValidUsername } from '../shared/username.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
export const maxPasswordLength = 1024;
const passwordIterations = 50_000;
export const DUMMY_PASSWORD_HASH = 'pbkdf2-sha256$50000$5odBT/N538xlVrDF/a45bQ==$UjyWXvGUTYv1q1mx6ejZ+fX0hYR8v1eQFt8nq5eRopU=';

async function passwordBytes(password, salt, iterations) {
    const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', iterations, salt }, key, 256);
    return new Uint8Array(bits);
}

export async function hashPassword(password) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hash = await passwordBytes(password, salt, passwordIterations);
    return ['pbkdf2-sha256', passwordIterations, btoa(String.fromCharCode(...salt)), btoa(String.fromCharCode(...hash))].join('$');
}

export async function verifyPassword(password, encoded) {
    try {
        const [algorithm, iterations, salt, hash] = encoded.split('$');
        if (algorithm !== 'pbkdf2-sha256') return false;
        const decode = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
        const actual = await passwordBytes(password, decode(salt), Number(iterations));
        const expected = decode(hash);
        return actual.length === expected.length && crypto.subtle.timingSafeEqual(actual, expected);
    } catch {
        return false;
    }
}

function signingKey(env) {
    if (!env.TOKEN_SECRET) throw new Error('缺少用户会话密钥');
    return crypto.subtle.importKey('raw', encoder.encode(env.TOKEN_SECRET),
        { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function signValue(env, value) {
    const signature = await crypto.subtle.sign('HMAC', await signingKey(env), encoder.encode(value));
    return base64url.encode(new Uint8Array(signature));
}

export async function userSession(env, account, method, mfa) {
    const payload = {
        sub: account.id, username: account.username, role: 'user',
        ver: account.auth_version, method, mfa: Boolean(mfa), exp: Date.now() + 7 * 86400_000,
    };
    const body = base64url.encode(encoder.encode(JSON.stringify(payload)));
    const signature = await signValue(env, body);
    return {
        success: true,
        token: `${body}.${signature}`,
        user: { id: account.id, username: account.username, display_name: account.display_name ?? account.username },
        username_change_required: !isValidUsername(account.username),
    };
}

export function userToken(request) {
    const authorization = request.headers.get('Authorization');
    if (authorization?.startsWith('Bearer ')) return authorization.slice(7).trim();
    const cookie = request.headers.get('Cookie')?.match(/(?:^|;\s*)authToken=([^;]+)/);
    return cookie ? decodeURIComponent(cookie[1]) : '';
}

export async function userSessionState(request, env) {
    let payload;
    try {
        const parts = userToken(request).split('.');
        if (parts.length !== 2) return {};
        const [body, signature] = parts;
        const valid = await crypto.subtle.verify('HMAC', await signingKey(env),
            base64url.decode(signature), encoder.encode(body));
        if (!valid) return {};
        payload = JSON.parse(decoder.decode(base64url.decode(body)));
        if (payload.role !== 'user' || !(payload.exp > Date.now())) return {};
    } catch {
        return {};
    }
    const user = await env.DB.prepare(`
        SELECT u.username, COALESCE(u.display_name, u.username) AS display_name, u.auth_version,
            ${userMfaPolicy('u')} AS mfa_policy
        FROM users u LEFT JOIN scim_user_state s ON s.user_id = u.id
        WHERE u.id = ? AND u.deleted_at IS NULL AND COALESCE(s.active, 1) = 1
    `).bind(payload.sub).first();
    if (!user || (payload.ver ?? 0) !== user.auth_version) return {};
    if (user.mfa_policy && payload.mfa !== true) return { mfaRequired: true };
    return { session: { ...payload, ...user } };
}

export async function getAuthenticatedUser(request, env) {
    return (await userSessionState(request, env)).session ?? null;
}
