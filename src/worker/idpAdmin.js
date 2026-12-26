import { normalizeIssuer, validateRegistration } from './oidc.js';

const PROVIDER_SCOPES = new Set(['openid', 'profile', 'email', 'offline_access']);
const ADMIN_SECRET_MIN_LENGTH = 32;
const REGISTRATION_TOKEN_TTL_SECONDS = 365 * 24 * 60 * 60;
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

function bearerToken(request) {
    return request.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || '';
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

async function requireAdminSecret(request, env) {
    const expected = env.IDP_ADMIN_SECRET;
    if (typeof expected !== 'string' || expected.length < ADMIN_SECRET_MIN_LENGTH) {
        return jsonResponse({ error: `IdP 管理面板未配置 IDP_ADMIN_SECRET（至少 ${ADMIN_SECRET_MIN_LENGTH} 个字符）` }, 503);
    }
    const received = bearerToken(request);
    if (!received || !(await timingSafeTextEqual(received, expected))) {
        return jsonResponse({ error: 'IdP 管理密钥无效' }, 401, { 'WWW-Authenticate': 'Bearer' });
    }
    return null;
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

function auditMutation(env, ctx, logAuditEvent, request, eventType, client, extra = {}) {
    if (!ctx?.waitUntil || typeof logAuditEvent !== 'function') return;
    ctx.waitUntil(logAuditEvent(env, {
        eventType,
        actorAdminId: null,
        actorUsername: 'IdP 管理面板',
        targetTable: 'oidc_dynamic_clients',
        targetId: null,
        summary: {
            client_id: client.client_id,
            client_name: client.client_name,
            ...extra,
        },
        request,
    }));
}

export async function handleIdpAdminRequest(request, env, ctx, { logAuditEvent } = {}) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (!path.startsWith('/api/idp-admin/')) return null;

    const authError = await requireAdminSecret(request, env);
    if (authError) return authError;

    try {
        if (path === '/api/idp-admin/clients') {
            if (request.method === 'GET') return jsonResponse(await listClients(env));
            if (request.method === 'POST') {
                const result = await createClient(env, await readJsonBody(request));
                auditMutation(env, ctx, logAuditEvent, request, 'create', result.client);
                return jsonResponse(result, 201);
            }
            return jsonResponse({ error: '不支持的请求方法' }, 405);
        }

        const rotateMatch = path.match(/^\/api\/idp-admin\/clients\/([^/]+)\/rotate-secret$/);
        if (rotateMatch && request.method === 'POST') {
            const clientId = decodeClientId(rotateMatch[1]);
            const result = await rotateClientSecret(env, clientId);
            auditMutation(env, ctx, logAuditEvent, request, 'update', result.client, { action: 'rotate_secret' });
            return jsonResponse(result);
        }

        const clientMatch = path.match(/^\/api\/idp-admin\/clients\/([^/]+)$/);
        if (clientMatch) {
            const clientId = decodeClientId(clientMatch[1]);
            if (request.method === 'PUT' || request.method === 'PATCH') {
                const result = await updateClient(env, clientId, await readJsonBody(request));
                auditMutation(env, ctx, logAuditEvent, request, 'update', result.client);
                return jsonResponse(result);
            }
            if (request.method === 'DELETE') {
                const result = await deleteClient(env, clientId);
                auditMutation(env, ctx, logAuditEvent, request, 'delete', result.client);
                return jsonResponse({ success: true, client_id: result.client_id });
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
