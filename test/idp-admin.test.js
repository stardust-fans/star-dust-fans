import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { exportJWK, generateKeyPair } from 'jose';
import * as openpgp from 'openpgp';
import worker from '../worker.js';
import { passwordHash } from './adminSession.js';

const LEGACY_ADMIN_SECRET = 'idp-admin-test-secret-with-at-least-32-bytes';
const REDIRECT_URI = 'http://localhost:3000/callback';
const POST_LOGOUT_URI = 'http://localhost:3000/logout';
const STATIC_CLIENT_ID = 'env-client';
const STATIC_CLIENT_SECRET = 'static-client-secret-with-at-least-32-bytes';
const TEST_ADMIN_ID = 9200;
const TEST_ADMIN_USERNAME = 'idp-gpg-admin';
const TEST_ADMIN_PASSWORD = 'idp-admin-password-123';
const OTHER_ADMIN_ID = 9201;
const OTHER_ADMIN_USERNAME = 'idp-gpg-other';

let adminPrivateKey;
let adminPublicKey;
let otherPrivateKey;
let otherPublicKey;
let adminKeyInfo;
let otherKeyInfo;
let adminPasswordHash;

const authenticatedCookies = new Set();

async function req(path, options = {}) {
    const cookie = new Headers(options.headers).get('Cookie');
    if (path.startsWith('/api/idp-admin/') && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(options.method) && authenticatedCookies.has(cookie)) {
        const headers = new Headers(options.headers);
        headers.set('Content-Type', 'application/json');
        const body = options.body ? JSON.parse(options.body) : {};
        options = { ...options, headers, body: JSON.stringify({ ...body, reauth: { password: TEST_ADMIN_PASSWORD } }) };
    }
    const request = new Request(`http://localhost${path}`, options);
    const ctx = createExecutionContext();
    const response = await worker.fetch(request, env, ctx);
    await waitOnExecutionContext(ctx);
    return response;
}

function jsonHeaders(cookie = '') {
    return {
        'Content-Type': 'application/json',
        ...(cookie ? { Cookie: cookie } : {}),
    };
}

function sessionCookie(response) {
    const setCookie = response.headers.get('Set-Cookie') || '';
    const firstPart = setCookie.split(';')[0].trim();
    return firstPart.startsWith('adminSession=') && firstPart.length > 'adminSession='.length
        ? firstPart
        : '';
}

async function readKeyInfo(armoredKey) {
    const key = await openpgp.readKey({ armoredKey });
    return {
        fingerprint: key.getFingerprint().toUpperCase(),
        uid: key.getUserIDs()[0] || '',
    };
}

async function signChallenge(challengeText, privateKeyArmored, { primary = true } = {}) {
    const privateKey = await openpgp.readPrivateKey({ armoredKey: privateKeyArmored });
    if (primary) privateKey.subkeys = [];
    const message = await openpgp.createCleartextMessage({ text: challengeText });
    return await openpgp.sign({ message, signingKeys: privateKey });
}

const challengeTickets = new Map();

function passwordLogin(username, password) {
    return req('/api/admin/verify', {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify({ username, password }),
    });
}

async function requestChallenge(username) {
    const login = await passwordLogin(username, TEST_ADMIN_PASSWORD);
    if (login.status !== 200) return login;
    const data = await login.clone().json();
    if (data.next !== 'verify') return login;
    const response = await req('/api/admin/auth/gpg/challenge', {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify({ ticket: data.ticket }),
    });
    if (response.status === 200) {
        const challenge = await response.clone().json();
        challengeTickets.set(challenge.challenge_id, data.ticket);
    }
    return response;
}

function verifyChallenge(challengeId, signature) {
    return req('/api/admin/auth/gpg/verify', {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify({ ticket: challengeTickets.get(challengeId), challenge_id: challengeId, signature }),
    });
}

async function loginAs(username, privateKeyArmored) {
    const challengeResponse = await requestChallenge(username);
    expect(challengeResponse.status).toBe(200);
    const challenge = await challengeResponse.json();
    const signature = await signChallenge(challenge.challenge_text, privateKeyArmored);
    const verifyResponse = await verifyChallenge(challenge.challenge_id, signature);
    expect(verifyResponse.status).toBe(200);
    const cookie = sessionCookie(verifyResponse);
    authenticatedCookies.add(cookie);
    return {
        cookie,
        challenge,
        signature,
    };
}

