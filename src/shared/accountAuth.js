import { reauthFetch } from './reauthFetch.js';
import { browserSupportsWebAuthn, startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { useLogin } from '../public/composables/useLogin.js';
import './auth.css';

export async function accountRequest(role, path, body, authenticated = false, confirmation = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (authenticated && role === 'user') {
    const token = useLogin().getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  const response = await reauthFetch(`/api/${role}/auth/${path}`, {
    ...(authenticated ? confirmation : {}), role,
    method: body === undefined ? 'GET' : 'POST',
    headers,
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || `请求失败（HTTP ${response.status}）`);
    error.status = response.status;
    error.code = data.code;
    throw error;
  }
  if (role === 'user' && data.token && data.user) useLogin().saveSession(data);
  return data;
}

export function authMessage(error) {
  if (error.name === 'NotAllowedError' || error.name === 'AbortError') return '操作已取消或超时，请重试。';
  if (error.name === 'InvalidStateError') return '此设备已添加过该账号的 Passkey。';
  if (error.name === 'SecurityError') return '请在站点正式域名使用 Passkey。';
  if (error.name === 'TypeError') return '请求失败，请检查网络后重试。';
  return error.message || '验证失败，请重试。';
}

function requireWebAuthn() {
  if (!browserSupportsWebAuthn()) throw new Error('此浏览器或当前连接不支持 Passkey，请更换设备或验证方式。');
}

export async function createPasskey(role, authorization, name) {
  requireWebAuthn();
  const settings = !authorization.ticket;
  const { options, challengeId } = await accountRequest(role, 'passkey/register/options', authorization, settings, {
    action: `添加 Passkey「${name}」`,
  });
  const response = await startRegistration({ optionsJSON: options });
  return { name, response, challengeId, ticket: authorization.ticket };
}

export async function authenticatePasskey(role, ticket) {
  requireWebAuthn();
  const { options, challengeId } = await accountRequest(role, 'passkey/options', { ticket });
  const response = await startAuthentication({ optionsJSON: options });
  return { ticket, response, challengeId };
}
