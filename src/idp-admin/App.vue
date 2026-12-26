<template>
  <div class="idp-page">
    <header class="idp-topbar">
      <a class="idp-brand" href="/" aria-label="返回星尘粉丝站">
        <img src="/logo.svg" alt="" />
        <span>
          <small>STARDUST · OPENID CONNECT</small>
          <strong>IdP 管理</strong>
        </span>
      </a>
      <nav class="idp-topnav" aria-label="站点导航">
        <span v-if="viewer" class="idp-whoami">
          <i class="fas fa-user-shield"></i>
          {{ viewer.username }}
        </span>
        <a href="/admin/">站点后台</a>
        <a href="/">返回主站</a>
        <button v-if="authenticated" class="idp-btn small ghost" type="button" @click="logout">退出</button>
      </nav>
    </header>

    <main class="idp-main">
      <div v-if="!booted" class="idp-boot" role="status">
        <i class="fas fa-circle-notch fa-spin"></i>
        <span>正在验证登录会话…</span>
      </div>

      <GpgLogin
        v-else-if="!authenticated"
        :initial-error="loginError"
        @authenticated="onAuthenticated"
      />

      <template v-else>
        <div class="idp-tabs" role="tablist" aria-label="IdP 管理分区">
          <button
            class="idp-tab"
            :class="{ active: activeTab === 'clients' }"
            type="button"
            role="tab"
            :aria-selected="activeTab === 'clients'"
            @click="switchTab('clients')"
          >
            <i class="fas fa-plug"></i>
            接入应用
          </button>
          <button
            class="idp-tab"
            :class="{ active: activeTab === 'admins' }"
            type="button"
            role="tab"
            :aria-selected="activeTab === 'admins'"
            @click="switchTab('admins')"
          >
            <i class="fas fa-user-shield"></i>
            管理员 GPG
          </button>
        </div>

        <template v-if="activeTab === 'clients'">
          <div v-if="loadError" class="idp-banner error" role="alert">
            <span>{{ loadError }}</span>
            <button class="idp-btn small ghost" type="button" @click="loadClients">重试</button>
          </div>
          <div v-if="meta?.warnings?.length" class="idp-banner warning">
            <i class="fas fa-triangle-exclamation"></i>
            <div>
              <p v-for="warning in meta.warnings" :key="warning">{{ warning }}</p>
            </div>
          </div>

          <section class="idp-hero">
            <div>
              <span class="idp-kicker">SSO APPLICATIONS</span>
              <h1>接入应用</h1>
              <p>下游站点或应用登记 Client ID / Secret 后，即可使用星尘账号完成 OIDC 授权码登录。</p>
            </div>
            <div class="idp-hero-actions">
              <button class="idp-btn ghost" type="button" :disabled="loading" @click="loadClients">
                <i class="fas" :class="loading ? 'fa-circle-notch fa-spin' : 'fa-rotate'"></i>
                刷新
              </button>
              <button class="idp-btn primary" type="button" @click="openCreate">
                <i class="fas fa-plus"></i>
                新增接入应用
              </button>
            </div>
          </section>

          <section v-if="endpointItems.length" class="idp-panel endpoint-panel">
            <div class="idp-panel-head">
              <div>
                <h2>接入信息</h2>
                <p>所有下游应用共用同一个 Issuer；回调地址按登记值精确匹配。</p>
              </div>
            </div>
            <div class="idp-endpoint-grid">
              <div v-for="endpoint in endpointItems" :key="endpoint.key" class="idp-endpoint">
                <span>{{ endpoint.label }}</span>
                <div class="idp-endpoint-value">
                  <code>{{ endpoint.url }}</code>
                  <button class="idp-text-btn" type="button" @click="copyText(endpoint.url, `${endpoint.label} 已复制`)">
                    复制
                  </button>
                </div>
              </div>
            </div>
          </section>

          <section class="idp-panel">
            <div class="idp-panel-head">
              <div>
                <h2>面板管理的客户端 <span class="idp-count">{{ managedClients.length }}</span></h2>
                <p>新增的客户端保存在 D1，创建或修改后即时生效，不需要重新部署 Worker。</p>
              </div>
            </div>

            <div v-if="!managedClients.length" class="idp-empty">
              <i class="fas fa-plug"></i>
              <p>还没有通过面板新增的接入应用。</p>
            </div>
            <div v-else class="idp-client-list">
              <article v-for="client in managedClients" :key="client.client_id" class="idp-client-card">
                <div class="idp-client-head">
                  <div class="idp-client-title">
                    <h3>{{ client.client_name }}</h3>
                    <div class="idp-client-idline">
                      <code>{{ client.client_id }}</code>
                      <button class="idp-text-btn" type="button" @click="copyText(client.client_id, 'Client ID 已复制')">
                        复制
                      </button>
                    </div>
                  </div>
                  <div class="idp-client-actions">
                    <button class="idp-btn small ghost" type="button" :disabled="actionBusy" @click="openEdit(client)">编辑</button>
                    <button v-if="client.has_secret" class="idp-btn small ghost" type="button" :disabled="actionBusy" @click="rotateSecret(client)">
                      轮换密钥
                    </button>
                    <button class="idp-btn small danger" type="button" :disabled="actionBusy" @click="deleteClient(client)">删除</button>
                  </div>
                </div>

                <div class="idp-chiprow">
                  <span class="idp-chip">{{ authMethodLabel(client.token_endpoint_auth_method) }}</span>
                  <span class="idp-chip">{{ client.has_secret ? '已配置密钥' : '无密钥' }}</span>
                  <span class="idp-chip">{{ client.scope }}</span>
                </div>

                <div class="idp-uri-row">
                  <span class="idp-uri-label">回调</span>
                  <div class="idp-uri-values">
                    <code v-for="uri in client.redirect_uris" :key="uri">{{ uri }}</code>
                    <span v-if="!client.redirect_uris.length" class="idp-muted">—</span>
                  </div>
                </div>

                <details class="idp-client-details">
                  <summary>更多配置</summary>
                  <dl class="idp-detail-grid">
                    <div>
                      <dt>退出回调地址</dt>
                      <dd>
                        <template v-if="client.post_logout_redirect_uris.length">
                          <code v-for="uri in client.post_logout_redirect_uris" :key="uri">{{ uri }}</code>
                        </template>
                        <span v-else class="idp-muted">—</span>
                      </dd>
                    </div>
                    <div>
                      <dt>授权流程</dt>
                      <dd>{{ client.grant_types.map(grantTypeLabel).join('、') || '—' }}</dd>
                    </div>
                    <div>
                      <dt>要求签名请求对象</dt>
                      <dd>{{ client.require_signed_request_object ? '是' : '否' }}</dd>
                    </div>
                    <div>
                      <dt>密钥有效期</dt>
                      <dd>{{ formatSecretExpiry(client.client_secret_expires_at) }}</dd>
                    </div>
                    <div v-if="client.created_at">
                      <dt>创建时间</dt>
                      <dd>{{ formatTimestamp(client.created_at) }}</dd>
                    </div>
                    <div v-if="client.updated_at">
                      <dt>更新时间</dt>
                      <dd>{{ formatTimestamp(client.updated_at) }}</dd>
                    </div>
                  </dl>
                </details>
              </article>
            </div>
          </section>

          <section v-if="envClients.length" class="idp-panel">
            <div class="idp-panel-head">
              <div>
                <h2>环境变量 OIDC_CLIENTS <span class="idp-count">{{ envClients.length }}</span></h2>
                <p>这些客户端由 Worker secret 管理，面板内只读展示；需要修改请更新 <code>OIDC_CLIENTS</code>。</p>
              </div>
            </div>
            <div class="idp-client-list">
              <article v-for="client in envClients" :key="client.client_id" class="idp-client-card readonly">
                <div class="idp-client-head">
                  <div class="idp-client-title">
                    <h3>{{ client.client_name }}</h3>
                    <div class="idp-client-idline">
                      <code>{{ client.client_id }}</code>
                      <button class="idp-text-btn" type="button" @click="copyText(client.client_id, 'Client ID 已复制')">
                        复制
                      </button>
                    </div>
                  </div>
                  <span class="idp-badge"><i class="fas fa-lock"></i> 环境变量只读</span>
                </div>
                <div class="idp-chiprow">
                  <span class="idp-chip">{{ authMethodLabel(client.token_endpoint_auth_method) }}</span>
                  <span class="idp-chip">{{ client.has_secret ? '已配置密钥' : '无密钥' }}</span>
                  <span class="idp-chip">{{ client.scope }}</span>
                </div>
                <div class="idp-uri-row">
                  <span class="idp-uri-label">回调</span>
                  <div class="idp-uri-values">
                    <code v-for="uri in client.redirect_uris" :key="uri">{{ uri }}</code>
                    <span v-if="!client.redirect_uris.length" class="idp-muted">—</span>
                  </div>
                </div>
                <details class="idp-client-details">
                  <summary>更多配置</summary>
                  <dl class="idp-detail-grid">
                    <div>
                      <dt>退出回调地址</dt>
                      <dd>
                        <template v-if="client.post_logout_redirect_uris.length">
                          <code v-for="uri in client.post_logout_redirect_uris" :key="uri">{{ uri }}</code>
                        </template>
                        <span v-else class="idp-muted">—</span>
                      </dd>
                    </div>
                    <div>
                      <dt>授权流程</dt>
                      <dd>{{ client.grant_types.map(grantTypeLabel).join('、') || '—' }}</dd>
                    </div>
                    <div>
                      <dt>要求签名请求对象</dt>
                      <dd>{{ client.require_signed_request_object ? '是' : '否' }}</dd>
                    </div>
                  </dl>
                </details>
              </article>
            </div>
          </section>

          <footer class="idp-footnote">
            <p><i class="fas fa-shield-halved"></i> IdP 面板优先使用管理员 GPG 主密钥签名挑战登录，并允许已绑定 GPG 公钥的站点管理员用现有账号密码作为备用登录；会话仅保存在 HttpOnly Cookie 中。</p>
            <p>下游应用登录流程：OIDC Authorization Code + PKCE（S256）。Client Secret 只会创建或轮换时显示一次。</p>
          </footer>
        </template>

        <AdminKeyPanel
          v-else
          :viewer="viewer"
          @unauthorized="expireSession"
          @toast="handleAdminToast"
          @session-revoked="expireSession"
        />
      </template>
    </main>

    <ClientFormModal
      v-if="formOpen"
      :client="editingClient"
      :available-scopes="meta?.available_scopes || []"
      :saving="formSaving"
      :server-error="formError"
      @submit="submitForm"
      @close="closeForm"
    />
    <SecretModal
      v-if="secretModal"
      :client="secretModal.client"
      :client-secret="secretModal.clientSecret"
      :title="secretModal.title"
      @close="secretModal = null"
    />

    <div v-if="toast.message" class="idp-toast" :class="toast.type" role="status">{{ toast.message }}</div>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { idpRequest } from './api.js';
