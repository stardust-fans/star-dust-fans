<template>
  <div class="account-form sign-in" :aria-busy="busy">
    <div v-if="challengeRequired" class="login-challenge">
      <p class="auth-hint">连续登录失败，请在本次登录前完成人机验证。</p>
      <TurnstileWidget :key="challengeKey" v-model="challengeToken" :action="role === 'admin' ? 'admin_login' : 'login'" />
    </div>
    <template v-if="pendingPasskey">
      <button type="button" class="primary" :disabled="submitDisabled" @click="passkey">继续使用 Passkey 登录</button>
      <button type="button" class="link" :disabled="busy" @click="reset">返回登录</button>
    </template>
    <template v-else-if="!stage">
      <button type="button" class="passkey" :disabled="submitDisabled" @click="passkey">
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="8" cy="7" r="3.5" />
          <path d="M2 20v-1a6 6 0 0 1 10.3-4.2M18 13v8m0-3h2m-2-3h2" />
          <circle cx="18" cy="10" r="3" />
        </svg>
        使用 Passkey 登录
      </button>
      <div class="divider">或</div>
      <form @submit.prevent="submitCredentials">
        <label>
          {{ role === 'admin' ? '用户名' : '用户名或注册邮箱' }}
          <input v-model.trim="username" name="username" maxlength="254" autocomplete="username"
            autocapitalize="none" :spellcheck="false" :disabled="busy" required />
        </label>
        <div class="auth-field">
          <div class="field-heading">
            <label :for="directCode ? 'direct-code' : 'password'">{{ directCode ? '动态验证码' : '密码' }}</label>
            <button v-if="role === 'user'" type="button" class="link" :disabled="busy" @click="switchMode">
              {{ directCode ? '使用密码登录' : '使用动态验证码登录' }}
            </button>
          </div>
          <input v-if="directCode" id="direct-code" v-model.trim="code" name="code" inputmode="numeric"
            autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" :disabled="busy" required />
          <input v-else id="password" v-model="password" name="password" type="password" maxlength="1024"
            autocomplete="current-password" :disabled="busy" required />
        </div>
        <button class="primary" :disabled="submitDisabled">登录</button>
      </form>
    </template>

    <template v-else>
      <div class="stage-heading" aria-live="polite">
        <h2>{{ enrolling ? '启用双重验证' : '验证身份' }}</h2>
        <p class="auth-hint">
          {{ username }} · {{ stepHint }}
        </p>
      </div>
      <div v-if="!mode" class="auth-stack">
        <button v-if="methods.includes('passkey')" type="button" class="primary" :disabled="submitDisabled" @click="passkey">
          {{ enrolling ? '绑定 Passkey' : '使用 Passkey' }}
        </button>
        <button v-if="methods.includes('totp')" type="button" :disabled="busy" @click="selectTotp">
          {{ enrolling ? '绑定动态验证码' : '使用动态验证码' }}
        </button>
        <button v-if="methods.includes('gpg')" type="button" :disabled="busy" @click="startGpg">使用 GPG</button>
        <button v-if="methods.includes('recovery')" type="button" class="link" :disabled="busy" @click="mode = 'recovery'">
          使用恢复码
        </button>
      </div>
      <form v-else-if="mode === 'password'" @submit.prevent="submitPassword">
        <label>
          当前密码
          <input v-model="password" type="password" maxlength="1024" autocomplete="current-password" :disabled="busy" required />
        </label>
        <button class="primary" :disabled="submitDisabled">验证密码</button>
      </form>
      <form v-else-if="mode === 'recovery'" @submit.prevent="submitRecovery">
        <label>
          一次性恢复码
          <input v-model.trim="code" autocomplete="off" autocapitalize="none" :spellcheck="false"
            maxlength="24" minlength="24" :disabled="busy" required />
        </label>
        <button class="primary" :disabled="submitDisabled">使用恢复码登录</button>
      </form>
      <form v-else-if="mode === 'totp'" @submit.prevent="submitTotp">
        <TotpSetup v-if="setup" :setup="setup" />
        <label>
          动态验证码
          <input ref="otpField" v-model.trim="code" name="code" inputmode="numeric" pattern="[0-9]{6}"
            autocomplete="one-time-code" maxlength="6" :disabled="busy" required />
        </label>
        <button class="primary" :disabled="submitDisabled">验证</button>
      </form>
      <form v-else-if="mode === 'gpg'" @submit.prevent="submitGpg">
        <p class="auth-hint">在本机用 GPG 主密钥签名，将下方命令的完整输出粘贴到签名框。</p>
        <pre tabindex="0"><code>{{ gpgCommand }}</code></pre>
        <label>
          签名
          <textarea v-model="signature" rows="5" autocomplete="off" :spellcheck="false" :disabled="busy" required />
        </label>
        <button class="primary" :disabled="submitDisabled">验证签名</button>
      </form>
      <div class="stage-actions">
        <button type="button" class="link" :disabled="busy" @click="reset">返回登录</button>
        <button v-if="mode && methods.length > 1" type="button" class="link" :disabled="busy" @click="clearStep">
          换一种方式
        </button>
      </div>
    </template>
    <p v-if="error" class="auth-error" role="alert">{{ error }}</p>
    <div class="auth-progress" aria-hidden="true" />
  </div>
