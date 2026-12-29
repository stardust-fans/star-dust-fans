import { base64url } from 'jose';
import { adminIsSuper, normalizeAdminRole, parseAdminPermissions } from '../shared/adminPermissions.js';
import { DEFAULT_SITE, SITE_HOSTS, SITES } from '../shared/sites.js';

const encoder = new TextEncoder();
const sessionSeconds = 12 * 3600;
const challengeSeconds = 300;

export class AuthError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

export function authJson(data, status = 200, headers = {}) {
    return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

export function sameOrigin(request) {
    const origin = request.headers.get('Origin');
    const site = request.headers.get('Sec-Fetch-Site');
    return (!origin || origin === new URL(request.url).origin) &&
        (!site || site === 'same-origin' || site === 'none');
}

export function relyingParty(url) {
    if (SITE_HOSTS.has(url.hostname) && url.protocol === 'https:' && !url.port) {
        return SITES[DEFAULT_SITE].origins[0];
    }
    if (url.hostname === 'localhost' || url.hostname.endsWith('.localhost')) return url.hostname;
    throw new AuthError('请在站点正式域名或 localhost 使用 Passkey', 400);
}

export function randomId() {
    return base64url.encode(crypto.getRandomValues(new Uint8Array(32)));
}

export async function digest(value) {
    return base64url.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
}

export async function saveChallenge(state, purpose, account = null, payload = null, parent = null) {
    const id = randomId();
    const verified = state.login?.verified && ['verify', 'enroll', 'password'].includes(purpose);
    await state.db.prepare(`
        INSERT INTO auth_challenges
        (token_hash, purpose, role, origin, account_id, auth_version, parent_hash, verified_network, payload, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, unixepoch() + ?)
    `).bind(await digest(id), purpose, state.role, state.url.origin, account?.id ?? null,
        account?.auth_version ?? null, parent, verified ? state.network : null, payload, challengeSeconds).run();
    return id;
}

function expired() {
    return new AuthError('验证已过期或已使用，请重新开始');
}

export async function loadChallenge(state, id, purpose) {
    if (typeof id !== 'string' || id.length !== 43) throw expired();
    const row = await state.db.prepare(`
        SELECT token_hash, purpose, account_id, auth_version, parent_hash, verified_network, payload
        FROM auth_challenges WHERE token_hash = ? AND role = ? AND origin = ? AND expires_at > unixepoch()
    `).bind(await digest(id), state.role, state.url.origin).first();
    if (!row || row.purpose !== purpose) throw expired();
    return row;
}

export async function consumeChallenge(db, challenge) {
    const result = await db.prepare(
        'DELETE FROM auth_challenges WHERE token_hash = ? AND expires_at > unixepoch()'
    ).bind(challenge.token_hash).run();
    if (result.meta.changes !== 1) throw expired();
}

export async function limit(db, bucket, maximum, seconds = 300) {
    const row = await db.prepare(`
        INSERT INTO auth_rate_limits (bucket, attempts, expires_at) VALUES (?, 1, unixepoch() + ?)
        ON CONFLICT(bucket) DO UPDATE SET
            attempts = CASE WHEN expires_at <= unixepoch() THEN 1 ELSE attempts + 1 END,
            expires_at = CASE WHEN expires_at <= unixepoch() THEN excluded.expires_at ELSE expires_at END
        WHERE attempts < ? OR expires_at <= unixepoch()
        RETURNING attempts
    `).bind(bucket, seconds, maximum).first();
    if (!row) throw new AuthError('尝试次数过多，请稍后再试', 429);
}

export async function clearLimit(db, bucket) {
    await db.prepare('DELETE FROM auth_rate_limits WHERE bucket = ?').bind(bucket).run();
}

const expiryTables = ['auth_challenges', 'auth_rate_limits', 'idp_admin_sessions', 'idp_admin_challenges'];

async function purgeExpired(db) {
    const probes = expiryTables.map(table =>
        `EXISTS (SELECT 1 FROM ${table} WHERE expires_at <= unixepoch() LIMIT 1) AS ${table}`);
    const due = await db.prepare('SELECT ' + probes.join(', ')).first();
    const deletes = expiryTables.filter(table => due[table]).map(table => db.prepare(`
        DELETE FROM ${table} WHERE rowid IN (
            SELECT rowid FROM ${table} WHERE expires_at <= unixepoch() ORDER BY expires_at LIMIT 64
        )
    `));
    if (deletes.length) await db.batch(deletes);
}

let nextCleanup = 0;
export function cleanExpired(db, ctx) {
    if (Date.now() < nextCleanup) return;
    nextCleanup = Date.now() + 60_000;
    ctx.waitUntil(purgeExpired(db));
}

export function adminIdentity(row) {
    return {
        sub: row.id,
        username: row.username,
        role: normalizeAdminRole(row.role),
        permissions: parseAdminPermissions(row.permissions),
        canManageIdp: Boolean(row.has_gpg),
        auth_version: row.auth_version,
    };
}

export function adminProfile(admin) {
    return {
        id: admin.sub,
        username: admin.username,
        role: admin.role,
        permissions: admin.permissions,
        isSuper: adminIsSuper(admin),
        allAccess: adminIsSuper(admin),
        canManageIdp: admin.canManageIdp,
    };
}

function cookie(url, value, age) {
    const secure = url.protocol === 'https:' ? '; Secure' : '';
    return `adminSession=${value}; Path=/api; Max-Age=${age}; HttpOnly; SameSite=Strict${secure}`;
}

export async function readAdminSession(request, env) {
    const token = request.headers.get('Cookie')?.match(/(?:^|;\s*)adminSession=([\w-]{43})(?:;|$)/)?.[1];
    if (!token || !sameOrigin(request)) return null;
    const hash = await digest(token);
    const row = await env.DB.prepare(`
        SELECT a.id, a.username, a.role, a.permissions, a.auth_version, s.auth_method,
               length(a.gpg_public_key) > 0 AS has_gpg
        FROM idp_admin_sessions s JOIN admins a ON a.id = s.admin_id
        WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > unixepoch()
          AND s.auth_version = a.auth_version AND s.auth_method IN ('passkey', 'totp', 'gpg', 'recovery')
    `).bind(hash).first();
    return row ? { ...adminIdentity(row), sessionHash: hash, method: row.auth_method } : null;
}

export async function endAdminSession(state) {
    const admin = await readAdminSession(state.request, state.env);
    if (admin) {
        await state.db.prepare('DELETE FROM idp_admin_sessions WHERE token_hash = ?').bind(admin.sessionHash).run();
    }
    return authJson({ success: true }, 200, { 'Set-Cookie': cookie(state.url, '', 0) });
}

export async function startAdminSession(state, account, method) {
    if (!['passkey', 'totp', 'gpg', 'recovery'].includes(method)) throw new AuthError('需要二次验证', 401);
    const token = randomId();
    const result = await state.db.prepare(`
        INSERT INTO idp_admin_sessions (token_hash, admin_id, auth_method, auth_version, created_at, expires_at)
        SELECT ?, id, ?, auth_version, unixepoch(), unixepoch() + ? FROM admins
        WHERE id = ? AND auth_version = ?
    `).bind(await digest(token), method, sessionSeconds, account.id, account.auth_version).run();
    if (!result.meta.changes) throw expired();
    return authJson({ success: true, admin: adminProfile(adminIdentity(account)) }, 200, {
        'Set-Cookie': cookie(state.url, token, sessionSeconds),
    });
}
