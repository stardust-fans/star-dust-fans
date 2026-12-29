import {
    generateAuthenticationOptions, generateRegistrationOptions,
    verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { base64url, CompactEncrypt, compactDecrypt } from 'jose';
import { Secret, TOTP } from 'otpauth';
import { guardLogin } from './turnstile.js';
import {
    AuthError, clearLimit, consumeChallenge, limit, loadChallenge, randomId, relyingParty, saveChallenge,
} from './authState.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function otpKey(env) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(env.TOTP_ENCRYPTION_KEY || '')) {
        throw new AuthError('动态验证码服务尚未配置', 503);
    }
    return base64url.decode(env.TOTP_ENCRYPTION_KEY);
}

function authenticator(state, account, secret) {
    return new TOTP({
        issuer: state.role === 'admin' ? '星尘后台' : '星尘粉丝站',
        label: account.username, secret, algorithm: 'SHA1', digits: 6, period: 30,
    });
}

export async function beginTotp(state, { account, parent }) {
    if (account.has_totp) throw new AuthError('动态验证码已启用', 409);
    const secret = new Secret({ size: 20 });
    const sealed = await new CompactEncrypt(encoder.encode(secret.base32))
        .setProtectedHeader({ alg: 'dir', enc: 'A256GCM', kid: `${state.role}:${account.id}` })
        .encrypt(otpKey(state.env));
    const setupId = await saveChallenge(state, 'totp-setup', account, sealed, parent);
    return { setupId, secret: secret.base32, otpauth: authenticator(state, account, secret).toString() };
}

function invalidTotp(state) {
    return new AuthError(state.url.pathname === '/api/login' ? '账号或动态验证码错误' : '动态验证码无效或已使用', 401);
}

async function checkCode(state, account, encrypted) {
    const { db, role, body } = state;
    const bucket = `otp:${role}:${account.id}`;
    await limit(db, bucket, 5);
    const invalid = invalidTotp(state);
    if (typeof body.code !== 'string' || !/^\d{6}$/.test(body.code)) throw invalid;
    const { plaintext, protectedHeader } = await compactDecrypt(encrypted, otpKey(state.env), {
        keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'],
    });
    if (protectedHeader.kid !== `${role}:${account.id}`) throw invalid;
    const now = Date.now();
    const totp = authenticator(state, account, Secret.fromBase32(decoder.decode(plaintext)));
    const delta = totp.validate({ token: body.code, timestamp: now, window: 1 });
    if (delta === null) throw invalid;
    return { counter: Math.floor(now / 30000) + delta, bucket };
}

export async function verifyTotp(state, account) {
    const { db, owner } = state;
    const row = await db.prepare(`SELECT secret FROM auth_totp WHERE ${owner} = ?`).bind(account.id).first();
    if (!row) throw new AuthError('账号或动态验证码错误', 401);
    const { counter, bucket } = await checkCode(state, account, row.secret);
    const updated = await db.prepare(`
        UPDATE auth_totp SET last_counter = ?
        WHERE ${owner} = ? AND last_counter < ? AND secret = ?
    `).bind(counter, account.id, counter, row.secret).run();
    if (!updated.meta.changes) throw invalidTotp(state);
    await clearLimit(db, bucket);
}

async function boundChallenge(state, id, purpose, grant) {
    const row = await loadChallenge(state, id, purpose);
    if (row.account_id !== (grant?.account.id ?? null) ||
        row.auth_version !== (grant?.account.auth_version ?? null) ||
        row.parent_hash !== (grant?.parent ?? null)) {
        throw new AuthError('验证请求不匹配，请重新开始');
    }
    return row;
}

export async function enableTotp(state, grant) {
    const { db, owner, table, body } = state;
    const { account } = grant;
    if (account.has_totp) throw new AuthError('动态验证码已启用', 409);
    const pending = await boundChallenge(state, body.setupId, 'totp-setup', grant);
    const { counter, bucket } = await checkCode(state, account, pending.payload);
    await consumeChallenge(db, pending);
    await clearLimit(db, bucket);
    return db.prepare(`
        INSERT INTO auth_totp (${owner}, secret, last_counter)
        SELECT id, ?, ? FROM ${table} WHERE id = ? AND auth_version = ?
    `).bind(pending.payload, counter, account.id, account.auth_version);
}

export async function listPasskeys(state, account) {
    const { db, owner } = state;
    const result = await db.prepare(`
        SELECT credential_id AS id, name, created_at, last_used_at FROM auth_passkeys
        WHERE ${owner} = ? ORDER BY rp_id, created_at
    `).bind(account.id).all();
    return result.results;
}

