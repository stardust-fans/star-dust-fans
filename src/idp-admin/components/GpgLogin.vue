<template>
  <section class="idp-login">
    <div class="idp-login-card gpg-login-card">
      <span class="idp-kicker">IDENTITY PROVIDER</span>
      <h1>IdP 管理面板</h1>
      <p class="idp-leadin">
        优先使用已绑定 GPG 公钥的站点管理员账号和主密钥签名登录；站点管理员密码可在主密钥签名不可用时作为备用方式。
      </p>

      <div class="idp-login-methods" role="tablist" aria-label="登录方式">
        <button
          class="idp-login-method"
          :class="{ active: mode === 'pki' }"
          type="button"
          role="tab"
          :aria-selected="mode === 'pki'"
          :disabled="challengeBusy || verifyBusy || passwordBusy"
          @click="switchMode('pki')"
        >
          GPG 主密钥
        </button>
        <button
          class="idp-login-method"
          :class="{ active: mode === 'password' }"
          type="button"
          role="tab"
          :aria-selected="mode === 'password'"
          :disabled="challengeBusy || verifyBusy || passwordBusy"
          @click="switchMode('password')"
        >
          站点管理员密码
        </button>
      </div>

      <p v-if="error" class="idp-form-error" role="alert">{{ error }}</p>

      <template v-if="mode === 'pki'">
        <template v-if="!challenge">
          <form class="idp-login-form" @submit.prevent="getChallenge">
            <label class="idp-field">
              <span>管理员用户名</span>
              <input
                v-model.trim="username"
                type="text"
                maxlength="50"
                autocomplete="username"
                spellcheck="false"
                placeholder="填写站点管理员用户名"
                :disabled="challengeBusy"
              />
            </label>
            <button class="idp-btn primary wide" type="submit" :disabled="challengeBusy">
              <i v-if="challengeBusy" class="fas fa-circle-notch fa-spin"></i>
              {{ challengeBusy ? '生成挑战中…' : '获取签名挑战' }}
            </button>
          </form>

          <p class="idp-small-note">
            只有绑定了 GPG 公钥的站点管理员可以登录。登录只接受主密钥签名，不接受子密钥签名；首次绑定由已登录管理员在面板的「管理员」页完成。
          </p>
          <a class="idp-login-back" href="/">← 返回星尘粉丝站</a>
        </template>

        <template v-else>
          <p class="idp-login-identity">
            管理员：<strong>{{ challengeUsername }}</strong>
            <span>本次挑战有效至 {{ challengeExpiresLabel }}</span>
          </p>
          <p class="idp-login-identity">
            主密钥 ID：<code>{{ challenge.primary_key_id }}</code>
          </p>

          <div class="idp-gpg-step">
            <span class="idp-kicker">STEP 1 · 主密钥签名</span>
            <pre class="idp-challenge-box" aria-label="待签名的登录挑战">{{ challenge.challenge_text }}</pre>
            <div class="idp-challenge-actions">
              <button class="idp-btn small ghost" type="button" @click="copyChallenge">
                <i class="fas fa-copy"></i>
                {{ copyLabel }}
              </button>
              <button class="idp-btn small ghost" type="button" :disabled="challengeBusy" @click="getChallenge">
                <i class="fas" :class="challengeBusy ? 'fa-circle-notch fa-spin' : 'fa-rotate'"></i>
                重新生成挑战
              </button>
            </div>
            <div class="idp-gpg-instructions">
              <p>把上面的挑战文本保存为 <code>challenge.txt</code>（结尾可以带换行），然后运行：</p>
              <code>gpg --local-user "{{ challenge.primary_key_id }}!" --clearsign challenge.txt</code>
              <p>打开生成的 <code>challenge.txt.asc</code>，把全文粘贴到下面。必须使用主密钥签名，不能使用子密钥。</p>
            </div>
          </div>

          <form class="idp-login-form" @submit.prevent="verify">
            <label class="idp-field">
              <span>GPG 签名结果（clearsign）</span>
              <textarea
                v-model="signature"
                rows="3"
                spellcheck="false"
                autocomplete="off"
                placeholder="-----BEGIN PGP SIGNED MESSAGE-----"
                :disabled="verifyBusy"
              ></textarea>
              <small>服务器会验证签名来自主密钥 {{ challenge.primary_key_id }}；子密钥签名会被拒绝。挑战 5 分钟内有效且是一次性的。</small>
            </label>
            <button class="idp-btn primary wide" type="submit" :disabled="verifyBusy || challengeBusy">
              <i v-if="verifyBusy" class="fas fa-circle-notch fa-spin"></i>
              {{ verifyBusy ? '验证中…' : '验证签名并登录' }}
            </button>
            <button class="idp-btn ghost wide" type="button" :disabled="verifyBusy" @click="resetChallenge">
              更换管理员
            </button>
          </form>
        </template>
      </template>

      <template v-else>
        <form class="idp-login-form" @submit.prevent="passwordLogin">
          <label class="idp-field">
            <span>管理员用户名</span>
            <input
              v-model.trim="username"
              type="text"
              maxlength="50"
              autocomplete="username"
              spellcheck="false"
              placeholder="填写站点管理员用户名"
              :disabled="passwordBusy"
            />
          </label>
          <label class="idp-field">
            <span>站点管理员密码</span>
            <input
              v-model="password"
              type="password"
              maxlength="512"
              autocomplete="current-password"
              placeholder="输入站点后台现有的管理员密码"
              :disabled="passwordBusy"
            />
            <small>备用登录只对已绑定 GPG 公钥的站点管理员开放。</small>
          </label>
          <button class="idp-btn primary wide" type="submit" :disabled="passwordBusy">
            <i v-if="passwordBusy" class="fas fa-circle-notch fa-spin"></i>
            {{ passwordBusy ? '登录中…' : '使用密码登录' }}
          </button>
        </form>
        <a class="idp-login-back" href="/">← 返回星尘粉丝站</a>
      </template>
    </div>
  </section>
