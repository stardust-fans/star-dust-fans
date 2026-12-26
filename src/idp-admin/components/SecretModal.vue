<template>
  <div class="idp-modal-backdrop" role="presentation" @click.self="$emit('close')">
    <section class="idp-modal secret-modal" role="dialog" aria-modal="true" aria-labelledby="idp-secret-title">
      <header class="idp-modal-head">
        <div>
          <span class="idp-kicker">CLIENT CREDENTIALS</span>
          <h2 id="idp-secret-title">{{ title || '客户端密钥' }}</h2>
        </div>
        <button class="idp-icon-btn" type="button" aria-label="关闭" @click="$emit('close')">
          <i class="fas fa-xmark"></i>
        </button>
      </header>

      <div class="idp-modal-body">
        <p v-if="clientSecret" class="idp-notice warning">
          <i class="fas fa-triangle-exclamation"></i>
          请立即保存下面的 Client Secret。<strong>关闭后将无法再次查看</strong>，丢失只能重新轮换。
        </p>
        <p v-else class="idp-notice">
          <i class="fas fa-circle-info"></i>
          该客户端使用公开或私钥认证，不需要 client_secret。
        </p>

        <div class="credential-block">
          <div class="credential-label">
            <span>Client ID</span>
            <button class="idp-text-btn" type="button" @click="copy(client.client_id, 'Client ID')">
              {{ copied === 'Client ID' ? '已复制' : '复制' }}
            </button>
          </div>
          <code class="credential-value">{{ client.client_id }}</code>
        </div>

        <div v-if="clientSecret" class="credential-block">
          <div class="credential-label">
            <span>Client Secret</span>
            <button class="idp-text-btn" type="button" @click="copy(clientSecret, 'Client Secret')">
              {{ copied === 'Client Secret' ? '已复制' : '复制' }}
            </button>
          </div>
          <code class="credential-value secret">{{ clientSecret }}</code>
        </div>

        <p class="idp-small-note">
          下游应用用这两个值向星尘 OIDC 换取令牌；回调地址必须与面板中登记的完全一致。
        </p>
      </div>

      <footer class="idp-modal-foot">
        <button class="idp-btn primary" type="button" @click="$emit('close')">我已保存</button>
      </footer>
    </section>
  </div>
</template>

<script setup>
import { onUnmounted, ref } from 'vue';

defineProps({
  client: { type: Object, required: true },
  clientSecret: { type: String, default: '' },
  title: { type: String, default: '' },
});
defineEmits(['close']);

const copied = ref('');
let copyTimer;

async function copy(value, label) {
  try {
    await navigator.clipboard.writeText(value);
    copied.value = label;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { copied.value = ''; }, 1800);
  } catch {
    copied.value = '';
  }
}

onUnmounted(() => clearTimeout(copyTimer));
</script>
