import { API_BASE } from '../shared/api.js';

export async function idpRequest(path, { method = 'GET', json } = {}) {
  const headers = {};
  if (json !== undefined) headers['Content-Type'] = 'application/json';

  let response;
  try {
    response = await fetch(`${API_BASE}/idp-admin${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
      body: json === undefined ? undefined : JSON.stringify(json),
    });
  } catch {
    throw new Error('无法连接服务器，请检查网络后重试');
  }

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    const error = new Error(data?.error || `请求失败（HTTP ${response.status}）`);
    error.status = response.status;
    throw error;
  }
  return data;
}
