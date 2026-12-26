import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { exportJWK, generateKeyPair } from 'jose';
import worker from '../worker.js';

const ADMIN_SECRET = 'idp-admin-test-secret-with-at-least-32-bytes';
const REDIRECT_URI = 'http://localhost:3000/callback';
const POST_LOGOUT_URI = 'http://localhost:3000/logout';
const STATIC_CLIENT_ID = 'env-client';
const STATIC_CLIENT_SECRET = 'static-client-secret-with-at-least-32-bytes';

async function req(path, options = {}) {
    const request = new Request(`http://localhost${path}`, options);
    const ctx = createExecutionContext();
    const response = await worker.fetch(request, env, ctx);
    await waitOnExecutionContext(ctx);
    return response;
}

function adminHeaders(secret = ADMIN_SECRET) {
    return {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json',
    };
}

function clientPayload(overrides = {}) {
    return {
        client_name: 'Test downstream app',
        redirect_uris: [REDIRECT_URI],
        post_logout_redirect_uris: [POST_LOGOUT_URI],
        token_endpoint_auth_method: 'client_secret_basic',
        scope: 'openid profile email offline_access',
        grant_types: ['authorization_code', 'refresh_token'],
        ...overrides,
    };
}

async function createTestClient(overrides = {}) {
    const response = await req('/api/idp-admin/clients', {
        method: 'POST',
        headers: adminHeaders(),
        body: JSON.stringify(clientPayload(overrides)),
    });
    expect(response.status).toBe(201);
    return await response.json();
}

async function tokenRequest(clientId, clientSecret) {
    return await req('/oauth/token', {
        method: 'POST',
        headers: {
            Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
            'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
            grant_type: 'authorization_code',
            code: 'not-a-real-code',
            redirect_uri: REDIRECT_URI,
            code_verifier: 'a'.repeat(43),
        }),
    });
}