import { authMethodLabel, formatSecretExpiry, formatTimestamp, grantTypeLabel } from './constants.js';
import GpgLogin from './components/GpgLogin.vue';
import AdminKeyPanel from './components/AdminKeyPanel.vue';
import ClientFormModal from './components/ClientFormModal.vue';
import SecretModal from './components/SecretModal.vue';

const endpointLabels = {
  discovery: 'Discovery',
  authorization: '授权端点',
  token: '令牌端点',
  userinfo: '用户信息',
  end_session: '登出端点',
  jwks: 'JWKS',
};

const authenticated = ref(false);
const booted = ref(false);
const loginError = ref('');
const viewer = ref(null);
const activeTab = ref('clients');
const meta = ref(null);
const loading = ref(false);
const loadError = ref('');
const formOpen = ref(false);
const editingClient = ref(null);
const formSaving = ref(false);
const formError = ref('');
const secretModal = ref(null);
const actionBusy = ref(false);
const toast = ref({ message: '', type: 'info' });
let toastTimer;

const clients = computed(() => meta.value?.clients || []);
const managedClients = computed(() => clients.value.filter((client) => client.source === 'database'));
const envClients = computed(() => clients.value.filter((client) => client.source === 'env'));
const endpointItems = computed(() => {
  const issuer = meta.value?.issuer;
  const endpoints = meta.value?.endpoints;
  if (!issuer || !endpoints) return [];
  return [
    { key: 'issuer', label: 'Issuer', url: issuer },
    ...Object.entries(endpointLabels)
      .filter(([key]) => endpoints[key])
      .map(([key, label]) => ({ key, label, url: endpoints[key] })),
  ];
});

