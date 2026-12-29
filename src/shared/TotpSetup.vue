<template>
  <div class="totp-setup">
    <p class="auth-hint">用验证器应用扫描二维码，再输入应用生成的 6 位动态码。</p>
    <img :src="qr" width="184" height="184" alt="绑定验证器的二维码" />
    <details>
      <summary>无法扫码？手动输入密钥</summary>
      <code>{{ setup.secret }}</code>
    </details>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { renderSVG } from 'uqr';

const props = defineProps({ setup: { type: Object, required: true } });
const qr = computed(() => {
  const svg = renderSVG(props.setup.otpauth, { border: 4, ecc: 'M', pixelSize: 5 });
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
});
</script>

<style scoped>
.totp-setup { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
img { display: block; margin: auto; max-width: 100%; height: auto; background: white; border-radius: 4px; }
summary { color: var(--cobalt); font-size: .86rem; cursor: pointer; text-align: center; }
code {
  display: block;
  margin-top: 8px;
  padding: 8px;
  overflow-wrap: anywhere;
  color: var(--ink);
  background: var(--field-bg);
  user-select: all;
}
</style>