describe('IdP 管理面板', () => {
    beforeAll(async () => {
        env.TOKEN_SECRET = 'idp-admin-test-session-secret';
        env.OIDC_ISSUER = 'http://localhost';
        env.OIDC_CLIENTS = JSON.stringify([
            {
                client_id: STATIC_CLIENT_ID,
                client_name: 'Env Client',
                client_secret: STATIC_CLIENT_SECRET,
                token_endpoint_auth_method: 'client_secret_basic',
                redirect_uris: [REDIRECT_URI],
            },
        ]);
        const { privateKey } = await generateKeyPair('RS256', { modulusLength: 2048, extractable: true });
        const privateJwk = { ...(await exportJWK(privateKey)), alg: 'RS256', use: 'sig', kid: 'idp-admin-test-key' };
        env.OIDC_SIGNING_JWKS = JSON.stringify({ keys: [privateJwk] });
        env.IDP_ADMIN_SECRET = ADMIN_SECRET;
    });

    beforeEach(async () => {
        await env.DB.prepare('DELETE FROM oidc_dynamic_clients').run();
    });

    it('缺少或错误的访问密钥会被拒绝，未配置时返回 503', async () => {
        const missing = await req('/api/idp-admin/clients');
        expect(missing.status).toBe(401);
        const wrong = await req('/api/idp-admin/clients', { headers: adminHeaders('wrong-secret') });
        expect(wrong.status).toBe(401);

        const previous = env.IDP_ADMIN_SECRET;
        env.IDP_ADMIN_SECRET = 'too-short';
        try {
            const unconfigured = await req('/api/idp-admin/clients', { headers: adminHeaders('too-short') });
            expect(unconfigured.status).toBe(503);
        } finally {
            env.IDP_ADMIN_SECRET = previous;
        }
    });

    it('列出环境变量客户端，且不泄露客户端密钥', async () => {
        const response = await req('/api/idp-admin/clients', { headers: adminHeaders() });
        expect(response.status).toBe(200);
        const text = await response.text();
        const data = JSON.parse(text);
        expect(data.issuer).toBe('http://localhost');
        expect(data.endpoints.discovery).toBe('http://localhost/.well-known/openid-configuration');
        const client = data.clients.find((item) => item.client_id === STATIC_CLIENT_ID);
        expect(client).toMatchObject({
            source: 'env',
            editable: false,
            has_secret: true,
            token_endpoint_auth_method: 'client_secret_basic',
        });
        expect(text).not.toContain(STATIC_CLIENT_SECRET);
    });

    it('可以在面板中新增客户端，并用它通过 OIDC 客户端认证', async () => {
        const result = await createTestClient();
        expect(result.client).toMatchObject({
            source: 'database',
            editable: true,
            client_name: 'Test downstream app',
            redirect_uris: [REDIRECT_URI],
            token_endpoint_auth_method: 'client_secret_basic',
        });
        expect(result.client_id).toBeUndefined();
        expect(result.client.client_id).toMatch(/^client-/);
        expect(result.client_secret).toBeTruthy();
        expect(result.client_secret.length).toBeGreaterThanOrEqual(32);

        const row = await env.DB.prepare('SELECT client_secret_hash FROM oidc_dynamic_clients WHERE client_id = ?')
            .bind(result.client.client_id).first();
        expect(row.client_secret_hash).toBeTruthy();
        expect(row.client_secret_hash).not.toBe(result.client_secret);

        const listed = await (await req('/api/idp-admin/clients', { headers: adminHeaders() })).json();
        expect(listed.clients.some((item) => item.client_id === result.client.client_id && item.source === 'database')).toBe(true);

        const tokenResponse = await tokenRequest(result.client.client_id, result.client_secret);
        expect(tokenResponse.status).toBe(400);
        expect((await tokenResponse.json()).error).toBe('invalid_grant');
    });

    it('可以修改客户端信息，但不允许修改认证方式', async () => {
        const result = await createTestClient();
        const clientId = result.client.client_id;
        const updated = await req(`/api/idp-admin/clients/${encodeURIComponent(clientId)}`, {
            method: 'PUT',
            headers: adminHeaders(),
            body: JSON.stringify({
                client_name: 'Renamed app',
                redirect_uris: ['http://localhost:3000/new-callback'],
                scope: 'openid profile',
                grant_types: ['authorization_code'],
            }),
        });
        expect(updated.status).toBe(200);
        const updatedData = await updated.json();
        expect(updatedData.client).toMatchObject({
            client_name: 'Renamed app',
            redirect_uris: ['http://localhost:3000/new-callback'],
            scope: 'openid profile',
            grant_types: ['authorization_code'],
        });

        const changedMethod = await req(`/api/idp-admin/clients/${encodeURIComponent(clientId)}`, {
            method: 'PUT',
            headers: adminHeaders(),
            body: JSON.stringify({ token_endpoint_auth_method: 'client_secret_post' }),
        });
        expect(changedMethod.status).toBe(400);

        const staticUpdate = await req(`/api/idp-admin/clients/${STATIC_CLIENT_ID}`, {
            method: 'PUT',
            headers: adminHeaders(),
            body: JSON.stringify({ client_name: 'Nope' }),
        });
        expect(staticUpdate.status).toBe(403);
    });

    it('轮换密钥后旧密钥失效，新密钥可用', async () => {
        const result = await createTestClient();
        const clientId = result.client.client_id;
        const oldSecret = result.client_secret;
        const rotated = await req(`/api/idp-admin/clients/${encodeURIComponent(clientId)}/rotate-secret`, {
            method: 'POST',
            headers: adminHeaders(),
        });
        expect(rotated.status).toBe(200);
        const rotatedData = await rotated.json();
        expect(rotatedData.client_secret).toBeTruthy();
        expect(rotatedData.client_secret).not.toBe(oldSecret);

        expect((await tokenRequest(clientId, oldSecret)).status).toBe(401);
        expect((await tokenRequest(clientId, rotatedData.client_secret)).status).toBe(400);
    });

    it('删除客户端后无法再认证，并拒绝删除环境变量客户端', async () => {
        const result = await createTestClient();
        const clientId = result.client.client_id;
        const deleted = await req(`/api/idp-admin/clients/${encodeURIComponent(clientId)}`, {
            method: 'DELETE',
            headers: adminHeaders(),
        });
        expect(deleted.status).toBe(200);
        expect(await env.DB.prepare('SELECT client_id FROM oidc_dynamic_clients WHERE client_id = ?').bind(clientId).first()).toBeNull();
        expect((await tokenRequest(clientId, result.client_secret)).status).toBe(401);

        const staticDelete = await req(`/api/idp-admin/clients/${STATIC_CLIENT_ID}`, {
            method: 'DELETE',
            headers: adminHeaders(),
        });
        expect(staticDelete.status).toBe(403);
    });

    it('校验回调地址、scope 等客户端配置', async () => {
        const noRedirect = await req('/api/idp-admin/clients', {
            method: 'POST',
            headers: adminHeaders(),
            body: JSON.stringify(clientPayload({ redirect_uris: [] })),
        });
        expect(noRedirect.status).toBe(400);

        const insecureRedirect = await req('/api/idp-admin/clients', {
            method: 'POST',
            headers: adminHeaders(),
            body: JSON.stringify(clientPayload({ redirect_uris: ['http://example.com/callback'] })),
        });
        expect(insecureRedirect.status).toBe(400);

        const badScope = await req('/api/idp-admin/clients', {
            method: 'POST',
            headers: adminHeaders(),
            body: JSON.stringify(clientPayload({ scope: 'openid admin' })),
        });
        expect(badScope.status).toBe(400);
    });
});
