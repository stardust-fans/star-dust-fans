import * as openpgp from 'openpgp';
import { normalizeIssuer, validateRegistration } from './oidc.js';

const PROVIDER_SCOPES = new Set(['openid', 'profile', 'email', 'offline_access']);
const REGISTRATION_TOKEN_TTL_SECONDS = 365 * 24 * 60 * 60;
const GPG_CHALLENGE_TTL_SECONDS = 5 * 60;
const GPG_SESSION_TTL_SECONDS = 12 * 60 * 60;
const GPG_SESSION_COOKIE = 'idpAdminSession';
const DUMMY_PASSWORD_HASH = 'pbkdf2-sha256$50000$5odBT/N538xlVrDF/a45bQ==$UjyWXvGUTYv1q1mx6ejZ+fX0hYR8v1eQFt8nq5eRopU=';
const encoder = new TextEncoder();

class IdpAdminError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.name = 'IdpAdminError';
        this.status = status;
    }
}

function nowSeconds() {
    return Math.floor(Date.now() / 1000);
}

function randomToken() {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Base64Url(value) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
    let binary = '';
    for (const byte of digest) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function timingSafeTextEqual(left, right) {
    if (typeof left !== 'string' || typeof right !== 'string') return false;
    const [leftDigest, rightDigest] = await Promise.all([
        crypto.subtle.digest('SHA-256', encoder.encode(left)),
        crypto.subtle.digest('SHA-256', encoder.encode(right)),
    ]);
    return crypto.subtle.timingSafeEqual(leftDigest, rightDigest);
}

function base64ToBytes(encoded) {
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
}

async function verifyPasswordHash(password, encoded) {
    try {
        const [algorithm, iterationsText, saltText, expectedText] = String(encoded).split('$');
        if (algorithm !== 'pbkdf2-sha256') return false;
        const iterations = Number.parseInt(iterationsText, 10);
        if (!Number.isSafeInteger(iterations) || iterations <= 0) return false;
        const salt = base64ToBytes(saltText);
        const expected = base64ToBytes(expectedText);
        const keyMaterial = await crypto.subtle.importKey(
            'raw', encoder.encode(password), { name: 'PBKDF2' }, false, ['deriveBits']
        );
        const derivedBits = await crypto.subtle.deriveBits(
            { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, keyMaterial, expected.length * 8
        );
        const actual = new Uint8Array(derivedBits);
        if (actual.length !== expected.length) return false;
        return crypto.subtle.timingSafeEqual(actual, expected);
    } catch {
        return false;
    }
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            'Content-Type': 'application/json; charset=UTF-8',
            'Cache-Control': 'no-store',
            'Pragma': 'no-cache',
            ...extraHeaders,
        },
    });
}

function parseJson(value) {
    try {
        return JSON.parse(value);
    } catch {
        return null;
    }
}

function parseArray(value) {
    const parsed = parseJson(value);
    return Array.isArray(parsed) ? parsed : [];
}

function normalizeScopes(value) {
    return [...new Set(String(value || '').split(/\s+/).filter(Boolean))];
}

function isConfidentialAuthMethod(method) {
    return method === 'client_secret_basic' || method === 'client_secret_post';
}

function publicJwks(jwks) {
    if (!jwks || !Array.isArray(jwks.keys)) return null;
    return {
        ...jwks,
        keys: jwks.keys
            .filter((key) => key && typeof key === 'object')
            .map(({ d: _d, p: _p, q: _q, dp: _dp, dq: _dq, qi: _qi, oth: _oth, ...publicKey }) => publicKey),
    };
}

/* -------------------------------------------------------------------------- */
/* OIDC 客户端                                                                */
/* -------------------------------------------------------------------------- */

function readStaticClients(env) {
    if (typeof env.OIDC_CLIENTS !== 'string' || !env.OIDC_CLIENTS.trim()) {
        return { clients: [], warning: 'OIDC_CLIENTS 未配置，环境变量客户端不会出现在列表中。' };
    }
    let rawClients;
    try {
        rawClients = JSON.parse(env.OIDC_CLIENTS);
    } catch {
        return { clients: [], warning: 'OIDC_CLIENTS 不是有效的 JSON，环境变量客户端无法展示。' };
    }
    if (!Array.isArray(rawClients)) {
        return { clients: [], warning: 'OIDC_CLIENTS 必须是客户端数组。' };
    }

    const clients = [];
    const seen = new Set();
    for (const raw of rawClients) {
        if (!raw || typeof raw !== 'object') continue;
        const clientId = typeof raw.client_id === 'string' ? raw.client_id.trim() : '';
        if (!clientId || seen.has(clientId)) continue;
        seen.add(clientId);
        const method = raw.token_endpoint_auth_method || (raw.client_secret ? 'client_secret_basic' : 'none');
        clients.push({
            client_id: clientId,
            client_name: typeof raw.client_name === 'string' && raw.client_name.trim() ? raw.client_name.trim() : clientId,
            source: 'env',
            editable: false,
            redirect_uris: Array.isArray(raw.redirect_uris) ? raw.redirect_uris.filter((value) => typeof value === 'string') : [],
            post_logout_redirect_uris: Array.isArray(raw.post_logout_redirect_uris)
                ? raw.post_logout_redirect_uris.filter((value) => typeof value === 'string')
                : [],
            token_endpoint_auth_method: method,
            grant_types: Array.isArray(raw.grant_types) ? raw.grant_types : ['authorization_code', 'refresh_token'],
            response_types: Array.isArray(raw.response_types) ? raw.response_types : ['code'],
            scope: normalizeScopes(typeof raw.scope === 'string' ? raw.scope : 'openid profile email offline_access').join(' '),
            require_signed_request_object: Boolean(raw.require_signed_request_object),
            has_secret: isConfidentialAuthMethod(method) ? Boolean(raw.client_secret) : false,
            jwks: publicJwks(raw.jwks),
            client_secret_expires_at: 0,
            created_at: null,
            updated_at: null,
        });
    }
    return { clients, warning: null };
}

