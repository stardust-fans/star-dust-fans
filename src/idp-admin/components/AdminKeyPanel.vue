<template>
  <div class="idp-admin-panel">
    <section class="idp-hero">
      <div>
        <span class="idp-kicker">TRUSTED ADMINISTRATORS</span>
        <h1>管理员 GPG</h1>
        <p>
          绑定 GPG 公钥会授予身份服务管理权限。登录时可用密码和主密钥签名完成双重验证。
        </p>
      </div>
      <div class="idp-hero-actions">
        <button class="idp-btn ghost" type="button" :disabled="loading" @click="loadAdmins">
          <i class="fas" :class="loading ? 'fa-circle-notch fa-spin' : 'fa-rotate'"></i>
          刷新
        </button>
      </div>
    </section>

    <div v-if="loadError" class="idp-banner error" role="alert">
      <span>{{ loadError }}</span>
      <button class="idp-btn small ghost" type="button" @click="loadAdmins">重试</button>
    </div>

    <div class="idp-notice warning">
      <i class="fas fa-shield-halved"></i>
      <span>
        至少需要保留一个已绑定 GPG 公钥的管理员。
      </span>
    </div>

    <section class="idp-panel">
      <div class="idp-panel-head">
        <div>
          <h2>站点管理员 <span class="idp-count">{{ admins.length }}</span></h2>
          <p>替换或移除公钥后，该账号的后台会话将失效。</p>
        </div>
      </div>

      <div v-if="loading && !admins.length" class="idp-empty">
        <i class="fas fa-circle-notch fa-spin"></i>
        <p>正在加载管理员…</p>
      </div>
      <div v-else-if="!admins.length" class="idp-empty">
        <i class="fas fa-user-shield"></i>
        <p>没有可管理的站点管理员。</p>
      </div>
      <div v-else class="idp-admin-list">
        <article v-for="admin in admins" :key="admin.id" class="idp-admin-card">
          <div class="idp-admin-head">
            <div class="idp-admin-title">
              <h3>
                {{ admin.username }}
                <span v-if="admin.is_current" class="idp-badge current">
                  <i class="fas fa-user-check"></i>
                  当前登录
                </span>
              </h3>
              <div class="idp-admin-chips">
                <span class="idp-chip">{{ adminRoleLabel(admin.role) }}</span>
                <span class="idp-chip" :class="admin.has_gpg ? 'ok' : 'warn'">
                  {{ admin.has_gpg ? '已绑定 GPG' : '未绑定 GPG' }}
                </span>
              </div>
            </div>
            <div class="idp-client-actions">
              <button
                class="idp-btn small ghost"
                type="button"
                :disabled="actionBusy"
                @click="openKeyModal(admin)"
              >
                <i class="fas fa-key"></i>
                {{ admin.has_gpg ? '替换 GPG' : '绑定 GPG' }}
              </button>
              <button
                v-if="admin.has_gpg"
                class="idp-btn small danger"
                type="button"
                :disabled="actionBusy || cannotRemove(admin)"
                :title="cannotRemove(admin) ? '至少保留一个绑定 GPG 公钥的管理员' : ''"
                @click="removeKey(admin)"
              >
                移除
              </button>
            </div>
          </div>

          <div v-if="admin.has_gpg" class="idp-gpg-info">
            <div class="idp-gpg-field">
              <span>主密钥 ID</span>
              <code>{{ primaryKeyId(admin.gpg_key_fingerprint) || '—' }}</code>
            </div>
            <div class="idp-gpg-field">
              <span>指纹</span>
              <code>{{ admin.gpg_key_fingerprint || '—' }}</code>
            </div>
            <div class="idp-gpg-field">
              <span>UID</span>
              <span>{{ admin.gpg_key_uid || '—' }}</span>
            </div>
            <div class="idp-gpg-field">
              <span>更新时间</span>
              <span>{{ formatTimestamp(admin.gpg_key_updated_at) }}</span>
            </div>
          </div>
          <p v-else class="idp-muted idp-admin-unbound">尚未绑定 GPG 公钥。</p>
        </article>
      </div>
    </section>

    <GpgKeyModal
      v-if="modalAdmin"
      :admin="modalAdmin"
      :saving="modalSaving"
      :server-error="modalError"
      @submit="submitKey"
      @close="closeKeyModal"
    />
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { idpRequest } from '../api.js';
import { adminRoleLabel, formatTimestamp } from '../constants.js';
import GpgKeyModal from './GpgKeyModal.vue';

