<template>
  <section class="account-form security" :class="{ 'admin-security': isAdmin }" :aria-busy="busy">
    <header v-if="isAdmin">
      <h2>登录安全</h2>
      <p v-if="security" class="auth-hint">管理员须保留至少一种验证方式。{{ security?.totpEnabled ? '敏感操作需要新的动态验证码。' : '未启用动态验证码时，敏感操作需要当前密码。' }}</p>
    </header>
    <p v-else-if="security?.mfaRequired" class="auth-hint">此账号已强制启用双重验证。请保留至少一种验证方式。</p>
    <p v-if="loading" role="status">正在加载安全设置…</p>

    <div v-else-if="setup || action === 'register'" class="auth-stack">
      <h3>{{ titles[action] }}</h3>
      <form @submit.prevent="submit">
        <label v-if="action === 'register'">
          Passkey 名称
          <input ref="nameField" v-model.trim="name" maxlength="64" autocomplete="off" required />
        </label>
        <template v-if="setup">
          <TotpSetup :setup="setup" />
          <label>
            动态验证码
            <input v-model.trim="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required />
          </label>
        </template>
        <div class="actions">
          <button class="primary" :disabled="busy">{{ busy ? '处理中…' : '确认' }}</button>
          <button type="button" :disabled="busy" @click="cancel">取消</button>
        </div>
      </form>
    </div>

    <div v-else-if="issued" class="auth-stack">
      <h3>{{ issued.codes ? '请保存恢复码' : '请保存歌曲导入令牌' }}</h3>
      <p class="auth-hint">{{ issued.codes
        ? '每个恢复码只能搭配密码使用一次。请离线保存，关闭后无法再次查看。'
        : '请在运行导入任务的设备上配置令牌。关闭后无法再次查看。' }}</p>
      <pre tabindex="0">{{ issued.codes ? issued.codes.join('\n') : issued.token }}</pre>
      <div class="actions">
        <button type="button" class="primary" @click="finishIssue">已保存</button>
        <button type="button" @click="copyIssued">{{ copied ? '已复制' : '复制' }}</button>
      </div>
    </div>

    <div v-else-if="security" class="security-list">
      <div class="security-row">
        <div>
          <h3>Passkey</h3>
          <p class="auth-hint">使用指纹、面容或设备 PIN 登录。</p>
        </div>
        <button type="button" @click="begin('register')">添加</button>
      </div>
      <div v-for="key in security.passkeys" :key="key.id" class="security-row device">
        <div>
          <strong>{{ key.name }}</strong>
          <p class="auth-hint">
            添加于 {{ date(key.created_at) }}
            <template v-if="key.last_used_at"> · 上次使用 {{ date(key.last_used_at) }}</template>
          </p>
        </div>
        <button type="button" :disabled="lastMethod" @click="begin('remove', key)">移除</button>
      </div>
      <div class="security-row">
        <div>
          <h3>动态验证码 <span v-if="security.totpEnabled" class="enabled">已启用</span></h3>
          <p class="auth-hint">{{ security.mfaRequired ? '使用密码和验证器提供的 6 位动态码登录。'
            : '启用后可用用户名和动态码登录。使用密码登录时也需要动态码或其他验证方式。' }}</p>
        </div>
        <button v-if="!security.totpEnabled" type="button" @click="begin('totp')">启用</button>
        <button v-else type="button" :disabled="lastMethod" @click="begin('disable')">停用</button>
      </div>
      <div v-if="security.hasGpg" class="security-row">
        <div>
          <h3>GPG 主密钥 <span class="enabled">已绑定</span></h3>
          <p class="auth-hint">可在密码验证后签名登录。公钥在「身份服务」中管理。</p>
        </div>
      </div>
      <div v-if="isAdmin || security.totpEnabled" class="security-row">
        <div>
          <h3>一次性恢复码</h3>
          <p class="auth-hint">{{ security.recoveryCount ? `剩余 ${security.recoveryCount} 个。` : '设备丢失时，可与密码一起登录。' }}</p>
        </div>
        <button type="button" @click="begin('codes')">{{ security.recoveryCount ? '重新生成' : '生成' }}</button>
      </div>
      <div v-if="security.songImport" class="security-row import-row">
        <div>
          <h3>歌曲导入令牌</h3>
          <p class="auth-hint">可查询、新增歌曲并更新快照，不能删除或更改审核状态。修改密码或验证方式后需重新签发。</p>
          <p v-if="security.songImport.expiresAt" class="auth-hint">有效至 {{ date(security.songImport.expiresAt) }}</p>
        </div>
        <div class="actions">
          <button type="button" @click="begin('issue')">{{ security.songImport.expiresAt ? '重新签发' : '签发' }}</button>
          <button v-if="security.songImport.expiresAt" type="button" @click="begin('revoke')">撤销</button>
        </div>
      </div>
    </div>
    <button v-else type="button" @click="load">重试</button>
    <p v-if="message" class="success" role="status">{{ message }}</p>
    <p v-if="error" class="auth-error" role="alert">{{ error }}</p>
    <div class="auth-progress" aria-hidden="true" />
  </section>
</template>

<script setup>
import { computed, nextTick, onMounted, ref } from 'vue';
import { accountRequest, authMessage, createPasskey } from './accountAuth.js';
import TotpSetup from './TotpSetup.vue';