export async function passkeyOptions(state, grant, registering) {
    const rpID = relyingParty(state.url);
    const account = grant?.account;
    const existing = account ? (await state.db.prepare(`
        SELECT credential_id, user_handle FROM auth_passkeys WHERE ${state.owner} = ? AND rp_id = ?
    `).bind(account.id, rpID).all()).results : [];
    const credentials = existing.map(row => ({ id: row.credential_id }));
    if (registering) {
        if (account.passkey_count >= 10) throw new AuthError('最多可添加 10 个 Passkey', 409);
        const userHandle = existing[0]?.user_handle || randomId();
        const name = state.role === 'admin' ? `${account.username}（管理员）` : account.username;
        const options = await generateRegistrationOptions({
            rpID, rpName: '星尘粉丝站', userID: base64url.decode(userHandle), userName: name,
            userDisplayName: name, attestationType: 'none', excludeCredentials: credentials,
            authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        });
        const payload = JSON.stringify({ challenge: options.challenge, userHandle });
        const challengeId = await saveChallenge(state, 'passkey-register', account, payload, grant.parent);
        return { options, challengeId };
    }
    if (account && !existing.length) throw new AuthError('此账号尚未在当前域名绑定 Passkey');
    const options = await generateAuthenticationOptions({
        rpID, userVerification: 'required', allowCredentials: credentials,
    });
    const challengeId = await saveChallenge(state, 'passkey-login', account, options.challenge, grant?.parent);
    return { options, challengeId };
}

export async function registerPasskey(state, grant) {
    const { db, owner, table, url, body } = state;
    const { account } = grant;
    const rpID = relyingParty(url);
    const name = typeof body.name === 'string' ? body.name.trim() : 'Passkey';
    if (!name || name.length > 64 || /[\u0000-\u001f\u007f]/.test(name)) throw new AuthError('Passkey 名称无效');
    const pending = await boundChallenge(state, body.challengeId, 'passkey-register', grant);
    const { challenge, userHandle } = JSON.parse(pending.payload);
    const result = await verifyRegistrationResponse({
        response: body.response, expectedChallenge: challenge, expectedOrigin: url.origin,
        expectedRPID: rpID, requireUserVerification: true,
    }).catch(() => null);
    if (!result?.verified || !result.registrationInfo.userVerified) throw new AuthError('无法验证此 Passkey', 401);
    await consumeChallenge(db, pending);
    const key = result.registrationInfo.credential;
    const exists = await db.prepare('SELECT 1 FROM auth_passkeys WHERE credential_id = ?').bind(key.id).first();
    if (exists) throw new AuthError('该 Passkey 已绑定', 409);
    return db.prepare(`
        INSERT INTO auth_passkeys (${owner}, credential_id, rp_id, user_handle, public_key, counter, name)
        SELECT id, ?, ?, ?, ?, ?, ? FROM ${table} WHERE id = ? AND auth_version = ?
    `).bind(key.id, rpID, userHandle, key.publicKey, key.counter, name, account.id, account.auth_version);
}

export async function verifyPasskey(state, grant) {
    const { db, url, body, owner } = state;
    const rpID = relyingParty(url);
    const pending = await boundChallenge(state, body.challengeId, 'passkey-login', grant);
    const response = body.response;
    const invalid = new AuthError('无法验证此 Passkey，请检查账号与设备', 401);
    if (typeof response?.id !== 'string' || response.id.length > 2048) {
        await guardLogin(state, grant?.account.id, grant?.ticket);
        throw invalid;
    }
    const key = await db.prepare(`
        SELECT p.${owner} AS account_id, p.public_key, p.counter, p.user_handle, a.auth_version
        FROM auth_passkeys p JOIN ${state.table} a ON a.id = p.${owner}
        WHERE p.credential_id = ? AND p.rp_id = ?
    `).bind(response.id, rpID).first();
    await guardLogin(state, grant?.account.id ?? key?.account_id, grant?.ticket);
    if (!key?.account_id || (grant && key.account_id !== grant.account.id)) throw invalid;
    const handle = response.response?.userHandle;
    if ((!grant || handle != null) && handle !== key.user_handle) throw invalid;
    const result = await verifyAuthenticationResponse({
        response, expectedChallenge: pending.payload, expectedOrigin: url.origin, expectedRPID: rpID,
        credential: { id: response.id, publicKey: new Uint8Array(key.public_key), counter: key.counter },
        requireUserVerification: true,
    }).catch(() => null);
    if (!result?.verified || !result.authenticationInfo.userVerified) throw invalid;
    await consumeChallenge(db, pending);
    const updated = await db.prepare(`
        UPDATE auth_passkeys SET counter = ?, last_used_at = unixepoch()
        WHERE credential_id = ? AND counter = ? AND ${owner} = ?
    `).bind(result.authenticationInfo.newCounter, response.id, key.counter, key.account_id).run();
    if (!updated.meta.changes) throw invalid;
    return key;
}