</template>

<script setup>
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import { accountRequest, authenticatePasskey, authMessage, createPasskey } from './accountAuth.js';
import { useLogin } from '../public/composables/useLogin.js';
import TotpSetup from './TotpSetup.vue';
import TurnstileWidget from './TurnstileWidget.vue';

const props = defineProps({ role: { type: String, required: true } });
const emit = defineEmits(['authenticated']);
const { login } = useLogin();
const username = ref('');
const password = ref('');
const code = ref('');
const directCode = ref(false);
const busy = ref(false);
const error = ref('');
const challengeRequired = ref(false);
const challengeToken = ref('');
const challengeKey = ref(0);
const submitDisabled = computed(() => busy.value || (challengeRequired.value && !challengeToken.value));
const stage = ref('');
const methods = ref([]);
const ticket = ref();
const mode = ref('');
const setup = ref(null);
const otpField = ref(null);
const signature = ref('');
const challenge = ref(null);
const pendingPasskey = shallowRef(null);
const enrolling = computed(() => stage.value === 'enroll');
const stepHint = computed(() => {
  if (stage.value === 'password') return '动态验证码已通过，请输入当前密码继续登录。';
  if (!enrolling.value) return '请完成验证以继续登录。';
  return props.role === 'admin' ? '管理员首次登录需要绑定一种验证方式。' : '此账号需要双重验证，请先绑定一种验证方式。';
});
const gpgCommand = computed(() => {
  const { challenge_text, primary_key_id } = challenge.value;
  return `printf '%s' '${challenge_text}' | gpg --local-user '${primary_key_id}!' --clearsign`;
});

watch(username, () => {
  challengeRequired.value = false;
  challengeToken.value = '';
  error.value = '';
});

async function run(action, submit = true) {
  if (busy.value || (submit && submitDisabled.value)) return;
  busy.value = true;
  error.value = '';
  try {
    await action(challengeToken.value ? { 'cf-turnstile-response': challengeToken.value } : {});
  } catch (e) {
    if (e.code === 'challenge_required') challengeRequired.value = true;
    error.value = authMessage(e);
  } finally {
    if (submit && challengeToken.value) {
      challengeToken.value = '';
      challengeKey.value++;
    }
    busy.value = false;
    if (mode.value === 'totp' && !setup.value) {
      await nextTick();
      otpField.value?.select();
    }
  }
}

function clearStep() {
  mode.value = '';
  code.value = '';
  setup.value = null;
  challenge.value = null;
  signature.value = '';
  error.value = '';
}