function mapDatabaseClient(row) {
    return {
        client_id: row.client_id,
        client_name: row.client_name,
        source: 'database',
        editable: true,
        redirect_uris: parseArray(row.redirect_uris),
        post_logout_redirect_uris: parseArray(row.post_logout_redirect_uris),
        token_endpoint_auth_method: row.token_endpoint_auth_method,
        grant_types: parseArray(row.grant_types),
        response_types: parseArray(row.response_types),
        scope: normalizeScopes(row.scope).join(' '),
        require_signed_request_object: Boolean(row.require_signed_request_object),
        has_secret: Boolean(row.client_secret_hash),
        jwks: row.jwks ? publicJwks(parseJson(row.jwks)) : null,
        client_secret_expires_at: row.client_secret_expires_at || 0,
        created_at: row.created_at || null,
        updated_at: row.updated_at || null,
    };
}

function readProviderEndpoints(env) {
    let issuer;
    try {
        issuer = normalizeIssuer(env.OIDC_ISSUER);
    } catch {
        return { issuer: null, endpoints: null, warning: 'OIDC_ISSUER 未配置或格式不正确。' };
    }
    return {
        issuer,
        endpoints: {
            discovery: `${issuer}/.well-known/openid-configuration`,
            authorization: `${issuer}/oauth/authorize`,
            token: `${issuer}/oauth/token`,
            userinfo: `${issuer}/oauth/userinfo`,
            end_session: `${issuer}/oauth/logout`,
            jwks: `${issuer}/.well-known/jwks.json`,
        },
        warning: null,
    };
}

function toRegistrationClient(row) {
    return {
        clientId: row.client_id,
        clientName: row.client_name,
        redirectUris: parseArray(row.redirect_uris),
        postLogoutRedirectUris: parseArray(row.post_logout_redirect_uris),
        tokenEndpointAuthMethod: row.token_endpoint_auth_method,
        jwks: row.jwks ? parseJson(row.jwks) : null,
        grantTypes: parseArray(row.grant_types),
        responseTypes: parseArray(row.response_types),
        scope: normalizeScopes(row.scope),
        requireSignedRequestObject: Boolean(row.require_signed_request_object),
    };
}

async function getClientRow(env, clientId) {
    return await env.DB.prepare(
        'SELECT * FROM oidc_dynamic_clients WHERE client_id = ?'
    ).bind(clientId).first();
}

async function readJsonBody(request) {
    const text = await request.text();
    if (encoder.encode(text).byteLength > 64 * 1024) throw new IdpAdminError('请求体过大', 413);
    try {
        const value = JSON.parse(text);
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
        return value;
    } catch {
        throw new IdpAdminError('请求体不是有效 JSON', 400);
    }
}

function friendlyRegistrationError(error) {
    const messages = {
        'redirect_uris are required': '至少需要一个回调地址',
        'Redirect URI is invalid': '回调地址必须是 HTTPS；本地调试可使用 localhost 的 HTTP 地址',
        'Unsupported token endpoint authentication method': '不支持的客户端认证方式',
        'jwks must contain public keys': 'JWKS 必须包含公钥',
        'private_key_jwt requires jwks': 'Private Key JWT 认证需要提供 JWKS',
        'Unsupported grant or response type': '包含不支持的授权类型',
        'Unsupported scope': '包含不支持的 scope',
        'The openid scope is required': 'scope 必须包含 openid',
    };
    return messages[error?.message] || error?.message || '客户端配置不合法';
}

function parseRegistration(body, existing = null) {
    try {
        return validateRegistration(body, { scopes: PROVIDER_SCOPES }, existing);
    } catch (error) {
        throw new IdpAdminError(friendlyRegistrationError(error), 400);
    }
}