function expireSession(message = '') {
  authenticated.value = false;
  viewer.value = null;
  meta.value = null;
  activeTab.value = 'clients';
  loadError.value = '';
  formOpen.value = false;
  editingClient.value = null;
  formError.value = '';
  secretModal.value = null;
  actionBusy.value = false;
  loginError.value = message;
}

async function request(path, options = {}) {
  try {
    return await idpRequest(path, options);
  } catch (error) {
    if (error.status === 401) expireSession('登录会话已失效，请重新使用 GPG 登录。');
    throw error;
  }
}

async function initialize() {
  try {
    const data = await idpRequest('/clients');
    meta.value = data;
    viewer.value = data.viewer || null;
    authenticated.value = true;
  } catch (error) {
    if (error.status !== 401) loginError.value = error.message || '加载失败';
  } finally {
    booted.value = true;
  }
}

async function onAuthenticated(admin) {
  viewer.value = admin || null;
  authenticated.value = true;
  activeTab.value = 'clients';
  loginError.value = '';
  await loadClients();
}

async function logout() {
  try {
    await idpRequest('/auth/logout', { method: 'POST' });
  } catch {
    // 即使网络失败也清空本地界面；Cookie 会在下次请求时由服务器判定。
  }
  expireSession('');
  showToast('已退出 IdP 面板', 'info');
}

