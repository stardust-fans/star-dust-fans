<template>
  <main class="login-page">
    <section class="login-panel" aria-labelledby="admin-title">
      <header>
        <img src="/logo.svg" width="34" height="34" alt="" />
        <h1 id="admin-title">管理员登录</h1>
      </header>
      <p class="login-requirement">管理员须通过双重验证。未设置时，请先输入密码，再绑定 Passkey 或验证器。</p>
      <SignInForm role="admin" @authenticated="emit('authenticated', $event.admin)" />
      <a :href="frontPage">返回{{ adminSite.name }}粉丝站</a>
    </section>
  </main>
</template>

<script setup>
import SignInForm from '../../shared/SignInForm.vue';
import { adminSite, frontPage } from '../site.js';

const emit = defineEmits(['authenticated']);
</script>

<style scoped>
.login-page {
  display: flex;
  min-height: 100vh;
  min-height: 100dvh;
  padding: clamp(16px, 5vw, 48px);
  background:
    radial-gradient(ellipse at 20% 0%, rgb(94 100 215 / 16%), transparent 56%),
    radial-gradient(ellipse at 100% 100%, rgb(217 164 73 / 7%), transparent 50%),
    rgb(8 8 17);
}
.login-panel {
  width: min(100%, 420px);
  min-width: 0;
  margin: auto;
  padding: clamp(20px, 6vw, 36px);
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--paper-raised);
  box-shadow: 0 20px 70px rgb(0 0 0 / 25%);
}
header { display: flex; gap: 12px; align-items: center; margin-bottom: 26px; }
.login-requirement { margin: 0 0 20px; color: var(--ink-soft); font-size: .88rem; line-height: 1.65; }
h1 { font: 500 1.48rem/1.4 var(--font-display); color: var(--ink); }
a {
  display: block;
  margin-top: 20px;
  text-align: center;
  text-decoration: none;
  color: var(--ink-soft);
  font-size: .85rem;
}
a:hover, a:focus-visible { color: var(--cobalt); text-decoration: underline; }
</style>
