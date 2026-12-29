import {
    AuthError, authJson, cleanExpired, clearLimit, consumeChallenge, digest, endAdminSession,
    limit, loadChallenge, readAdminSession, sameOrigin, saveChallenge, startAdminSession,
} from './authState.js';
import {
    beginTotp, enableTotp, listPasskeys, passkeyOptions, registerPasskey, verifyPasskey, verifyTotp,
} from './authFactors.js';
import { DUMMY_PASSWORD_HASH, getAuthenticatedUser, maxPasswordLength, userSession, userToken, verifyPassword } from './credentials.js';
import { clearFailures, guardLogin, networkKey, recordFailure } from './turnstile.js';
import { generateCodes, verifyRecoveryCode } from './recovery.js';
import { importStatus, manageImportToken } from './songImport.js';
import { createGpgChallenge, IdpAdminError, verifyGpgChallenge } from './idpAdmin.js';

async function accountBy(state, { id, username }, withPassword = false) {
    const { db, table, owner, role } = state;
    const admin = role === 'admin';
    const filter = id !== undefined ? 'a.id = ?' : admin
        ? 'a.username = ?' : `a.id IN (
            SELECT id FROM users WHERE username = ? COLLATE NOCASE
            UNION SELECT id FROM users WHERE email = ? COLLATE NOCASE
        )`;
    const args = id !== undefined ? [id] : admin ? [username] : [username, username];
    const fields = admin ? 'a.role, a.permissions, length(a.gpg_public_key) > 0 AS has_gpg'
        : 'COALESCE(a.display_name, a.username) AS display_name, 0 AS has_gpg';
    const active = admin ? '' : `AND a.deleted_at IS NULL AND NOT EXISTS (
        SELECT 1 FROM scim_user_state WHERE user_id = a.id AND active = 0
    )`;
    const result = await db.prepare(`
        SELECT a.id, a.username, a.auth_version, ${fields}, ${withPassword ? 'a.password_hash,' : ''}
            EXISTS (SELECT 1 FROM auth_totp WHERE ${owner} = a.id) AS has_totp,
            (SELECT count(*) FROM auth_recovery_codes WHERE ${owner} = a.id) AS recovery_count,
            (SELECT count(*) FROM auth_passkeys WHERE ${owner} = a.id) AS passkey_count
        FROM ${table} a WHERE ${filter} ${active} LIMIT 2
    `).bind(...args).all();
    return result.results.length === 1 ? result.results[0] : null;
}

function methodsFor(account) {
    const methods = [];
    if (account.passkey_count) methods.push('passkey');
    if (account.has_totp) methods.push('totp');
    if (account.has_gpg) methods.push('gpg');
    return methods;
}

