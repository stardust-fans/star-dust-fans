import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { expect, vi } from 'vitest';
import { TOTP, Secret } from 'otpauth';
import { base64url } from 'jose';
import worker from '../worker.js';

export async function passwordHash(password, iterations = 50000) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const keyMaterial = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), { name: 'PBKDF2' }, false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, keyMaterial, 256));
    const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
    return `pbkdf2-sha256$${iterations}$${b64(salt)}$${b64(bits)}`;
}

async function post(path, data) {
    const ctx = createExecutionContext();
    const response = await worker.fetch(new Request('http://localhost/api/admin/' + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
    }), env, ctx);
    await waitOnExecutionContext(ctx);
    expect(response.status).toBe(200);
    return response;
}

const adminSecrets = new Map();
let reauthTime = 0;

export async function withAdminReauth(path, options, send) {
    const cookie = new Headers(options.headers).get('Cookie');
    const secret = adminSecrets.get(cookie);
    if (!secret || !path.startsWith('/api/admin/') || !['POST', 'PUT', 'PATCH', 'DELETE'].includes(options.method)) {
        return send(options);
    }
    reauthTime = Math.max(reauthTime + 30000, Math.floor(Date.now() / 30000) * 30000 + 30000);
    vi.setSystemTime(reauthTime);
    try {
        const code = new TOTP({ secret: Secret.fromBase32(secret), digits: 6, period: 30 }).generate();
        const headers = new Headers(options.headers);
        headers.set('Content-Type', 'application/json');
        const body = options.body ? JSON.parse(options.body) : {};
        return await send({ ...options, headers, body: JSON.stringify({ ...body, reauth: { code } }) });
    } finally {
        vi.useRealTimers();
    }
}

export async function adminCookie(id, username, role = 'super', permissions = null) {
    env.TOTP_ENCRYPTION_KEY ||= base64url.encode(crypto.getRandomValues(new Uint8Array(32)));
    const password = crypto.randomUUID();
    await env.DB.prepare(
        'INSERT INTO admins (id, username, password_hash, role, permissions) VALUES (?, ?, ?, ?, ?)'
    ).bind(id, username, await passwordHash(password), role, permissions && JSON.stringify(permissions)).run();
    const first = await post('verify', { username, password });
    expect(first.headers.has('Set-Cookie')).toBe(false);
    const { next, ticket } = await first.json();
    expect(next).toBe('enroll');
    const { secret, setupId } = await (await post('auth/totp/setup', { ticket })).json();
    const code = new TOTP({ secret: Secret.fromBase32(secret), digits: 6, period: 30 }).generate();
    const verified = await post('auth/totp/enable', { ticket, setupId, code });
    const cookie = verified.headers.get('Set-Cookie')?.split(';')[0];
    expect(cookie).toMatch(/^adminSession=.+/);
    adminSecrets.set(cookie, secret);
    return cookie;
}
