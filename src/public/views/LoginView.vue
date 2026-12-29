<template>
  <div class="page-header">
    <span class="eyebrow page-eyebrow">✦ 登录</span>
    <h1 class="page-title">登录</h1>
    <p class="page-subtitle">登录后即可投稿同人作品或通贩商品。原用户名含特殊字符时，可用注册邮箱登录。</p>
  </div>
  <div class="register-content">
    <p v-if="route.query.reauth === 'mfa'" role="status">请重新登录并完成双重验证。</p>
    <SignInForm role="user" @authenticated="handleAuthenticated" />
    <p class="login-link">还没有账号？<RouterLink to="/register">去注册</RouterLink> · <a href="/admin/">管理员登录</a></p>
  </div>
</template>

<script setup>
import { useRoute } from 'vue-router';
import SignInForm from '../../shared/SignInForm.vue';
import { useToast } from '../composables/useToast.js';
const route = useRoute();
const { showToast } = useToast();
function handleAuthenticated(data) {
  showToast(data.username_change_required ? '请先更新用户名' : '登录成功', data.username_change_required ? 'info' : 'success');
  const requested = route.query.return_to;
  const returnTo = typeof requested === 'string' && requested.startsWith('/') && !requested.startsWith('//') && !/[\\\u0000-\u001f#]/.test(requested) ? requested : '/';
  window.location.assign(data.username_change_required ? '/change-username?return_to=' + encodeURIComponent(returnTo) : returnTo);
}
</script>
