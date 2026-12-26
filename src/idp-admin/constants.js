export const AUTH_METHOD_OPTIONS = [
  {
    value: 'client_secret_basic',
    label: 'Client Secret Basic',
    desc: '推荐。用 HTTP Basic 在令牌端点提交客户端密钥。',
  },
  {
    value: 'client_secret_post',
    label: 'Client Secret Post',
    desc: '用表单字段提交客户端密钥。',
  },
  {
    value: 'none',
    label: '公开客户端（无密钥）',
    desc: '仅适用 PKCE 公开客户端，不生成 client_secret。',
  },
  {
    value: 'private_key_jwt',
    label: 'Private Key JWT',
    desc: '用客户端私钥签发 JWT；需要提供公钥 JWKS。',
  },
];

export const SCOPE_OPTIONS = [
  { value: 'openid', label: 'openid', desc: '基础身份标识（必须）' },
  { value: 'profile', label: 'profile', desc: '昵称、用户名等资料' },
  { value: 'email', label: 'email', desc: '邮箱地址' },
  { value: 'offline_access', label: 'offline_access', desc: '允许签发 Refresh Token' },
];

export const GRANT_TYPE_OPTIONS = [
  { value: 'authorization_code', label: '授权码', desc: '网页登录 / 授权回调' },
  { value: 'refresh_token', label: '刷新令牌', desc: '使用 Refresh Token 续期' },
  { value: 'urn:ietf:params:oauth:grant-type:device_code', label: '设备授权', desc: 'TV / 命令行设备登录' },
  { value: 'urn:openid:params:grant-type:ciba', label: 'CIBA', desc: '后台渠道认证' },
];

export function authMethodLabel(value) {
  return AUTH_METHOD_OPTIONS.find((option) => option.value === value)?.label || value || '未知方式';
}

export function grantTypeLabel(value) {
  return GRANT_TYPE_OPTIONS.find((option) => option.value === value)?.label || value;
}

export function sourceLabel(source) {
  return source === 'env' ? '环境变量' : '面板管理';
}

export function formatTimestamp(seconds) {
  if (!seconds) return '—';
  return new Date(seconds * 1000).toLocaleString('zh-CN', { hour12: false });
}

export function formatSecretExpiry(seconds) {
  if (!seconds) return '长期有效';
  return new Date(seconds * 1000).toLocaleString('zh-CN', { hour12: false });
}

export function adminRoleLabel(role) {
  return { super: '超级管理员', admin: '管理员' }[role] || role || '管理员';
}
