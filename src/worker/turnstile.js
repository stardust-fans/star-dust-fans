import { AuthError } from './authState.js';
import { signValue } from './credentials.js';

const threshold = 3;
const networkWindow = 600;
const accountWindow = 3600;

export async function verifyTurnstile(request, env, token, action) {
    if (!env.TURNSTILE_SECRET || typeof token !== 'string' || !token || token.length > 2048) return false;
    const form = new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token });
    const ip = request.headers.get('CF-Connecting-IP');
    if (ip) form.set('remoteip', ip);
    try {
        const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
            method: 'POST', body: form, signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) return false;
        const result = await response.json();
        if (result.success !== true) return false;
        const host = new URL(request.url).hostname;
        // 官方测试密钥返回 example.com，且没有 action 字段。
        if (host === 'localhost' && env.TURNSTILE_SECRET === '1x0000000000000000000000000000000AA') {
            return result.hostname === 'example.com';
        }
        return result.hostname === host && result.action === action;
    } catch {
        return false;
    }
}

function networkOf(ip) {
    if (!ip) return 'unknown';
    if (!ip.includes(':')) return ip;
    const [head, tail] = ip.toLowerCase().split('::');
    const prefix = head ? head.split(':') : [];
    const suffix = tail ? tail.split(':') : [];
    // 同一个 IPv6 /64 下的临时地址共用计数。
    const groups = [...prefix, ...Array(8 - prefix.length - suffix.length).fill('0'), ...suffix];
    return groups.slice(0, 4).map(part => part.padStart(4, '0')).join(':');
}

export async function networkKey(request, env) {
    const network = networkOf(request.headers.get('CF-Connecting-IP'));
    return signValue(env, `login-network:${network}`);
}

export async function guardLogin(state, accountId, ticket = null) {
    const { db, network, request, env, body, role } = state;
    const networkBucket = `fail:net:${network}`;
    const buckets = [networkBucket];
    if (accountId) {
        buckets.push(`fail:${role}:${accountId}`);
    } else if (typeof body.username === 'string' && body.username.trim()) {
        const key = await signValue(env, `login-name:${role}:${body.username.trim().toLowerCase()}`);
        buckets.push(`fail:name:${key}`);
    }
    const { results } = await db.prepare(`
        SELECT attempts FROM auth_rate_limits WHERE bucket IN (?, ?) AND expires_at > unixepoch()
    `).bind(networkBucket, buckets[1] ?? null).all();
    let verified = false;
    if (results.some(row => row.attempts >= threshold)) {
        // 密码步骤完成的验证只覆盖紧随其后的一次第二因素提交。
        if (ticket?.verified_network === network) {
            const consumed = await db.prepare(`
                UPDATE auth_challenges SET verified_network = NULL
                WHERE token_hash = ? AND verified_network = ? AND expires_at > unixepoch()
            `).bind(ticket.token_hash, network).run();
            verified = consumed.meta.changes === 1;
        }
        if (!verified) {
            const action = role === 'admin' ? 'admin_login' : 'login';
            verified = await verifyTurnstile(request, env, body['cf-turnstile-response'], action);
        }
        if (!verified) {
            const error = new AuthError('请先完成 Cloudflare 人机验证', 428);
            error.code = 'challenge_required';
            throw error;
        }
    }
    state.login = { buckets, verified, hasFailures: results.length > 0 };
}

export async function recordFailure(state) {
    const changes = await state.db.batch(state.login.buckets.map((key, i) => state.db.prepare(`
        INSERT INTO auth_rate_limits (bucket, attempts, expires_at) VALUES (?, 1, unixepoch() + ?)
        ON CONFLICT(bucket) DO UPDATE SET
            attempts = CASE WHEN expires_at <= unixepoch() THEN 1 ELSE attempts + 1 END,
            expires_at = excluded.expires_at
        RETURNING attempts
    `).bind(key, i === 0 ? networkWindow : accountWindow)));
    return changes.some(result => result.results[0].attempts >= threshold);
}

export async function clearFailures(state) {
    if (!state.login?.hasFailures) return;
    const [network, account] = state.login.buckets;
    await state.db.prepare('DELETE FROM auth_rate_limits WHERE bucket IN (?, ?)').bind(network, account ?? null).run();
}