async function passwordCheck(state, account) {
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

async function completeLogin(state, account, method, grant = null) {
    if (grant?.ticket) await consumeChallenge(state.db, grant.ticket);
    const response = state.role === 'user'
        ? authJson(await userSession(state.env, account, method))
        : await startAdminSession(state, account, method);
    await clearFailures(state);
    if (state.role === 'admin') state.audit('login_success', account, { method });
    return response;
}

async function startLogin(state) {
    const { body, role } = state;
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    if (!username || username.length > 254) throw new AuthError('请输入有效用户名');
    const byCode = role === 'user' && body.code !== undefined;
    const account = await accountBy(state, { username }, !byCode);
    await guardLogin(state, account?.id);
    if (byCode) {
        if (!account?.has_totp) throw new AuthError('账号或动态验证码错误', 401);
        await verifyTotp(state, account);
        return completeLogin(state, account, 'totp');
    }
    await passwordCheck(state, account);
    if (role === 'user' && !account.has_totp) return completeLogin(state, account, 'password');
    const methods = methodsFor(account);
    const next = methods.length ? 'verify' : 'enroll';
    if (methods.length && account.recovery_count) methods.push('recovery');
    const ticket = await saveChallenge(state, next, account);
    return authJson({ next, methods: next === 'enroll' ? ['passkey', 'totp'] : methods, ticket });
}

async function ticketGrant(state, purpose) {
    const ticket = await loadChallenge(state, state.body.ticket, purpose);
    const account = await accountBy(state, { id: ticket.account_id });
    if (!account || account.auth_version !== ticket.auth_version ||
        (purpose === 'enroll' && (state.role !== 'admin' || methodsFor(account).length))) {
        throw new AuthError('验证状态已变更，请重新登录', 401);
    }
    return { account, ticket, parent: ticket.token_hash };
}

function sessionExpired() {
    const error = new AuthError('会话已过期，请重新登录', 401);
    error.code = 'session_expired';
    return error;
}

async function sessionGrant(state, recheck = false) {
    const { role, request, env } = state;
    const session = role === 'admin' ? await readAdminSession(request, env) : await getAuthenticatedUser(request, env);
    if (!session) throw sessionExpired();
    const account = await accountBy(state, { id: session.sub }, recheck);
    if (!account || account.auth_version !== session.auth_version) throw sessionExpired();
    if (recheck) await passwordCheck(state, account);
    return { account, parent: session.sessionHash || await digest(userToken(request)), method: session.method };
}

async function security(state) {
    const { account } = await sessionGrant(state);
    return authJson({
        totpEnabled: Boolean(account.has_totp), hasGpg: Boolean(account.has_gpg),
        passkeys: await listPasskeys(state, account),
        recoveryCount: account.recovery_count,
        songImport: state.role === 'admin' ? await importStatus(state.db, account) : null,
    });
}

async function loginStep(state, action) {
    const { body, db, env, role } = state;
    if (action === 'passkey/options' || action === 'passkey/login') {
        const grant = body.ticket === undefined ? null : await ticketGrant(state, 'verify');
        if (action === 'passkey/options') return authJson(await passkeyOptions(state, grant, false));
        const key = await verifyPasskey(state, grant);
        const account = grant?.account || await accountBy(state, { id: key.account_id });
        if (!account?.passkey_count || key.auth_version !== account.auth_version) {
            throw new AuthError('此 Passkey 不可用', 401);
        }
        return completeLogin(state, account, 'passkey', grant);
    }
    const grant = await ticketGrant(state, 'verify');
    const { account, ticket } = grant;
    if (action !== 'gpg/challenge') await guardLogin(state, account.id, ticket);
    if (action === 'totp/login') {
        await verifyTotp(state, account);
        return completeLogin(state, account, 'totp', grant);
    }
    if (action === 'recovery/login') {
        await verifyRecoveryCode(state, account);
        return completeLogin(state, account, 'recovery', grant);
    }
    if (role !== 'admin' || !account.has_gpg) throw new AuthError('此账号未启用 GPG', 403);
    if (action === 'gpg/challenge') {
        const challenge = await createGpgChallenge(env, account.id);
        await db.prepare('UPDATE auth_challenges SET payload = ? WHERE token_hash = ?')
            .bind(challenge.challenge_id, ticket.token_hash).run();
        return authJson(challenge);
    }
    if (!ticket.payload || ticket.payload !== body.challenge_id) throw new AuthError('签名挑战不匹配');
    await verifyGpgChallenge(env, account.id, body.challenge_id, body.signature);
    return completeLogin(state, account, 'gpg', grant);
}

async function removal(state, account, action) {
    const { db, owner, table, role, body } = state;
    const count = account.passkey_count + account.has_totp + Number(account.has_gpg);
    if (role === 'admin' && count <= 1) throw new AuthError('管理员须保留至少一种验证方式', 409);
    const versionCheck = `EXISTS (SELECT 1 FROM ${table} WHERE id = ? AND auth_version = ?)`;
    if (action === 'totp/disable') {
        if (!account.has_totp) throw new AuthError('动态验证码尚未启用', 409);
        return db.prepare(`DELETE FROM auth_totp WHERE ${owner} = ? AND ${versionCheck}`)
            .bind(account.id, account.id, account.auth_version);
    }
    if (typeof body.id !== 'string' || !body.id || body.id.length > 2048) throw new AuthError('Passkey 无效');
    const found = await db.prepare(`SELECT 1 FROM auth_passkeys WHERE credential_id = ? AND ${owner} = ?`)
        .bind(body.id, account.id).first();
    if (!found) throw new AuthError('未找到 Passkey', 404);
    return db.prepare(`DELETE FROM auth_passkeys WHERE credential_id = ? AND ${owner} = ? AND ${versionCheck}`)
        .bind(body.id, account.id, account.id, account.auth_version);
}

async function changeFactor(state, action) {
    const { db, role, table, body } = state;
    const remove = action === 'totp/disable' || action === 'passkey/remove';
    const options = action === 'totp/setup' || action === 'passkey/register/options';
    const grant = !remove && body.ticket !== undefined
        ? await ticketGrant(state, 'enroll') : await sessionGrant(state, options || remove);
    const { account, ticket } = grant;
    if (action === 'totp/setup') return authJson(await beginTotp(state, grant));
    if (action === 'passkey/register/options') return authJson(await passkeyOptions(state, grant, true));

    if (ticket) await guardLogin(state, account.id, ticket);
    const mutation = remove ? await removal(state, account, action)
        : action === 'totp/enable' ? await enableTotp(state, grant) : await registerPasskey(state, grant);
    if (ticket) await consumeChallenge(db, ticket);
    // 版本条件使并发绑定、撤销和密码重置只能提交同一版本的一次变更。
    const statements = [mutation];
    if (role === 'user' && action === 'totp/disable') {
        statements.push(db.prepare(`DELETE FROM auth_recovery_codes WHERE user_id = ?
            AND EXISTS (SELECT 1 FROM users WHERE id = ? AND auth_version = ?)`)
            .bind(account.id, account.id, account.auth_version));
    }
    statements.push(db.prepare(`UPDATE ${table} SET auth_version = auth_version + 1 WHERE id = ? AND auth_version = ?`)
        .bind(account.id, account.auth_version));
    const results = await db.batch(statements);
    const changed = results[0];
    const updated = results.at(-1);
    if (!changed.meta.changes || !updated.meta.changes) throw new AuthError('验证方式已变更，请重新登录', 409);
    account.auth_version++;
    if (role === 'user') return authJson(await userSession(state.env, account, grant.method));
    state.audit('update', account, { action });
    if (ticket) return completeLogin(state, account, action === 'totp/enable' ? 'totp' : 'passkey');
    return startAdminSession(state, account, grant.method);
}

const loginActions = new Set(['passkey/options', 'passkey/login', 'totp/login', 'recovery/login', 'gpg/challenge', 'gpg/verify']);
const factorActions = new Set(['totp/setup', 'totp/enable', 'totp/disable', 'passkey/register/options', 'passkey/register', 'passkey/remove']);

export async function handleAuthentication(request, env, ctx, logAuditEvent) {
    const url = new URL(request.url);
    const initial = url.pathname === '/api/login' || url.pathname === '/api/admin/verify';
    const route = url.pathname.match(/^\/api\/(user|admin)\/auth\/(.+)$/);
    if (!initial && !route) return null;
    const role = initial ? (url.pathname === '/api/login' ? 'user' : 'admin') : route[1];
    const action = route?.[2];
    if (!sameOrigin(request)) return authJson({ error: '请求来源无效' }, 403);
    const state = {
        db: env.DB, role, url, request, env,
        table: role === 'admin' ? 'admins' : 'users',
        owner: role === 'admin' ? 'admin_id' : 'user_id',
        audit(eventType, account, summary) {
            ctx.waitUntil(logAuditEvent(env, {
                eventType, actorAdminId: account?.id, actorUsername: account?.username,
                targetTable: 'admins', targetId: account?.id, summary, request,
            }));
        },
    };
    try {
        if (request.method === 'GET' && action === 'security') return await security(state);
        if (request.method !== 'POST') throw new AuthError('不支持的请求方法', 405);
        if (role === 'admin' && action === 'logout') return await endAdminSession(state);
        const importAction = role === 'admin' && (action === 'import/issue' || action === 'import/revoke');
        if (!initial && !importAction && action !== 'recovery/generate' && !loginActions.has(action) && !factorActions.has(action)) {
            throw new AuthError('接口不存在', 404);
        }
        if (Number(request.headers.get('Content-Length')) > 65536) throw new AuthError('请求过大', 413);
        const body = await request.json().catch(() => null);
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AuthError('请求内容无效');
        state.body = body;
        cleanExpired(state.db, ctx);
        state.network = await networkKey(request, env);
        if (request.headers.has('CF-Connecting-IP')) await limit(state.db, `ip:${state.network}`, 60, 60);
        if (initial) return await startLogin(state);
        if (action === 'recovery/generate') {
            const { account } = await sessionGrant(state, true);
            return await generateCodes(state, account);
        }
        if (importAction) {
            const { account } = await sessionGrant(state, true);
            return await manageImportToken(state, account, action === 'import/issue');
        }
        if (loginActions.has(action)) return await loginStep(state, action);
        return await changeFactor(state, action);
    } catch (error) {
        if (error instanceof AuthError || error instanceof IdpAdminError) {
            if (state.login && (error.status === 401 || (action === 'gpg/verify' && error instanceof IdpAdminError && error.status === 400))) {
                if (await recordFailure(state)) error.code = 'challenge_required';
            }
            if (role === 'admin' && error.status === 401 && state.login) {
                const username = typeof state.body?.username === 'string' ? state.body.username.slice(0, 50) : null;
                state.audit('login_failure', { username }, { action: action || 'password' });
            }
            return authJson({ error: error.message, code: error.code }, error.status);
        }
        console.error('账号验证服务异常', error.name);
        return authJson({ error: '账号验证服务异常，请稍后重试' }, 500);
    }
}