async function loginAdmin() {
    return await loginAs(TEST_ADMIN_USERNAME, adminPrivateKey);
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

async function createTestClient(cookie, overrides = {}) {
    const response = await req('/api/idp-admin/clients', {
        method: 'POST',
        headers: jsonHeaders(cookie),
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

describe('IdP 管理面板 GPG 主密钥登录', () => {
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
        env.IDP_ADMIN_SECRET = LEGACY_ADMIN_SECRET;

        const { privateKey } = await generateKeyPair('RS256', { modulusLength: 2048, extractable: true });
        const privateJwk = { ...(await exportJWK(privateKey)), alg: 'RS256', use: 'sig', kid: 'idp-admin-test-key' };
        env.OIDC_SIGNING_JWKS = JSON.stringify({ keys: [privateJwk] });

        const adminKeys = await openpgp.generateKey({
            type: 'ecc',
            curve: 'curve25519',
            userIDs: [{ name: 'IdP Admin', email: 'idp-admin@example.com' }],
            subkeys: [{ sign: true, type: 'ecc', curve: 'ed25519' }],
            format: 'armored',
        });
        adminPrivateKey = adminKeys.privateKey;
        adminPublicKey = adminKeys.publicKey;
        adminKeyInfo = await readKeyInfo(adminPublicKey);

        const otherKeys = await openpgp.generateKey({
            type: 'ecc',
            curve: 'curve25519',
            userIDs: [{ name: 'IdP Other', email: 'idp-other@example.com' }],
            subkeys: [{ sign: true, type: 'ecc', curve: 'ed25519' }],
            format: 'armored',
        });
        otherPrivateKey = otherKeys.privateKey;
        otherPublicKey = otherKeys.publicKey;
        otherKeyInfo = await readKeyInfo(otherPublicKey);
        adminPasswordHash = await passwordHash(TEST_ADMIN_PASSWORD);
    });

    beforeEach(async () => {
        challengeTickets.clear();
        await env.DB.batch([
            env.DB.prepare('DELETE FROM auth_challenges'),
            env.DB.prepare('DELETE FROM auth_rate_limits'),
            env.DB.prepare('DELETE FROM idp_admin_sessions'),
            env.DB.prepare('DELETE FROM idp_admin_challenges'),
            env.DB.prepare('DELETE FROM oidc_dynamic_clients'),
        ]);
        await env.DB.prepare('DELETE FROM admins WHERE username IN (?, ?) OR id IN (?, ?)')
            .bind(TEST_ADMIN_USERNAME, OTHER_ADMIN_USERNAME, TEST_ADMIN_ID, OTHER_ADMIN_ID)
            .run();
        await env.DB.prepare(
            "INSERT INTO admins (id, username, password_hash, role, permissions, gpg_public_key, gpg_key_fingerprint, gpg_key_uid, gpg_key_updated_at) VALUES (?, ?, 'unused', 'super', NULL, ?, ?, ?, ?)"
        ).bind(
            TEST_ADMIN_ID,
            TEST_ADMIN_USERNAME,
            adminPublicKey,
            adminKeyInfo.fingerprint,
            adminKeyInfo.uid,
            1700000000,
        ).run();
        await env.DB.prepare(
            "INSERT INTO admins (id, username, password_hash, role, permissions) VALUES (?, ?, 'unused', 'admin', NULL)"
        ).bind(OTHER_ADMIN_ID, OTHER_ADMIN_USERNAME).run();
        await env.DB.prepare('UPDATE admins SET password_hash = ? WHERE id IN (?, ?)')
            .bind(adminPasswordHash, TEST_ADMIN_ID, OTHER_ADMIN_ID).run();
    });

    it('未登录、旧共享密钥和无效会话不能访问管理接口', async () => {
        expect((await req('/api/idp-admin/clients')).status).toBe(401);
        expect((await req('/api/idp-admin/admins')).status).toBe(401);

        const legacy = await req('/api/idp-admin/clients', {
            headers: { Authorization: `Bearer ${LEGACY_ADMIN_SECRET}` },
        });
        expect(legacy.status).toBe(401);

        const invalidCookie = await req('/api/idp-admin/clients', {
            headers: { Cookie: 'adminSession=invalid' },
        });
        expect(invalidCookie.status).toBe(401);
    });

    it('通过 GPG 主密钥签名登录并建立 HttpOnly 会话', async () => {
        const challengeResponse = await requestChallenge(TEST_ADMIN_USERNAME);
        expect(challengeResponse.status).toBe(200);
        expect(challengeResponse.headers.get('Cache-Control')).toContain('no-store');
        const challenge = await challengeResponse.json();
        expect(challenge.challenge_id).toBeTruthy();
        expect(challenge.challenge_text).toMatch(/^stardust-idp-login:/);
        expect(challenge.primary_key_id).toBe(adminKeyInfo.fingerprint.slice(-16));
        expect(challenge.ciphertext).toBeUndefined();

        const row = await env.DB.prepare('SELECT challenge_hash FROM idp_admin_challenges WHERE id = ?')
            .bind(challenge.challenge_id).first();
        expect(row.challenge_hash).toBeTruthy();
        expect(row.challenge_hash).not.toBe(challenge.challenge_text);

        const signature = await signChallenge(challenge.challenge_text, adminPrivateKey);
        expect(signature).toContain('-----BEGIN PGP SIGNED MESSAGE-----');

        const verifyResponse = await verifyChallenge(challenge.challenge_id, signature);
        expect(verifyResponse.status).toBe(200);
        const setCookie = verifyResponse.headers.get('Set-Cookie') || '';
        expect(setCookie).toContain('adminSession=');
        expect(setCookie).toContain('HttpOnly');
        expect(setCookie).toContain('SameSite=Strict');
        expect(setCookie).toContain('Path=/api');
        const verifyData = await verifyResponse.json();
        expect(verifyData.admin).toMatchObject({ username: TEST_ADMIN_USERNAME, role: 'super' });

        const cookie = sessionCookie(verifyResponse);
        expect(cookie).toBeTruthy();

        const listed = await req('/api/idp-admin/clients', { headers: { Cookie: cookie } });
        expect(listed.status).toBe(200);
        expect((await listed.json()).viewer).toMatchObject({ username: TEST_ADMIN_USERNAME });

        const replay = await verifyChallenge(challenge.challenge_id, signature);
        expect(replay.status).toBe(400);
    });

    it('签名内容不匹配不会登录，挑战过期和未绑定 GPG 的管理员会被拒绝', async () => {
        const challengeResponse = await requestChallenge(TEST_ADMIN_USERNAME);
        const challenge = await challengeResponse.json();

        const wrongSignature = await signChallenge(`${challenge.challenge_text}-wrong`, adminPrivateKey);
        const wrong = await verifyChallenge(challenge.challenge_id, wrongSignature);
        expect(wrong.status).toBe(401);
        expect(sessionCookie(wrong)).toBe('');

        const signature = await signChallenge(challenge.challenge_text, adminPrivateKey);
        const correct = await verifyChallenge(challenge.challenge_id, signature);
        expect(correct.status).toBe(200);

        const expiredChallenge = await (await requestChallenge(TEST_ADMIN_USERNAME)).json();
        const expiredSignature = await signChallenge(expiredChallenge.challenge_text, adminPrivateKey);
        await env.DB.prepare('UPDATE idp_admin_challenges SET expires_at = 1 WHERE id = ?')
            .bind(expiredChallenge.challenge_id).run();
        expect((await verifyChallenge(expiredChallenge.challenge_id, expiredSignature)).status).toBe(400);

        expect((await requestChallenge('missing-admin')).status).toBe(401);
        expect((await (await requestChallenge(OTHER_ADMIN_USERNAME)).json()).next).toBe('enroll');
    });

    it('只接受主密钥签名，子密钥签名会被拒绝', async () => {
        const challenge = await (await requestChallenge(TEST_ADMIN_USERNAME)).json();
        const subkeySignature = await signChallenge(challenge.challenge_text, adminPrivateKey, { primary: false });
        const rejected = await verifyChallenge(challenge.challenge_id, subkeySignature);
        expect(rejected.status).toBe(401);
        expect((await rejected.json()).error).toContain('不能使用子密钥');
        expect(sessionCookie(rejected)).toBe('');

        const primarySignature = await signChallenge(challenge.challenge_text, adminPrivateKey);
        expect((await verifyChallenge(challenge.challenge_id, primarySignature)).status).toBe(200);
    });

    it('管理员密码验证后必须完成第二因素', async () => {
        expect((await passwordLogin(TEST_ADMIN_USERNAME, 'wrong-password')).status).toBe(401);
        expect((await passwordLogin('missing-admin', TEST_ADMIN_PASSWORD)).status).toBe(401);
        const enrollment = await passwordLogin(OTHER_ADMIN_USERNAME, TEST_ADMIN_PASSWORD);
        expect((await enrollment.json()).next).toBe('enroll');
        expect(sessionCookie(enrollment)).toBe('');

        const response = await passwordLogin(TEST_ADMIN_USERNAME, TEST_ADMIN_PASSWORD);
        expect(response.status).toBe(200);
        expect(sessionCookie(response)).toBe('');
        expect(await response.json()).toMatchObject({ next: 'verify', methods: ['gpg'], ticket: expect.any(String) });
    });

    it('退出登录会撤销会话并清除 Cookie', async () => {
        const { cookie } = await loginAdmin();
        const logout = await req('/api/admin/auth/logout', {
            method: 'POST',
            headers: { Cookie: cookie },
        });
        expect(logout.status).toBe(200);
        expect(logout.headers.get('Set-Cookie') || '').toContain('adminSession=;');
        expect((await req('/api/idp-admin/clients', { headers: { Cookie: cookie } })).status).toBe(401);
    });

    it('列出环境变量客户端，且不泄露客户端密钥', async () => {
        const { cookie } = await loginAdmin();
        const response = await req('/api/idp-admin/clients', { headers: { Cookie: cookie } });
        expect(response.status).toBe(200);
        const text = await response.text();
        const data = JSON.parse(text);
        expect(data.issuer).toBe('http://localhost');
        expect(data.endpoints.discovery).toBe('http://localhost/.well-known/openid-configuration');
        expect(data.viewer).toMatchObject({ username: TEST_ADMIN_USERNAME });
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
        const { cookie } = await loginAdmin();
        const result = await createTestClient(cookie);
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

        const listed = await (await req('/api/idp-admin/clients', { headers: { Cookie: cookie } })).json();
        expect(listed.clients.some((item) => item.client_id === result.client.client_id && item.source === 'database')).toBe(true);

        const tokenResponse = await tokenRequest(result.client.client_id, result.client_secret);
        expect(tokenResponse.status).toBe(400);
        expect((await tokenResponse.json()).error).toBe('invalid_grant');
    });

    it('可以修改客户端信息，但不允许修改认证方式', async () => {
        const { cookie } = await loginAdmin();
        const result = await createTestClient(cookie);
        const clientId = result.client.client_id;
        const updated = await req(`/api/idp-admin/clients/${encodeURIComponent(clientId)}`, {
            method: 'PUT',
            headers: jsonHeaders(cookie),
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
            headers: jsonHeaders(cookie),
            body: JSON.stringify({ token_endpoint_auth_method: 'client_secret_post' }),
        });
        expect(changedMethod.status).toBe(400);

        const staticUpdate = await req(`/api/idp-admin/clients/${STATIC_CLIENT_ID}`, {
            method: 'PUT',
            headers: jsonHeaders(cookie),
            body: JSON.stringify({ client_name: 'Nope' }),
        });
        expect(staticUpdate.status).toBe(403);
    });

    it('轮换密钥后旧密钥失效，新密钥可用', async () => {
        const { cookie } = await loginAdmin();
        const result = await createTestClient(cookie);
        const clientId = result.client.client_id;
        const oldSecret = result.client_secret;
        const rotated = await req(`/api/idp-admin/clients/${encodeURIComponent(clientId)}/rotate-secret`, {
            method: 'POST',
            headers: { Cookie: cookie },
        });
        expect(rotated.status).toBe(200);
        const rotatedData = await rotated.json();
        expect(rotatedData.client_secret).toBeTruthy();
        expect(rotatedData.client_secret).not.toBe(oldSecret);

        expect((await tokenRequest(clientId, oldSecret)).status).toBe(401);
        expect((await tokenRequest(clientId, rotatedData.client_secret)).status).toBe(400);
    });

    it('删除客户端后无法再认证，并拒绝删除环境变量客户端', async () => {
        const { cookie } = await loginAdmin();
        const result = await createTestClient(cookie);
        const clientId = result.client.client_id;
        const deleted = await req(`/api/idp-admin/clients/${encodeURIComponent(clientId)}`, {
            method: 'DELETE',
            headers: { Cookie: cookie },
        });
        expect(deleted.status).toBe(200);
        expect(await env.DB.prepare('SELECT client_id FROM oidc_dynamic_clients WHERE client_id = ?').bind(clientId).first()).toBeNull();
        expect((await tokenRequest(clientId, result.client_secret)).status).toBe(401);

        const staticDelete = await req(`/api/idp-admin/clients/${STATIC_CLIENT_ID}`, {
            method: 'DELETE',
            headers: { Cookie: cookie },
        });
        expect(staticDelete.status).toBe(403);
    });

    it('校验回调地址、scope 等客户端配置', async () => {
        const { cookie } = await loginAdmin();
        const noRedirect = await req('/api/idp-admin/clients', {
            method: 'POST',
            headers: jsonHeaders(cookie),
            body: JSON.stringify(clientPayload({ redirect_uris: [] })),
        });
        expect(noRedirect.status).toBe(400);

        const insecureRedirect = await req('/api/idp-admin/clients', {
            method: 'POST',
            headers: jsonHeaders(cookie),
            body: JSON.stringify(clientPayload({ redirect_uris: ['http://example.com/callback'] })),
        });
        expect(insecureRedirect.status).toBe(400);

        const badScope = await req('/api/idp-admin/clients', {
            method: 'POST',
            headers: jsonHeaders(cookie),
            body: JSON.stringify(clientPayload({ scope: 'openid admin' })),
        });
        expect(badScope.status).toBe(400);
    });

    it('管理员可以给其他管理员绑定、替换和移除 GPG 公钥', async () => {
        const { cookie } = await loginAdmin();

        const listResponse = await req('/api/idp-admin/admins', { headers: { Cookie: cookie } });
        expect(listResponse.status).toBe(200);
        const listText = await listResponse.text();
        expect(listText).not.toContain('password_hash');
        expect(listText).not.toContain('unused');
        expect(listText).not.toContain('BEGIN PGP PUBLIC KEY BLOCK');
        const list = JSON.parse(listText);
        expect(list.viewer).toMatchObject({ username: TEST_ADMIN_USERNAME });
        expect(list.admins.find((admin) => admin.id === TEST_ADMIN_ID)).toMatchObject({
            username: TEST_ADMIN_USERNAME,
            has_gpg: true,
            is_current: true,
        });
        expect(list.admins.find((admin) => admin.id === OTHER_ADMIN_ID)).toMatchObject({
            username: OTHER_ADMIN_USERNAME,
            has_gpg: false,
        });

        const bindResponse = await req(`/api/idp-admin/admins/${OTHER_ADMIN_ID}/gpg`, {
            method: 'PUT',
            headers: jsonHeaders(cookie),
            body: JSON.stringify({ public_key: otherPublicKey }),
        });
        expect(bindResponse.status).toBe(200);
        const bindData = await bindResponse.json();
        expect(bindData.admin).toMatchObject({
            id: OTHER_ADMIN_ID,
            has_gpg: true,
            gpg_key_fingerprint: otherKeyInfo.fingerprint,
        });

        const otherLogin = await loginAs(OTHER_ADMIN_USERNAME, otherPrivateKey);
        expect(otherLogin.cookie).toBeTruthy();

        const replaceResponse = await req(`/api/idp-admin/admins/${OTHER_ADMIN_ID}/gpg`, {
            method: 'PUT',
            headers: jsonHeaders(cookie),
            body: JSON.stringify({ public_key: otherPublicKey }),
        });
        expect(replaceResponse.status).toBe(200);
        expect((await req('/api/idp-admin/clients', { headers: { Cookie: otherLogin.cookie } })).status).toBe(401);

        const removeResponse = await req(`/api/idp-admin/admins/${OTHER_ADMIN_ID}/gpg`, {
            method: 'DELETE',
            headers: { Cookie: cookie },
        });
        expect(removeResponse.status).toBe(200);
        const unbound = await passwordLogin(OTHER_ADMIN_USERNAME, TEST_ADMIN_PASSWORD);
        expect(sessionCookie(unbound)).toBe('');
        expect((await unbound.json()).next).toBe('enroll');

        const lastAdminRemove = await req(`/api/idp-admin/admins/${TEST_ADMIN_ID}/gpg`, {
            method: 'DELETE',
            headers: { Cookie: cookie },
        });
        expect(lastAdminRemove.status).toBe(409);
    });

    it('拒绝无效或包含私钥的 GPG 公钥', async () => {
        const { cookie } = await loginAdmin();
        const privateKeyResponse = await req(`/api/idp-admin/admins/${OTHER_ADMIN_ID}/gpg`, {
            method: 'PUT',
            headers: jsonHeaders(cookie),
            body: JSON.stringify({ public_key: adminPrivateKey }),
        });
        expect(privateKeyResponse.status).toBe(400);

        const invalidKeyResponse = await req(`/api/idp-admin/admins/${OTHER_ADMIN_ID}/gpg`, {
            method: 'PUT',
            headers: jsonHeaders(cookie),
            body: JSON.stringify({ public_key: 'not-a-gpg-public-key' }),
        });
        expect(invalidKeyResponse.status).toBe(400);
    });
});
