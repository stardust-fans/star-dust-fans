<template>
  <div class="turnstile-widget">
    <div ref="container"></div>
    <p v-if="message" role="alert">{{ message }}</p>
    <button v-if="message" type="button" @click="renderWidget">重新验证</button>
  </div>
</template>

<script>
let scriptPromise;

function loadTurnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    const timeout = setTimeout(() => finish(false), 15000);
    function finish(success) {
      clearTimeout(timeout);
      script.onload = null;
      script.onerror = null;
      if (success && window.turnstile) resolve(window.turnstile);
      else {
        script.remove();
        reject(new Error('Turnstile 加载失败'));
      }
    }
    script.onload = () => finish(true);
    script.onerror = () => finish(false);
    document.head.appendChild(script);
  }).catch((error) => {
    scriptPromise = undefined;
    throw error;
  });
  return scriptPromise;
}
</script>

<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';

const props = defineProps({
  modelValue: { type: String, default: '' },
  action: { type: String, required: true },
});
const emit = defineEmits(['update:modelValue']);
const container = ref(null);
const message = ref('');
const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY || '0x4AAAAAAEU2b5YYBVephRaH';
let widgetId;
let generation = 0;

function removeWidget() {
  if (widgetId !== undefined && window.turnstile) window.turnstile.remove(widgetId);
  widgetId = undefined;
}

async function renderWidget() {
  const current = ++generation;
  emit('update:modelValue', '');
  message.value = '';
  removeWidget();
  try {
    const turnstile = await loadTurnstile();
    if (current !== generation || !container.value) return;
    widgetId = turnstile.render(container.value, {
      sitekey: siteKey,
      action: props.action,
      size: container.value.clientWidth >= 300 ? 'flexible' : 'compact',
      theme: 'dark',
      retry: 'never',
      'refresh-expired': 'never',
      'refresh-timeout': 'never',
      callback(token) {
        if (current !== generation) return;
        message.value = '';
        emit('update:modelValue', token);
      },
      'error-callback'() {
        if (current !== generation) return;
        emit('update:modelValue', '');
        message.value = '人机验证失败，请重试';
        return true;
      },
      'timeout-callback'() {
        if (current !== generation) return;
        emit('update:modelValue', '');
        message.value = '人机验证超时，请重新验证';
      },
      'expired-callback'() {
        if (current !== generation) return;
        emit('update:modelValue', '');
        message.value = '人机验证已过期，请重新验证';
      },
    });
  } catch {
    if (current === generation) message.value = '人机验证加载失败，请重试';
  }
}

onMounted(renderWidget);
watch(() => props.action, renderWidget);
onBeforeUnmount(() => {
  generation++;
  removeWidget();
});
</script>

<style scoped>
.turnstile-widget { width: 100%; min-width: 0; text-align: center; }
.turnstile-widget p { color: var(--ink-muted); margin: 8px 0; }
.turnstile-widget button { cursor: pointer; }
</style>
