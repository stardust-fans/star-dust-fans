<template>
  <section class="idp-login">
    <div class="idp-login-card gpg-login-card">
      <span class="idp-kicker">IDENTITY PROVIDER</span>
      <h1>IdP 管理面板</h1>
      <p class="idp-leadin">
        使用已绑定 GPG 公钥的站点管理员账号登录。解密在本地完成，私钥不会发送到服务器。
      </p>

      <p v-if="error" class="idp-form-error" role="alert">{{ error }}</p>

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
            {{ challengeBusy ? '生成密文中…' : '获取加密挑战' }}
          </button>
        </form>

        <p class="idp-small-note">
          只有绑定了 GPG 公钥的站点管理员可以登录。首次绑定由已登录管理员在面板的「管理员」页完成。
        </p>
        <a class="idp-login-back" href="/">← 返回星尘粉丝站</a>
      </template>

      <template v-else>
        <p class="idp-login-identity">
          管理员：<strong>{{ challengeUsername }}</strong>
          <span>本次挑战有效至 {{ challengeExpiresLabel }}</span>
        </p>

        <div class="idp-gpg-step">
          <span class="idp-kicker">STEP 1 · 本地解密</span>
          <pre class="idp-challenge-box" aria-label="GPG 加密挑战密文">{{ challenge.ciphertext }}</pre>
          <div class="idp-challenge-actions">
            <button class="idp-btn small ghost" type="button" @click="copyCiphertext">
              <i class="fas fa-copy"></i>
              {{ copyLabel }}
            </button>
            <button class="idp-btn small ghost" type="button" :disabled="challengeBusy" @click="getChallenge">
              <i class="fas" :class="challengeBusy ? 'fa-circle-notch fa-spin' : 'fa-rotate'"></i>
              重新生成密文
            </button>
          </div>
          <div class="idp-gpg-instructions">
            <p>把上面的密文保存为文本文件，在本地终端执行：</p>
            <code>gpg --decrypt challenge.asc</code>
            <p>把解密得到的明文填入下方。不要在这个页面输入或粘贴你的 GPG 私钥。</p>
          </div>
        </div>

        <form class="idp-login-form" @submit.prevent="verify">
          <label class="idp-field">
            <span>解密后的明文</span>
            <textarea
              v-model="plaintext"
              rows="2"
              spellcheck="false"
              autocomplete="off"
              placeholder="粘贴本地 GPG 解密得到的明文"
              :disabled="verifyBusy"
            ></textarea>
            <small>明文是一次性随机挑战，只在服务器保存哈希；挑战 5 分钟内有效。</small>
          </label>
          <button class="idp-btn primary wide" type="submit" :disabled="verifyBusy || challengeBusy">
            <i v-if="verifyBusy" class="fas fa-circle-notch fa-spin"></i>
            {{ verifyBusy ? '验证中…' : '验证并登录' }}
          </button>
          <button class="idp-btn ghost wide" type="button" :disabled="verifyBusy" @click="resetChallenge">
            更换管理员
          </button>
        </form>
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

const username = ref('');
const challengeUsername = ref('');
const challenge = ref(null);
const plaintext = ref('');
const error = ref(props.initialError || '');
const challengeBusy = ref(false);
const verifyBusy = ref(false);
const copyLabel = ref('复制密文');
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
  copyLabel.value = '复制密文';
}

async function copyCiphertext() {
  if (!challenge.value?.ciphertext) return;
  try {
    await navigator.clipboard.writeText(challenge.value.ciphertext);
    copyLabel.value = '已复制';
    clearTimeout(copyTimer);
    copyTimer = setTimeout(clearCopyTimer, 2000);
  } catch {
    error.value = '复制失败，请手动选中密文复制';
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
  plaintext.value = '';
  clearCopyTimer();
  try {
    const data = await idpRequest('/auth/challenge', {
      method: 'POST',
      json: { username: target },
    });
    challenge.value = data;
    challengeUsername.value = target;
  } catch (requestError) {
    error.value = requestError.message || '获取加密挑战失败';
  } finally {
    challengeBusy.value = false;
  }
}

async function verify() {
  if (verifyBusy.value) return;
  if (!challenge.value?.challenge_id) {
    error.value = '请先获取加密挑战';
    return;
  }
  if (!plaintext.value.trim()) {
    error.value = '请填写解密后的明文';
    return;
  }
  verifyBusy.value = true;
  error.value = '';
  try {
    const data = await idpRequest('/auth/verify', {
      method: 'POST',
      json: {
        challenge_id: challenge.value.challenge_id,
        plaintext: plaintext.value,
      },
    });
    emit('authenticated', data.admin);
  } catch (requestError) {
    error.value = requestError.message || '验证失败';
  } finally {
    verifyBusy.value = false;
  }
}

function resetChallenge() {
  challenge.value = null;
  challengeUsername.value = '';
  plaintext.value = '';
  error.value = '';
  clearCopyTimer();
}

onUnmounted(clearCopyTimer);
</script>