</template>

<script setup>
import { computed, onUnmounted, ref, watch } from 'vue';
import { idpRequest } from '../api.js';

const props = defineProps({
  initialError: { type: String, default: '' },
});
const emit = defineEmits(['authenticated']);

const mode = ref('pki');
const username = ref('');
const challengeUsername = ref('');
const challenge = ref(null);
const signature = ref('');
const password = ref('');
const error = ref(props.initialError || '');
const challengeBusy = ref(false);
const verifyBusy = ref(false);
const passwordBusy = ref(false);
const copyLabel = ref('复制挑战');
let copyTimer;

const challengeExpiresLabel = computed(() => {
  if (!challenge.value?.expires_at) return '—';
  return new Date(challenge.value.expires_at * 1000).toLocaleTimeString('zh-CN', { hour12: false });
});

watch(() => props.initialError, (value) => {
  if (value) error.value = value;
});

function clearCopyTimer() {
  clearTimeout(copyTimer);
  copyTimer = null;
  copyLabel.value = '复制挑战';
}

function resetChallenge() {
  challenge.value = null;
  challengeUsername.value = '';
  signature.value = '';
  error.value = '';
  clearCopyTimer();
}

function switchMode(nextMode) {
  if (mode.value === nextMode) return;
  if (challengeBusy.value || verifyBusy.value || passwordBusy.value) return;
  mode.value = nextMode;
  resetChallenge();
  password.value = '';
}

async function copyChallenge() {
  if (!challenge.value?.challenge_text) return;
  try {
    await navigator.clipboard.writeText(challenge.value.challenge_text);
    copyLabel.value = '已复制';
    clearTimeout(copyTimer);
    copyTimer = setTimeout(clearCopyTimer, 2000);
  } catch {
    error.value = '复制失败，请手动选中挑战文本复制';
  }
}

async function getChallenge() {
  if (challengeBusy.value) return;
  const target = username.value.trim();
  if (!target) {
    error.value = '请输入站点管理员用户名';
    return;
  }
  challengeBusy.value = true;
  error.value = '';
  signature.value = '';
  clearCopyTimer();
  try {
    const data = await idpRequest('/auth/challenge', {
      method: 'POST',
      json: { username: target },
    });
    challenge.value = data;
    challengeUsername.value = target;
  } catch (requestError) {
    error.value = requestError.message || '获取签名挑战失败';
  } finally {
    challengeBusy.value = false;
  }
}

async function verify() {
  if (verifyBusy.value) return;
  if (!challenge.value?.challenge_id) {
    error.value = '请先获取签名挑战';
    return;
  }
  if (!signature.value.trim()) {
    error.value = '请粘贴 gpg --clearsign 生成的完整签名块';
    return;
  }
  verifyBusy.value = true;
  error.value = '';
  try {
    const data = await idpRequest('/auth/verify', {
      method: 'POST',
      json: {
        challenge_id: challenge.value.challenge_id,
        signature: signature.value,
      },
    });
    emit('authenticated', data.admin);
  } catch (requestError) {
    error.value = requestError.message || '签名验证失败';
  } finally {
    verifyBusy.value = false;
  }
}

async function passwordLogin() {
  if (passwordBusy.value) return;
  const target = username.value.trim();
  if (!target) {
    error.value = '请输入站点管理员用户名';
    return;
  }
  if (!password.value) {
    error.value = '请输入站点管理员密码';
    return;
  }
  passwordBusy.value = true;
  error.value = '';
  try {
    const data = await idpRequest('/auth/password', {
      method: 'POST',
      json: {
        username: target,
        password: password.value,
      },
    });
    emit('authenticated', data.admin);
  } catch (requestError) {
    error.value = requestError.message || '密码登录失败';
  } finally {
    passwordBusy.value = false;
  }
}

onUnmounted(clearCopyTimer);
</script>