const props = defineProps({
  viewer: { type: Object, required: true },
});
const emit = defineEmits(['unauthorized', 'toast', 'session-revoked']);

const admins = ref([]);
const loading = ref(false);
const loadError = ref('');
const actionBusy = ref(false);
const modalAdmin = ref(null);
const modalSaving = ref(false);
const modalError = ref('');

const gpgAdminCount = computed(() => admins.value.filter((admin) => admin.has_gpg).length);

async function request(path, options = {}) {
  try {
    return await idpRequest(path, options);
  } catch (error) {
    if (error.status === 401) {
      emit('unauthorized', '登录会话已失效，请重新登录。');
    }
    throw error;
  }
}

function emitToast(message, type = 'info') {
  emit('toast', { message, type });
}

async function loadAdmins() {
  loading.value = true;
  loadError.value = '';
  try {
    const data = await request('/admins');
    admins.value = data.admins || [];
  } catch (error) {
    if (error.status !== 401) loadError.value = error.message || '加载管理员失败';
  } finally {
    loading.value = false;
  }
}

function primaryKeyId(fingerprint) {
  return String(fingerprint || '').replace(/\s+/g, '').toUpperCase().slice(-16);
}

function cannotRemove(admin) {
  return admin.has_gpg && gpgAdminCount.value <= 1;
}

function openKeyModal(admin) {
  modalAdmin.value = admin;
  modalError.value = '';
}

function closeKeyModal() {
  if (!modalSaving.value) {
    modalAdmin.value = null;
    modalError.value = '';
  }
}

async function submitKey(publicKey) {
  const admin = modalAdmin.value;
  if (!admin || modalSaving.value) return;
  modalSaving.value = true;
  modalError.value = '';
  try {
    await request(`/admins/${admin.id}/gpg`, {
      method: 'PUT',
      action: `更新管理员「${admin.username}」的 GPG 公钥`,
      detail: admin.id === props.viewer?.id ? '当前会话会立即失效。' : '该管理员的现有会话会立即失效。',
      json: { public_key: publicKey },
    });
    const isSelf = admin.id === props.viewer?.id;
    modalAdmin.value = null;
    if (isSelf) {
      emit('session-revoked', 'GPG 公钥已更新，请重新登录。');
      return;
    }
    emitToast('GPG 公钥已更新', 'success');
    await loadAdmins();
  } catch (error) {
    if (error.name !== 'AbortError' && error.status !== 401) modalError.value = error.message || '保存失败';
  } finally {
    modalSaving.value = false;
  }
}

async function removeKey(admin) {
  if (actionBusy.value || cannotRemove(admin)) return;
  const self = admin.id === props.viewer?.id;
  actionBusy.value = true;
  try {
    await request(`/admins/${admin.id}/gpg`, { method: 'DELETE', action: `移除管理员「${admin.username}」的 GPG 公钥`, detail: self ? '当前会话会立即失效。' : '该管理员的现有会话会立即失效。' });
    if (self) {
      emit('session-revoked', 'GPG 公钥已移除，请重新登录。');
      return;
    }
    emitToast('GPG 公钥已移除', 'info');
    await loadAdmins();
  } catch (error) {
    if (error.name !== 'AbortError' && error.status !== 401) emitToast(error.message || '移除失败', 'error');
  } finally {
    actionBusy.value = false;
  }
}

onMounted(loadAdmins);
</script>
