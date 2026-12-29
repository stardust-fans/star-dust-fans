<template>
  <Teleport to="body">
    <dialog ref="dialog" class="reauth-dialog" :aria-labelledby="titleId" :aria-describedby="descriptionId" @cancel.prevent="cancel">
      <h2 :id="titleId">{{ role === 'admin' ? '确认管理员身份' : '确认身份' }}</h2>
      <p class="identity">{{ username }}</p>
      <p :id="descriptionId" class="description">{{ action }}</p>
      <p v-if="detail" class="description">{{ detail }}</p>
      <form :aria-busy="busy" @submit.prevent="submit">
        <label>
          <span>{{ method === 'totp' ? '6 位动态验证码' : '当前密码' }}</span>
          <input
            ref="input"
            v-model="value"
            :type="method === 'totp' ? 'text' : 'password'"
            :autocomplete="method === 'totp' ? 'one-time-code' : 'current-password'"
            :inputmode="method === 'totp' ? 'numeric' : undefined"
            :pattern="method === 'totp' ? '[0-9]{6}' : undefined"
            :maxlength="method === 'totp' ? 6 : 1024"
            :aria-invalid="Boolean(error)"
            :aria-describedby="error ? errorId : undefined"
            :disabled="busy"
            required
            @input="onInput"
          />
        </label>
        <p v-if="method === 'totp'" class="hint">如果刚用过验证码，请等待下一组。</p>
        <p v-if="error" :id="errorId" class="error" role="alert">{{ error }}</p>
        <div class="actions">
          <button type="button" :disabled="busy" @click="cancel">取消</button>
          <button type="submit" class="primary" :disabled="busy || pending">{{ busy ? '验证中…' : '确认' }}</button>
        </div>
      </form>
    </dialog>
  </Teleport>
</template>

<script setup>
import { nextTick, onMounted, onUnmounted, ref, useId, watch } from 'vue';

const props = defineProps({
  method: { type: String, required: true, validator: value => ['totp', 'password'].includes(value) },
  role: { type: String, required: true },
  username: { type: String, required: true },
  action: { type: String, required: true },
  detail: { type: String, default: '' },
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
});
const emit = defineEmits(['submit', 'cancel']);
const dialog = ref(null);
const input = ref(null);
const value = ref('');
const pending = ref(false);
const titleId = useId();
const descriptionId = useId();
const errorId = useId();
let previousFocus;

onMounted(() => {
  previousFocus = document.activeElement;
  dialog.value.showModal();
  input.value.focus();
});
onUnmounted(() => {
  value.value = '';
  if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
});
watch(() => props.busy, (busy, wasBusy) => {
  if (wasBusy && !busy) pending.value = false;
});
watch(() => props.error, error => {
  if (!error) return;
  pending.value = false;
  value.value = '';
  nextTick(() => input.value?.focus());
});
watch(() => props.method, () => {
  value.value = '';
  pending.value = false;
});
function onInput() {
  if (!props.busy) pending.value = false;
}
function submit() {
  if (props.busy || pending.value) return;
  if (props.method === 'totp' ? !/^[0-9]{6}$/.test(value.value) : !value.value) return;
  pending.value = true;
  emit('submit', value.value);
}
function cancel() {
  if (props.busy || pending.value) return;
  value.value = '';
  emit('cancel');
}
</script>

<style scoped>
.reauth-dialog {
  box-sizing: border-box;
  width: min(440px, calc(100vw - 32px));
  max-height: calc(100dvh - 32px);
  margin: auto;
  padding: 24px;
  overflow: auto;
  color: var(--ink, rgb(231 232 242));
  background: var(--paper-raised, rgb(13 14 26));
  border: 1px solid var(--line-strong, rgb(190 193 224 / 30%));
  border-radius: 8px;
  box-shadow: 0 20px 60px rgb(0 0 0 / 60%);
  font: 0.93rem/1.55 system-ui, sans-serif;
  overflow-wrap: anywhere;
}
.reauth-dialog::backdrop { background: rgb(0 0 0 / 70%); }
h2 { margin: 0; font-size: 1.2rem; }
.identity { margin: 4px 0 16px; font-size: .87rem; color: var(--ink-soft, rgb(190 193 224)); }
.description { margin: 8px 0 18px; color: var(--ink-soft, rgb(190 193 224)); }
form, label { display: grid; gap: 6px; }
form { gap: 16px; }
label { color: var(--ink-soft, rgb(190 193 224)); font-size: .88rem; }
input {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  min-height: 44px;
  padding: 10px 12px;
  color: var(--ink, rgb(231 232 242));
  background: var(--paper, rgb(8 8 17));
  border: 1px solid var(--line-strong, rgb(190 193 224 / 30%));
  border-radius: 5px;
  font: inherit;
  font-size: 1rem;
}
input[autocomplete="one-time-code"] { letter-spacing: .25em; font-variant-numeric: tabular-nums; }
input:focus { outline: 2px solid var(--cobalt, rgb(153 153 255)); outline-offset: 1px; }
.hint { margin: 0; color: var(--ink-soft, rgb(190 193 224)); font-size: .85rem; }
.error { margin: 0; color: rgb(255 146 154); font-size: .85rem; }
.actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
button {
  min-height: 44px;
  padding: 9px 14px;
  color: inherit;
  background: transparent;
  border: 1px solid var(--line-strong, rgb(190 193 224 / 30%));
  border-radius: 5px;
  font: inherit;
  cursor: pointer;
}
button.primary { color: rgb(8 8 17); background: var(--cobalt, rgb(153 153 255)); border-color: var(--cobalt, rgb(153 153 255)); font-weight: 600; }
button:hover:not(:disabled) { border-color: var(--cobalt, rgb(153 153 255)); }
button:focus-visible { outline: 2px solid var(--cobalt, rgb(153 153 255)); outline-offset: 3px; }
button:disabled { opacity: .55; cursor: not-allowed; }
@media (max-width: 480px) { .reauth-dialog { padding: 20px 18px; } }
</style>
