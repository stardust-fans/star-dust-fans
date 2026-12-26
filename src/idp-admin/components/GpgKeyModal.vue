<template>
  <div class="idp-modal-backdrop" role="presentation" @click.self="emitClose">
    <section class="idp-modal gpg-modal" role="dialog" aria-modal="true" aria-labelledby="idp-gpg-title">
      <header class="idp-modal-head">
        <div>
          <span class="idp-kicker">GPG PUBLIC KEY</span>
          <h2 id="idp-gpg-title">{{ isReplace ? '替换 GPG 公钥' : '绑定 GPG 公钥' }}</h2>
        </div>
        <button class="idp-icon-btn" type="button" aria-label="关闭" :disabled="saving" @click="emitClose">
          <i class="fas fa-xmark"></i>
        </button>
      </header>

      <form class="idp-form" @submit.prevent="submit">
        <div class="idp-modal-body">
          <div class="idp-notice">
            <i class="fas fa-key"></i>
            <span>
              为站点管理员 <strong>{{ admin.username }}</strong>
              {{ isReplace ? '更换 GPG 公钥。保存后会注销该管理员现有的 IdP 面板会话。' : '绑定 GPG 公钥。绑定后该管理员即可通过 GPG 挑战登录 IdP 面板。' }}
            </span>
          </div>

          <label class="idp-field">
            <span>GPG 公钥（ASCII armored）</span>
            <textarea
              v-model="publicKey"
              class="gpg-key-input"
              rows="12"
              spellcheck="false"
              autocomplete="off"
              placeholder="-----BEGIN PGP PUBLIC KEY BLOCK-----"
              :disabled="saving"
            ></textarea>
            <small>
              在本地运行 <code>gpg --armor --export &lt;keyid&gt;</code> 导出公钥。只提交公钥，切勿粘贴私钥；登录时要求使用该公钥的主密钥签名。
            </small>
          </label>

          <p v-if="localError || serverError" class="idp-form-error" role="alert">
            {{ localError || serverError }}
          </p>
        </div>

        <footer class="idp-modal-foot">
          <button class="idp-btn ghost" type="button" :disabled="saving" @click="emitClose">取消</button>
          <button class="idp-btn primary" type="submit" :disabled="saving">
            <i v-if="saving" class="fas fa-circle-notch fa-spin"></i>
            {{ saving ? '保存中…' : '保存 GPG 公钥' }}
          </button>
        </footer>
      </form>
    </section>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue';

const props = defineProps({
  admin: { type: Object, required: true },
  saving: { type: Boolean, default: false },
  serverError: { type: String, default: '' },
});
const emit = defineEmits(['submit', 'close']);

const publicKey = ref('');
const localError = ref('');
const isReplace = computed(() => Boolean(props.admin?.has_gpg));

function emitClose() {
  if (!props.saving) emit('close');
}

function submit() {
  const value = publicKey.value.trim();
  if (!value) {
    localError.value = '请粘贴 GPG 公钥';
    return;
  }
  localError.value = '';
  emit('submit', value);
}
</script>