async function listClients(env) {
    const staticInfo = readStaticClients(env);
    const provider = readProviderEndpoints(env);
    const staticIds = new Set(staticInfo.clients.map((client) => client.client_id));
    const result = await env.DB.prepare(
        'SELECT * FROM oidc_dynamic_clients ORDER BY created_at DESC, client_id ASC'
    ).all();
    const databaseClients = (result.results || [])
        .filter((row) => !staticIds.has(row.client_id))
        .map(mapDatabaseClient);
    const warnings = [staticInfo.warning, provider.warning].filter(Boolean);
    return {
        issuer: provider.issuer,
        endpoints: provider.endpoints,
        warnings,
        available_scopes: [...PROVIDER_SCOPES],
        clients: [...staticInfo.clients, ...databaseClients],
    };
}

async function createClient(env, body) {
    const registration = parseRegistration(body);
    const staticInfo = readStaticClients(env);
    const staticIds = new Set(staticInfo.clients.map((client) => client.client_id));
    let clientId = '';
    for (let attempt = 0; attempt < 5; attempt += 1) {
        const candidate = `client-${randomToken()}`;
        if (!staticIds.has(candidate) && !(await getClientRow(env, candidate))) {
            clientId = candidate;
            break;
        }
    }
    if (!clientId) throw new IdpAdminError('无法生成唯一客户端 ID', 500);

    const createdAt = nowSeconds();
    const registrationAccessToken = randomToken();
    const clientSecret = isConfidentialAuthMethod(registration.tokenEndpointAuthMethod) ? randomToken() : null;
    await env.DB.prepare(`
        INSERT INTO oidc_dynamic_clients
            (client_id, client_secret_hash, client_name, redirect_uris, post_logout_redirect_uris,
             token_endpoint_auth_method, jwks, grant_types, response_types, scope,
             require_signed_request_object, registration_access_token_hash,
             registration_access_token_expires_at, client_secret_expires_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
        clientId,
        clientSecret ? await sha256Base64Url(clientSecret) : null,
        registration.clientName,
        JSON.stringify(registration.redirectUris),
        JSON.stringify(registration.postLogoutRedirectUris),
        registration.tokenEndpointAuthMethod,
        registration.jwks ? JSON.stringify(registration.jwks) : null,
        JSON.stringify(registration.grantTypes),
        JSON.stringify(registration.responseTypes),
        registration.scope.join(' '),
        registration.requireSignedRequestObject ? 1 : 0,
        await sha256Base64Url(registrationAccessToken),
        createdAt + REGISTRATION_TOKEN_TTL_SECONDS,
        null,
        createdAt,
        createdAt,
    ).run();

    const row = await getClientRow(env, clientId);
    return { client: mapDatabaseClient(row), client_secret: clientSecret };
}

async function updateClient(env, clientId, body) {
    const staticInfo = readStaticClients(env);
    if (staticInfo.clients.some((client) => client.client_id === clientId)) {
        throw new IdpAdminError('环境变量配置的客户端为只读，不能在面板中修改', 403);
    }
    const row = await getClientRow(env, clientId);
    if (!row) throw new IdpAdminError('客户端不存在', 404);
    if (body.token_endpoint_auth_method && body.token_endpoint_auth_method !== row.token_endpoint_auth_method) {
        throw new IdpAdminError('客户端认证方式不可修改；如需更换，请删除后重新创建', 400);
    }
    const registration = parseRegistration(body, toRegistrationClient(row));
    const updatedAt = nowSeconds();
    await env.DB.prepare(`
        UPDATE oidc_dynamic_clients
        SET client_name = ?, redirect_uris = ?, post_logout_redirect_uris = ?,
            token_endpoint_auth_method = ?, jwks = ?, grant_types = ?, response_types = ?,
            scope = ?, require_signed_request_object = ?, updated_at = ?
        WHERE client_id = ?
    `).bind(
        registration.clientName,
        JSON.stringify(registration.redirectUris),
        JSON.stringify(registration.postLogoutRedirectUris),
        registration.tokenEndpointAuthMethod,
        registration.jwks ? JSON.stringify(registration.jwks) : null,
        JSON.stringify(registration.grantTypes),
        JSON.stringify(registration.responseTypes),
        registration.scope.join(' '),
        registration.requireSignedRequestObject ? 1 : 0,
        updatedAt,
        clientId,
    ).run();
    return { client: mapDatabaseClient(await getClientRow(env, clientId)) };
}

async function rotateClientSecret(env, clientId) {
    const staticInfo = readStaticClients(env);
    if (staticInfo.clients.some((client) => client.client_id === clientId)) {
        throw new IdpAdminError('环境变量配置的客户端为只读，不能在面板中轮换密钥', 403);
    }
    const row = await getClientRow(env, clientId);
    if (!row) throw new IdpAdminError('客户端不存在', 404);
    if (!isConfidentialAuthMethod(row.token_endpoint_auth_method)) {
        throw new IdpAdminError('该客户端不使用 Client Secret，无法轮换', 400);
    }
    const clientSecret = randomToken();
    await env.DB.prepare(`
        UPDATE oidc_dynamic_clients
        SET client_secret_hash = ?, client_secret_expires_at = NULL, updated_at = ?
        WHERE client_id = ?
    `).bind(await sha256Base64Url(clientSecret), nowSeconds(), clientId).run();
    return { client: mapDatabaseClient(await getClientRow(env, clientId)), client_secret: clientSecret };
}

async function deleteClient(env, clientId) {
    const staticInfo = readStaticClients(env);
    if (staticInfo.clients.some((client) => client.client_id === clientId)) {
        throw new IdpAdminError('环境变量配置的客户端为只读，不能在面板中删除', 403);
    }
    const row = await getClientRow(env, clientId);
    if (!row) throw new IdpAdminError('客户端不存在', 404);
    const now = nowSeconds();
    await env.DB.batch([
        env.DB.prepare('DELETE FROM oidc_dynamic_clients WHERE client_id = ?').bind(clientId),
        env.DB.prepare('UPDATE oidc_access_tokens SET revoked_at = ? WHERE client_id = ? AND revoked_at IS NULL').bind(now, clientId),
        env.DB.prepare('UPDATE oidc_refresh_tokens SET revoked_at = ? WHERE client_id = ? AND revoked_at IS NULL').bind(now, clientId),
        env.DB.prepare('DELETE FROM oidc_authorization_codes WHERE client_id = ?').bind(clientId),
        env.DB.prepare('DELETE FROM oidc_par_requests WHERE client_id = ?').bind(clientId),
        env.DB.prepare('DELETE FROM oidc_device_authorizations WHERE client_id = ?').bind(clientId),
        env.DB.prepare('DELETE FROM oidc_ciba_requests WHERE client_id = ?').bind(clientId),
    ]);
    return { success: true, client_id: clientId, client: mapDatabaseClient(row) };
}

function decodeClientId(value) {
    let clientId;
    try {
        clientId = decodeURIComponent(value);
    } catch {
        throw new IdpAdminError('客户端 ID 格式不正确', 400);
    }
    if (!clientId || clientId.length > 200 || /[\u0000-\u001f/]/.test(clientId)) {
        throw new IdpAdminError('客户端 ID 格式不正确', 400);
    }
    return clientId;
}

/* -------------------------------------------------------------------------- */
/* GPG 登录                                                                    */
/* -------------------------------------------------------------------------- */

async function isGpgKeyExpired(key) {
    if (!key || typeof key.getExpirationTime !== 'function') return false;
    const expiration = await key.getExpirationTime();
    if (expiration instanceof Date) return expiration.getTime() <= Date.now();
    return typeof expiration === 'number' && expiration > 0 && Number.isFinite(expiration) && expiration * 1000 <= Date.now();
}

async function parseGpgPublicKey(armoredKey) {
    if (typeof armoredKey !== 'string' || !armoredKey.trim()) {
        throw new IdpAdminError('请填写 GPG 公钥', 400);
    }
    const trimmed = armoredKey.trim();
    if (trimmed.length > 64 * 1024) throw new IdpAdminError('GPG 公钥过长', 400);
    if (trimmed.includes('-----BEGIN PGP PRIVATE KEY BLOCK-----')) {
        throw new IdpAdminError('请提供 GPG 公钥，不要粘贴私钥', 400);
    }

    let key;
    try {
        key = await openpgp.readKey({ armoredKey: trimmed });
    } catch {
        throw new IdpAdminError('无法解析 GPG 公钥', 400);
    }
    if (typeof key.isPrivate === 'function' && key.isPrivate()) {
        throw new IdpAdminError('请提供 GPG 公钥，不要粘贴私钥', 400);
    }

    try {
        if (typeof key.isRevoked === 'function' && (await key.isRevoked())) {
            throw new IdpAdminError('该 GPG 公钥已吊销', 400);
        }
        if (await isGpgKeyExpired(key)) {
            throw new IdpAdminError('该 GPG 公钥已过期', 400);
        }
    } catch (error) {
        if (error instanceof IdpAdminError) throw error;
        throw new IdpAdminError('无法校验 GPG 公钥', 400);
    }

    const uid = (key.getUserIDs()[0] || key.getFingerprint()).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 500);
    return {
        armoredKey: trimmed,
        fingerprint: key.getFingerprint().toUpperCase(),
        uid,
        key,
    };
}

function primaryKeyIdFromFingerprint(fingerprint) {
    return String(fingerprint || '').replace(/\s+/g, '').toUpperCase().slice(-16);
}

async function verifyPrimaryGpgSignature(armoredPublicKey, armoredSignature) {
    if (!armoredSignature.includes('-----BEGIN PGP SIGNED MESSAGE-----')
        || !armoredSignature.includes('-----BEGIN PGP SIGNATURE-----')) {
        throw new IdpAdminError('请粘贴 gpg --clearsign 生成的完整签名块', 400);
    }

    let publicKey;
    let cleartextMessage;
    try {
        publicKey = await openpgp.readKey({ armoredKey: armoredPublicKey });
        cleartextMessage = await openpgp.readCleartextMessage({ cleartextMessage: armoredSignature });
    } catch {
        throw new IdpAdminError('无法解析 GPG 签名，请确认使用 gpg --clearsign 生成', 400);
    }

    const primaryKeyId = primaryKeyIdFromFingerprint(publicKey.getFingerprint());
    if (!primaryKeyId) throw new IdpAdminError('管理员 GPG 公钥无效', 500);

    let verificationResult;
    try {
        verificationResult = await openpgp.verify({
            message: cleartextMessage,
            verificationKeys: publicKey,
        });
    } catch {
        throw new IdpAdminError('GPG 签名验证失败', 401);
    }

    let primaryVerified = false;
    let subkeyVerified = false;
    for (const signature of verificationResult.signatures || []) {
        let verified = false;
        try {
            await signature.verified;
            verified = true;
        } catch {
            // 签名无效时继续检查其它签名
        }
        if (!verified) continue;
        const signerKeyId = signature.keyID.toHex().toUpperCase();
        if (signerKeyId === primaryKeyId) {
            primaryVerified = true;
        } else if (publicKey.getKeyIDs().some((id) => id.toHex().toUpperCase() === signerKeyId)) {
            subkeyVerified = true;
        }
    }

    if (!primaryVerified) {
        if (subkeyVerified) {
            throw new IdpAdminError(`必须使用主密钥 ${primaryKeyId} 签名，不能使用子密钥`, 401);
        }
        throw new IdpAdminError('GPG 签名验证失败或签名密钥不属于该管理员', 401);
    }

    return {
        primaryKeyId,
        signedText: cleartextMessage.getText(),
    };
}

function getSessionToken(request) {
    const header = request.headers.get('Cookie') || '';
    for (const part of header.split(';')) {
        const trimmed = part.trim();
        const separator = trimmed.indexOf('=');
        if (separator < 0 || trimmed.slice(0, separator) !== GPG_SESSION_COOKIE) continue;
        try {
            return decodeURIComponent(trimmed.slice(separator + 1));
        } catch {
            return '';
        }
    }
    return '';
}

function sessionCookie(request, token, maxAge = GPG_SESSION_TTL_SECONDS) {
    const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
    return `${GPG_SESSION_COOKIE}=${token}; Path=/api/idp-admin; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

function clearSessionCookie(request) {
    return sessionCookie(request, '', 0);
}

async function authenticateAdminSession(request, env) {
    const token = getSessionToken(request);
    if (!token) return null;
    const tokenHash = await sha256Base64Url(token);
    const row = await env.DB.prepare(`
        SELECT s.token_hash, s.expires_at, a.id, a.username, a.role
        FROM idp_admin_sessions s
        JOIN admins a ON a.id = s.admin_id
        WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ?
          AND a.gpg_public_key IS NOT NULL AND a.gpg_public_key <> ''
    `).bind(tokenHash, nowSeconds()).first();
    if (!row) return null;
    return {
        sessionHash: row.token_hash,
        expiresAt: row.expires_at,
        admin: { id: row.id, username: row.username, role: row.role },
    };
}

async function createAdminSession(env, adminId) {
    const token = randomToken();
    const now = nowSeconds();
    const expiresAt = now + GPG_SESSION_TTL_SECONDS;
    await env.DB.prepare(
        'INSERT INTO idp_admin_sessions (token_hash, admin_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
    ).bind(await sha256Base64Url(token), adminId, expiresAt, now).run();
    return { token, expiresAt };
}

async function revokeSession(env, sessionHash) {
    if (!sessionHash) return;
    await env.DB.prepare(
        'UPDATE idp_admin_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL'
    ).bind(nowSeconds(), sessionHash).run();
}

async function revokeAdminSessions(env, adminId) {
    await env.DB.prepare(
        'UPDATE idp_admin_sessions SET revoked_at = ? WHERE admin_id = ? AND revoked_at IS NULL'
    ).bind(nowSeconds(), adminId).run();
}

async function cleanupAuth(env, now = nowSeconds()) {
    await env.DB.batch([
        env.DB.prepare('DELETE FROM idp_admin_challenges WHERE expires_at <= ? OR consumed_at IS NOT NULL').bind(now),
        env.DB.prepare('DELETE FROM idp_admin_sessions WHERE expires_at <= ? OR revoked_at IS NOT NULL').bind(now),
    ]);
}

async function createGpgChallenge(env, admin) {
    const now = nowSeconds();
    const challengeId = randomToken();
    const challengeText = `stardust-idp-login:${randomToken()}`;
    const expiresAt = now + GPG_CHALLENGE_TTL_SECONDS;
    await cleanupAuth(env, now);
    await env.DB.prepare(
        'INSERT INTO idp_admin_challenges (id, admin_id, challenge_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)'
    ).bind(challengeId, admin.id, await sha256Base64Url(challengeText), expiresAt, now).run();
    return { challengeId, challengeText, expiresAt };
}

/* -------------------------------------------------------------------------- */
/* 管理员 GPG 公钥                                                             */
/* -------------------------------------------------------------------------- */

function adminProfile(admin) {
    return { id: admin.id, username: admin.username, role: admin.role };
}

function mapAdminRow(row) {
    return {
        id: row.id,
        username: row.username,
        role: row.role,
        has_gpg: Boolean(row.gpg_public_key),
        gpg_key_fingerprint: row.gpg_key_fingerprint || null,
        gpg_key_uid: row.gpg_key_uid || null,
        gpg_key_updated_at: row.gpg_key_updated_at || null,
    };
}

async function getAdminById(env, adminId) {
    return await env.DB.prepare(
        'SELECT id, username, role, gpg_public_key, gpg_key_fingerprint, gpg_key_uid, gpg_key_updated_at FROM admins WHERE id = ?'
    ).bind(adminId).first();
}

async function getAdminByUsername(env, username) {
    return await env.DB.prepare(
        'SELECT id, username, role, gpg_public_key, gpg_key_fingerprint FROM admins WHERE username = ?'
    ).bind(username).first();
}

async function authenticateAdminWithPassword(env, username, password) {
    const admin = await env.DB.prepare(
        'SELECT id, username, role, password_hash, gpg_public_key FROM admins WHERE username = ?'
    ).bind(username).first();
    const passwordOk = await verifyPasswordHash(password, admin?.password_hash || DUMMY_PASSWORD_HASH);
    if (!admin || !passwordOk || !admin.gpg_public_key) return null;
    return admin;
}

async function listAdmins(env, viewerId) {
    const result = await env.DB.prepare(
        'SELECT id, username, role, gpg_public_key, gpg_key_fingerprint, gpg_key_uid, gpg_key_updated_at FROM admins ORDER BY id ASC'
    ).all();
    return (result.results || []).map((row) => ({
        ...mapAdminRow(row),
        is_current: row.id === viewerId,
    }));
}

async function clearAdminChallengesAndSessions(env, adminId) {
    const now = nowSeconds();
    await env.DB.batch([
        env.DB.prepare('DELETE FROM idp_admin_challenges WHERE admin_id = ?').bind(adminId),
        env.DB.prepare('UPDATE idp_admin_sessions SET revoked_at = ? WHERE admin_id = ? AND revoked_at IS NULL').bind(now, adminId),
    ]);
}

async function setAdminGpgKey(env, adminId, armoredKey) {
    const info = await parseGpgPublicKey(armoredKey);
    const admin = await getAdminById(env, adminId);
    if (!admin) throw new IdpAdminError('管理员不存在', 404);
    const now = nowSeconds();
    await env.DB.prepare(`
        UPDATE admins
        SET gpg_public_key = ?, gpg_key_fingerprint = ?, gpg_key_uid = ?, gpg_key_updated_at = ?
        WHERE id = ?
    `).bind(info.armoredKey, info.fingerprint, info.uid, now, adminId).run();
    await clearAdminChallengesAndSessions(env, adminId);
    return { success: true, admin: mapAdminRow(await getAdminById(env, adminId)) };
}

async function removeAdminGpgKey(env, adminId) {
    const admin = await getAdminById(env, adminId);
    if (!admin) throw new IdpAdminError('管理员不存在', 404);
    if (!admin.gpg_public_key) throw new IdpAdminError('该管理员尚未绑定 GPG 公钥', 404);
    const result = await env.DB.prepare(`
        UPDATE admins
        SET gpg_public_key = NULL, gpg_key_fingerprint = NULL, gpg_key_uid = NULL, gpg_key_updated_at = NULL
        WHERE id = ? AND (
            SELECT COUNT(*) FROM admins WHERE gpg_public_key IS NOT NULL AND gpg_public_key <> ''
        ) > 1
    `).bind(adminId).run();
    if (result.meta?.changes !== 1) {
        throw new IdpAdminError('至少保留一个可登录管理面板的 GPG 管理员', 409);
    }
    await clearAdminChallengesAndSessions(env, adminId);
    return { success: true, admin: mapAdminRow(await getAdminById(env, adminId)) };
}

function parseAdminId(value) {
    if (!/^\d+$/.test(value)) throw new IdpAdminError('管理员 ID 格式不正确', 400);
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id <= 0) throw new IdpAdminError('管理员 ID 格式不正确', 400);
    return id;
}

/* -------------------------------------------------------------------------- */
/* 审计                                                                        */
/* -------------------------------------------------------------------------- */

function auditMutation(env, ctx, logAuditEvent, request, eventType, actor, targetTable, targetId, summary) {
    if (!ctx?.waitUntil || typeof logAuditEvent !== 'function') return;
    ctx.waitUntil(logAuditEvent(env, {
        eventType,
        actorAdminId: actor?.id ?? null,
        actorUsername: actor?.username ?? null,
        targetTable,
        targetId,
        summary,
        request,
    }));
}

/* -------------------------------------------------------------------------- */
/* 请求入口                                                                    */
/* -------------------------------------------------------------------------- */

export async function handleIdpAdminRequest(request, env, ctx, { logAuditEvent } = {}) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (!path.startsWith('/api/idp-admin/')) return null;

    try {
        if (path === '/api/idp-admin/auth/challenge') {
            if (request.method !== 'POST') return jsonResponse({ error: '不支持的请求方法' }, 405);
            const body = await readJsonBody(request);
            const username = typeof body.username === 'string' ? body.username.trim() : '';
            if (!username || username.length > 50) throw new IdpAdminError('管理员用户名无效', 400);
            const admin = await getAdminByUsername(env, username);
            if (!admin || !admin.gpg_public_key) {
                throw new IdpAdminError('管理员不存在或尚未绑定 GPG 公钥', 400);
            }
            let primaryKeyId = primaryKeyIdFromFingerprint(admin.gpg_key_fingerprint);
            if (!primaryKeyId) {
                const storedKey = await openpgp.readKey({ armoredKey: admin.gpg_public_key });
                primaryKeyId = storedKey.getKeyIDs()[0].toHex().toUpperCase();
            }
            const challenge = await createGpgChallenge(env, admin);
            return jsonResponse({
                challenge_id: challenge.challengeId,
                challenge_text: challenge.challengeText,
                primary_key_id: primaryKeyId,
                expires_at: challenge.expiresAt,
            });
        }

        if (path === '/api/idp-admin/auth/password') {
            if (request.method !== 'POST') return jsonResponse({ error: '不支持的请求方法' }, 405);
            const body = await readJsonBody(request);
            const username = typeof body.username === 'string' ? body.username.trim() : '';
            const password = typeof body.password === 'string' ? body.password : '';
            if (!username || username.length > 50 || !password || password.length > 512) {
                throw new IdpAdminError('管理员账号或密码格式不正确', 400);
            }
            const admin = await authenticateAdminWithPassword(env, username, password);
            if (!admin) {
                throw new IdpAdminError('管理员账号或密码错误，或该账号尚未绑定 GPG 公钥', 401);
            }
            const session = await createAdminSession(env, admin.id);
            const profile = adminProfile(admin);
            auditMutation(env, ctx, logAuditEvent, request, 'login_success', profile, null, null, { method: 'admin-password' });
            return jsonResponse({ success: true, admin: profile, expires_at: session.expiresAt }, 200, {
                'Set-Cookie': sessionCookie(request, session.token),
            });
        }

        if (path === '/api/idp-admin/auth/verify') {
            if (request.method !== 'POST') return jsonResponse({ error: '不支持的请求方法' }, 405);
            const body = await readJsonBody(request);
            const challengeId = typeof body.challenge_id === 'string' ? body.challenge_id.trim() : '';
            const signature = typeof body.signature === 'string' ? body.signature.trim() : '';
            if (!challengeId || !signature || challengeId.length > 200 || signature.length > 32 * 1024) {
                throw new IdpAdminError('挑战或签名格式不正确', 400);
            }
            const now = nowSeconds();
            const row = await env.DB.prepare(`
                SELECT c.id, c.admin_id, c.challenge_hash, c.expires_at, c.consumed_at,
                       a.username, a.role, a.gpg_public_key
                FROM idp_admin_challenges c
                JOIN admins a ON a.id = c.admin_id
                WHERE c.id = ? AND a.gpg_public_key IS NOT NULL AND a.gpg_public_key <> ''
            `).bind(challengeId).first();
            if (!row || row.consumed_at || row.expires_at <= now) {
                throw new IdpAdminError('签名挑战已过期或无效，请重新获取挑战', 400);
            }

            const verification = await verifyPrimaryGpgSignature(row.gpg_public_key, signature);
            const signedHash = await sha256Base64Url(verification.signedText.trim());
            if (!(await timingSafeTextEqual(signedHash, row.challenge_hash))) {
                throw new IdpAdminError('签名内容与本次挑战不匹配', 401);
            }

            const consumed = await env.DB.prepare(
                'UPDATE idp_admin_challenges SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL AND expires_at > ?'
            ).bind(now, challengeId, now).run();
            if (consumed.meta?.changes !== 1) {
                throw new IdpAdminError('签名挑战已过期或无效，请重新获取挑战', 400);
            }
            const session = await createAdminSession(env, row.admin_id);
            const admin = { id: row.admin_id, username: row.username, role: row.role };
            auditMutation(env, ctx, logAuditEvent, request, 'login_success', admin, null, null, { method: 'gpg-primary-sign' });
            return jsonResponse({ success: true, admin: adminProfile(admin), expires_at: session.expiresAt }, 200, {
                'Set-Cookie': sessionCookie(request, session.token),
            });
        }

        if (path === '/api/idp-admin/auth/logout') {
            if (request.method !== 'POST') return jsonResponse({ error: '不支持的请求方法' }, 405);
            const token = getSessionToken(request);
            if (token) await revokeSession(env, await sha256Base64Url(token));
            return jsonResponse({ success: true }, 200, { 'Set-Cookie': clearSessionCookie(request) });
        }

        const auth = await authenticateAdminSession(request, env);
        if (!auth) return jsonResponse({ error: '请先使用 GPG 登录' }, 401);
        const viewer = adminProfile(auth.admin);

        if (path === '/api/idp-admin/clients') {
            if (request.method === 'GET') {
                return jsonResponse({ ...(await listClients(env)), viewer });
            }
            if (request.method === 'POST') {
                const result = await createClient(env, await readJsonBody(request));
                auditMutation(env, ctx, logAuditEvent, request, 'create', viewer, 'oidc_dynamic_clients', null, {
                    client_id: result.client.client_id,
                    client_name: result.client.client_name,
                });
                return jsonResponse(result, 201);
            }
            return jsonResponse({ error: '不支持的请求方法' }, 405);
        }

        const rotateMatch = path.match(/^\/api\/idp-admin\/clients\/([^/]+)\/rotate-secret$/);
        if (rotateMatch) {
            if (request.method !== 'POST') return jsonResponse({ error: '不支持的请求方法' }, 405);
            const clientId = decodeClientId(rotateMatch[1]);
            const result = await rotateClientSecret(env, clientId);
            auditMutation(env, ctx, logAuditEvent, request, 'update', viewer, 'oidc_dynamic_clients', null, {
                client_id: result.client.client_id,
                client_name: result.client.client_name,
                action: 'rotate_secret',
            });
            return jsonResponse(result);
        }

        const clientMatch = path.match(/^\/api\/idp-admin\/clients\/([^/]+)$/);
        if (clientMatch) {
            const clientId = decodeClientId(clientMatch[1]);
            if (request.method === 'PUT' || request.method === 'PATCH') {
                const result = await updateClient(env, clientId, await readJsonBody(request));
                auditMutation(env, ctx, logAuditEvent, request, 'update', viewer, 'oidc_dynamic_clients', null, {
                    client_id: result.client.client_id,
                    client_name: result.client.client_name,
                });
                return jsonResponse(result);
            }
            if (request.method === 'DELETE') {
                const result = await deleteClient(env, clientId);
                auditMutation(env, ctx, logAuditEvent, request, 'delete', viewer, 'oidc_dynamic_clients', null, {
                    client_id: result.client.client_id,
                    client_name: result.client.client_name,
                });
                return jsonResponse({ success: true, client_id: result.client_id });
            }
            return jsonResponse({ error: '不支持的请求方法' }, 405);
        }

        if (path === '/api/idp-admin/admins') {
            if (request.method !== 'GET') return jsonResponse({ error: '不支持的请求方法' }, 405);
            return jsonResponse({ viewer, admins: await listAdmins(env, auth.admin.id) });
        }

        const gpgMatch = path.match(/^\/api\/idp-admin\/admins\/(\d+)\/gpg$/);
        if (gpgMatch) {
            const adminId = parseAdminId(gpgMatch[1]);
            if (request.method === 'PUT' || request.method === 'PATCH') {
                const body = await readJsonBody(request);
                const publicKey = typeof body.public_key === 'string' ? body.public_key : '';
                const result = await setAdminGpgKey(env, adminId, publicKey);
                auditMutation(env, ctx, logAuditEvent, request, 'update', viewer, 'admins', adminId, {
                    action: 'set_gpg',
                    fingerprint: result.admin.gpg_key_fingerprint,
                });
                return jsonResponse(result);
            }
            if (request.method === 'DELETE') {
                const result = await removeAdminGpgKey(env, adminId);
                auditMutation(env, ctx, logAuditEvent, request, 'update', viewer, 'admins', adminId, {
                    action: 'remove_gpg',
                });
                return jsonResponse(result);
            }
            return jsonResponse({ error: '不支持的请求方法' }, 405);
        }

        return jsonResponse({ error: '接口不存在' }, 404);
    } catch (error) {
        if (error instanceof IdpAdminError) return jsonResponse({ error: error.message }, error.status);
        console.error('❌ IdP 管理接口错误:', error.message);
        return jsonResponse({ error: '服务器内部错误' }, 500);
    }
}