function reset() {
  clearStep();
  pendingPasskey.value = null;
  stage.value = '';
  ticket.value = undefined;
  methods.value = [];
  password.value = '';
}

function switchMode() {
  reset();
  directCode.value = !directCode.value;
}

function finish(data) {
  challengeRequired.value = false;
  if (data.success && (props.role === 'admin' ? data.admin : data.token)) {
    reset();
    emit('authenticated', data);
    return;
  }
  if (!data.ticket || !['enroll', 'verify', 'password'].includes(data.next)) throw new Error('登录响应无效');
  reset();
  stage.value = data.next;
  ticket.value = data.ticket;
  methods.value = data.methods;
  if (stage.value === 'password' && props.role === 'user') mode.value = 'password';
  else if (!enrolling.value && methods.value.length === 1 && methods.value[0] === 'totp') mode.value = 'totp';
}

function submitCredentials() {
  return run(async (proof) => {
    const credentials = {
      username: username.value, ...proof,
      ...(directCode.value ? { code: code.value } : { password: password.value }),
    };
    if (props.role === 'user') return finish(await login(credentials));
    const response = await fetch('/api/admin/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(credentials),
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error || '登录失败'), { code: data.code });
    finish(data);
  });
}

function passkey() {
  return run(async (proof) => {
    const registration = enrolling.value;
    const credential = pendingPasskey.value ?? (registration
      ? await createPasskey(props.role, { ticket: ticket.value }, 'Passkey')
      : await authenticatePasskey(props.role, ticket.value));
    try {
      const path = registration ? 'passkey/register' : 'passkey/login';
      finish(await accountRequest(props.role, path, { ...proof, ...credential }));
    } catch (error) {
      // 服务器要求补充人机验证时，原挑战尚未消费。
      pendingPasskey.value = error.status === 428 ? credential : null;
      throw error;
    }
  });
}

function selectTotp() {
  return run(async () => {
    if (enrolling.value) {
      setup.value = await accountRequest(props.role, 'totp/setup', { ticket: ticket.value });
    }
    mode.value = 'totp';
  }, false);
}

function submitTotp() {
  return run(async (proof) => {
    const path = enrolling.value ? 'totp/enable' : 'totp/login';
    finish(await accountRequest(props.role, path, {
      ...proof, ticket: ticket.value, setupId: setup.value?.setupId, code: code.value,
    }));
  });
}

function submitPassword() {
  return run(async (proof) => {
    finish(await accountRequest('user', 'password/login', { ...proof, ticket: ticket.value, password: password.value }));
  });
}

function submitRecovery() {
  return run(async (proof) => {
    finish(await accountRequest(props.role, 'recovery/login', { ...proof, ticket: ticket.value, code: code.value }));
  });
}

function startGpg() {
  return run(async () => {
    challenge.value = await accountRequest(props.role, 'gpg/challenge', { ticket: ticket.value });
    mode.value = 'gpg';
  }, false);
}

function submitGpg() {
  return run(async (proof) => {
    finish(await accountRequest(props.role, 'gpg/verify', {
      ...proof, ticket: ticket.value, challenge_id: challenge.value.challenge_id, signature: signature.value,
    }));
  });
}
</script>

<style scoped>
.login-challenge { display: grid; justify-items: center; gap: 8px; }
.passkey, .divider { display: flex; align-items: center; justify-content: center; gap: 10px; }
.passkey svg { color: var(--cobalt); }
.divider { color: var(--ink-muted); font-size: .8rem; }
.divider::before, .divider::after { content: ''; flex: 1; height: 1px; background: var(--line); }
.field-heading, .stage-actions { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.field-heading { margin-bottom: 6px; }
.stage-heading h2 { margin: 0 0 6px; font-size: 1.08rem; font-weight: 600; }
pre {
  margin: 0;
  color: var(--ink);
  padding: 12px;
  background: var(--field-bg);
  border: 1px solid var(--line);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: .82rem;
  user-select: all;
}
</style>