function switchTab(tab) {
  activeTab.value = tab;
}

function handleAdminToast(payload) {
  showToast(payload?.message || '', payload?.type || 'info');
}

async function loadClients() {
  loading.value = true;
  loadError.value = '';
  try {
    const data = await request('/clients');
    meta.value = data;
    if (data.viewer) viewer.value = data.viewer;
  } catch (error) {
    if (error.status !== 401) loadError.value = error.message || '加载失败';
  } finally {
    loading.value = false;
  }
}

function resetForm() {
  formOpen.value = false;
  editingClient.value = null;
  formError.value = '';
}

function closeForm() {
  if (!formSaving.value) resetForm();
}

function openCreate() {
  editingClient.value = null;
  formError.value = '';
  formOpen.value = true;
}

function openEdit(client) {
  editingClient.value = client;
  formError.value = '';
  formOpen.value = true;
}

function showSecretResult(title, data) {
  secretModal.value = {
    title,
    client: data.client,
    clientSecret: data.client_secret || '',
  };
}

async function submitForm(payload) {
  formSaving.value = true;
  formError.value = '';
  try {
    if (editingClient.value) {
      await request(`/clients/${encodeURIComponent(editingClient.value.client_id)}`, {
        method: 'PUT',
        json: payload,
      });
      resetForm();
      await loadClients();
      showToast('客户端修改已保存', 'success');
    } else {
      const data = await request('/clients', { method: 'POST', json: payload });
      resetForm();
      showSecretResult('客户端已创建', data);
      showToast('客户端已创建', 'success');
      loadClients();
    }
  } catch (error) {
    if (error.status !== 401) formError.value = error.message || '保存失败';
  } finally {
    formSaving.value = false;
  }
}

async function rotateSecret(client) {
  if (!client.has_secret) return;
  if (!confirm(`轮换「${client.client_name}」的 Client Secret？旧密钥会立即失效。`)) return;
  actionBusy.value = true;
  try {
    const data = await request(`/clients/${encodeURIComponent(client.client_id)}/rotate-secret`, { method: 'POST' });
    showSecretResult('密钥已轮换', data);
    showToast('Client Secret 已轮换', 'success');
    loadClients();
  } catch (error) {
    if (error.status !== 401) showToast(error.message || '轮换失败', 'error');
  } finally {
    actionBusy.value = false;
  }
}

async function deleteClient(client) {
  if (!confirm(`删除接入应用「${client.client_name}」？它已签发的 Access / Refresh Token 会同时被吊销，此操作不可撤销。`)) return;
  actionBusy.value = true;
  try {
    await request(`/clients/${encodeURIComponent(client.client_id)}`, { method: 'DELETE' });
    await loadClients();
    showToast('客户端已删除', 'info');
  } catch (error) {
    if (error.status !== 401) showToast(error.message || '删除失败', 'error');
  } finally {
    actionBusy.value = false;
  }
}

async function copyText(value, label = '已复制') {
  try {
    await navigator.clipboard.writeText(value);
    showToast(label, 'success');
  } catch {
    showToast('复制失败，请手动选择文本复制', 'error');
  }
}

function showToast(message, type = 'info') {
  if (!message) return;
  clearTimeout(toastTimer);
  toast.value = { message, type };
  toastTimer = setTimeout(() => { toast.value = { message: '', type: 'info' }; }, 2600);
}

onMounted(initialize);
onUnmounted(() => clearTimeout(toastTimer));
</script>