const props = defineProps({ role: { type: String, required: true } });
const emit = defineEmits(['expired']);
const isAdmin = computed(() => props.role === 'admin');
const security = ref(null);
const loading = ref(true);
const busy = ref(false);
const error = ref('');
const message = ref('');
const action = ref('');
const nameField = ref(null);
const code = ref('');
const name = ref('');
const selected = ref(null);
const setup = ref(null);
const issued = ref(null);
const copied = ref(false);
const titles = {
  totp: '启用动态验证码', disable: '停用动态验证码', register: '添加 Passkey',
  remove: '移除 Passkey', codes: '生成恢复码', issue: '签发歌曲导入令牌', revoke: '撤销歌曲导入令牌',
};
const lastMethod = computed(() => security.value?.mfaRequired &&
  Number(security.value.totpEnabled) + Number(security.value.hasGpg) + security.value.passkeys.length <= 1);

function date(value) {
  return new Date(value * 1000).toLocaleDateString();
}

function request(path, body) {
  if (body === undefined || path === 'totp/enable' || path === 'passkey/register') {
    return accountRequest(props.role, path, body, true);
  }
  const labels = {
    disable: isAdmin.value ? '停用后无法再用动态验证码登录。' : '停用后无法再用动态验证码登录，旧恢复码也将失效。',
    codes: '生成后，所有旧恢复码都将失效。',
    issue: '令牌有效期为 90 天。签发后，原令牌将失效。',
    revoke: '所有使用此令牌的导入任务都将停止。',
  };
  return accountRequest(props.role, path, body, true, {
    action: selected.value ? `移除 Passkey「${selected.value.name}」` : titles[action.value],
    detail: labels[action.value],
  });
}

async function load() {
  loading.value = true;
  error.value = '';
  try {
    security.value = await request('security');
  } catch (e) {
    security.value = null;
    if (e.status === 401) emit('expired', e.code);
    error.value = authMessage(e);
  } finally {
    loading.value = false;
  }
}

function cancel() {
  action.value = '';
  code.value = '';
  setup.value = null;
  selected.value = null;
  error.value = '';
}

async function begin(kind, key = null) {
  if (busy.value) return;
  cancel();
  message.value = '';
  action.value = kind;
  selected.value = key;
  name.value = 'Passkey';
  if (kind !== 'register') return submit();
  await nextTick();
  nameField.value?.focus();
}

async function copyIssued() {
  try {
    await navigator.clipboard.writeText(issued.value.codes?.join('\n') ?? issued.value.token);
    copied.value = true;
  } catch {
    error.value = '无法访问剪贴板，请手动选择并复制。';
  }
}

async function finishIssue() {
  issued.value = null;
  copied.value = false;
  await load();
}

async function submit() {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    switch (action.value) {
      case 'totp':
        if (!setup.value) {
          setup.value = await request('totp/setup', {});
          return;
        }
        await request('totp/enable', { setupId: setup.value.setupId, code: code.value });
        break;
      case 'disable':
        await request('totp/disable', {});
        break;
      case 'remove':
        await request('passkey/remove', { id: selected.value.id });
        break;
      case 'register':
        await request('passkey/register', await createPasskey(props.role, {}, name.value));
        break;
      case 'codes':
        issued.value = await request('recovery/generate', {});
        break;
      case 'issue':
        issued.value = await request('import/issue', {});
        break;
      case 'revoke':
        await request('import/revoke', {});
        break;
    }
    cancel();
    if (!issued.value) {
      await load();
      if (!error.value) message.value = '安全设置已更新';
    }
  } catch (e) {
    if (e.name === 'AbortError') {
      if (action.value !== 'register') cancel();
      return;
    }
    if (e.code === 'session_expired' || e.code === 'mfa_required') emit('expired', e.code);
    error.value = authMessage(e);
  } finally {
    busy.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.admin-security {
  width: min(100%, 760px);
  padding: clamp(16px, 3vw, 28px);
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--paper-raised);
}
header h2 { font: 500 1.25rem/1.4 var(--font-display); margin: 0 0 6px; }
h3, strong { margin: 0; font-size: .98rem; font-weight: 600; overflow-wrap: anywhere; }
.auth-hint { margin: 5px 0 0; }
.security-list { min-width: 0; }
.security-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  min-width: 0;
  padding: 20px 0;
  border-top: 1px solid var(--line);
}
.security-row > div { min-width: 0; }
.security-row:last-child { padding-bottom: 0; }
.device { padding: 12px 0 12px 14px; border-top: none; border-left: 2px solid var(--line-strong); margin: 0 0 16px; }
.device strong { font-size: .91rem; color: var(--ink-soft); }
.security-row button { flex-shrink: 0; min-height: 38px; padding: 7px 14px; font-size: .86rem; }
.enabled { margin-left: 5px; font-size: .78rem; color: var(--cobalt); font-weight: 400; }
.actions { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.import-row .actions { flex-shrink: 0; }
.success { color: var(--cobalt); font-size: .9rem; }
.auth-stack { width: min(100%, 420px); }
pre {
  padding: 14px;
  background: var(--field-bg);
  border: 1px solid var(--line);
  border-radius: 5px;
  color: var(--ink);
  font-size: .87rem;
  line-height: 1.9;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  user-select: all;
}
@media (max-width: 540px) {
  .security-row { gap: 12px; }
  .import-row { align-items: flex-start; flex-direction: column; }
  .security-row button { min-height: 42px; }
}
</style>
