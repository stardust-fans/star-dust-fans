<template>
  <div class="idp-modal-backdrop" role="presentation" @click.self="emitClose">
    <section class="idp-modal client-form-modal" role="dialog" aria-modal="true" aria-labelledby="idp-form-title">
      <header class="idp-modal-head">
        <div>
          <span class="idp-kicker">{{ isEdit ? 'EDIT CLIENT' : 'NEW CLIENT' }}</span>
          <h2 id="idp-form-title">{{ isEdit ? '编辑接入应用' : '新增接入应用' }}</h2>
        </div>
        <button class="idp-icon-btn" type="button" aria-label="关闭" :disabled="saving" @click="emitClose">
          <i class="fas fa-xmark"></i>
        </button>
      </header>

      <form class="idp-form" @submit.prevent="submit">
        <div class="idp-modal-body">
          <div class="idp-form-grid">
            <label class="idp-field full">
              <span>应用名称</span>
              <input v-model="clientName" type="text" maxlength="200" placeholder="例如：EdgeSonic / 某小站" required />
              <small>显示在管理面板和授权页，方便识别下游应用。</small>
            </label>

            <label class="idp-field full">
              <span>回调地址（Redirect URI）</span>
              <textarea
                v-model="redirectUrisText"
                rows="3"
                spellcheck="false"
                placeholder="https://app.example.com/api/auth/oidc/callback"
              ></textarea>
              <small>每行一个；必须使用 HTTPS（localhost 可用 HTTP）。授权时精确匹配，不支持通配符。</small>
            </label>

            <label class="idp-field full">
              <span>退出后回调地址（Post Logout Redirect URI）</span>
              <textarea
                v-model="postLogoutUrisText"
                rows="2"
                spellcheck="false"
                placeholder="https://app.example.com/"
              ></textarea>
              <small>可选。应用发起 RP-Initiated Logout 时允许返回的地址。</small>
            </label>

            <label class="idp-field">
              <span>客户端认证方式</span>
              <select v-model="authMethod" :disabled="isEdit || saving">
                <option v-for="option in AUTH_METHOD_OPTIONS" :key="option.value" :value="option.value">
                  {{ option.label }}
                </option>
              </select>
              <small>{{ authMethodHint }}</small>
            </label>

            <div class="idp-field">
              <span>生成凭据</span>
              <div class="idp-readonly-value">
                <template v-if="isEdit">保持现有密钥，可在列表页轮换</template>
                <template v-else-if="isConfidential">创建后生成 Client Secret（仅显示一次）</template>
                <template v-else>无需 Client Secret</template>
              </div>
              <small v-if="isEdit">认证方式创建后不可修改；需要更换请删除后重建。</small>
            </div>
          </div>

          <label v-if="isPrivateKeyJwt" class="idp-field">
            <span>客户端公钥 JWKS</span>
            <textarea
              v-model="jwksText"
              rows="6"
              spellcheck="false"
              placeholder='{"keys":[{"kty":"RSA","n":"...","e":"AQAB","alg":"RS256","use":"sig"}]}'
            ></textarea>
            <small>Private Key JWT 需要公钥 JWKS；请勿粘贴包含私钥 d 字段的 JWK。</small>
          </label>

          <fieldset class="idp-fieldset">
            <legend>允许的 Scope</legend>
            <label class="idp-check">
              <input type="checkbox" checked disabled />
              <span><code>openid</code> 基础身份标识（必须）</span>
            </label>
            <label v-for="option in selectableScopes" :key="option.value" class="idp-check">
              <input v-model="selectedScopes" type="checkbox" :value="option.value" />
              <span><code>{{ option.label }}</code> {{ option.desc }}</span>
            </label>
          </fieldset>

          <details class="idp-advanced">
            <summary>高级选项</summary>
            <div class="idp-advanced-body">
              <fieldset class="idp-fieldset">
                <legend>允许的授权流程</legend>
                <label v-for="option in GRANT_TYPE_OPTIONS" :key="option.value" class="idp-check">
                  <input v-model="selectedGrants" type="checkbox" :value="option.value" />
                  <span><code>{{ option.label }}</code> {{ option.desc }}</span>
                </label>
                <small>普通网站登录至少保留「授权码」；需要续期时保留「刷新令牌」。</small>
              </fieldset>

              <label class="idp-check idp-check-block">
                <input v-model="requireSignedRequest" type="checkbox" />
                <span>要求签名请求对象（JAR）</span>
              </label>
              <small>只在下游应用会发送经过签名的 request 对象时开启。</small>
            </div>
          </details>

          <p v-if="displayError" class="idp-form-error" role="alert">{{ displayError }}</p>
          <p v-if="!isEdit && isConfidential" class="idp-small-note">
            <i class="fas fa-circle-info"></i>
            创建后会显示 Client ID 和 Client Secret；Client Secret 只显示一次。
          </p>
        </div>

        <footer class="idp-modal-foot">
          <button class="idp-btn ghost" type="button" :disabled="saving" @click="emitClose">取消</button>
          <button class="idp-btn primary" type="submit" :disabled="saving">
            <i v-if="saving" class="fas fa-spinner fa-spin"></i>
            {{ saving ? '保存中…' : (isEdit ? '保存修改' : '创建客户端') }}
          </button>
        </footer>
      </form>
    </section>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue';
import {
  AUTH_METHOD_OPTIONS,
  GRANT_TYPE_OPTIONS,
  SCOPE_OPTIONS,
} from '../constants.js';

const props = defineProps({
  client: { type: Object, default: null },
  availableScopes: { type: Array, default: () => [] },
  saving: { type: Boolean, default: false },
  serverError: { type: String, default: '' },
});
const emit = defineEmits(['submit', 'close']);

const source = props.client;
const isEdit = computed(() => Boolean(source?.client_id));
const sourceScopes = String(source?.scope || '').split(/\s+/).filter(Boolean);
const sourceGrants = Array.isArray(source?.grant_types) && source.grant_types.length
  ? [...source.grant_types]
  : ['authorization_code', 'refresh_token'];

const availableScopeSet = new Set(
  props.availableScopes?.length ? props.availableScopes : SCOPE_OPTIONS.map((option) => option.value),
);
const selectableScopes = SCOPE_OPTIONS.filter((option) => option.value !== 'openid' && availableScopeSet.has(option.value));

const clientName = ref(source?.client_name || '');
const redirectUrisText = ref((source?.redirect_uris || []).join('\n'));
const postLogoutUrisText = ref((source?.post_logout_redirect_uris || []).join('\n'));
const authMethod = ref(source?.token_endpoint_auth_method || 'client_secret_basic');
const selectedScopes = ref(
  sourceScopes.length
    ? selectableScopes.map((option) => option.value).filter((value) => sourceScopes.includes(value))
    : selectableScopes.map((option) => option.value),
);
const selectedGrants = ref(sourceGrants.filter((value) => GRANT_TYPE_OPTIONS.some((option) => option.value === value)));
const requireSignedRequest = ref(Boolean(source?.require_signed_request_object));
const jwksText = ref(source?.jwks ? JSON.stringify(source.jwks, null, 2) : '');
const localError = ref('');

const isConfidential = computed(() => ['client_secret_basic', 'client_secret_post'].includes(authMethod.value));
const isPrivateKeyJwt = computed(() => authMethod.value === 'private_key_jwt');
const authMethodHint = computed(() => AUTH_METHOD_OPTIONS.find((option) => option.value === authMethod.value)?.desc || '');
const displayError = computed(() => localError.value || props.serverError);

function parseLines(value) {
  return String(value || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function emitClose() {
  if (!props.saving) emit('close');
}

function submit() {
  localError.value = '';
  const name = clientName.value.trim();
  const redirectUris = parseLines(redirectUrisText.value);
  const postLogoutUris = parseLines(postLogoutUrisText.value);
  const grants = selectedGrants.value.filter((value) => GRANT_TYPE_OPTIONS.some((option) => option.value === value));

  if (!name) {
    localError.value = '请填写应用名称';
    return;
  }
  if (!redirectUris.length) {
    localError.value = '至少填写一个回调地址';
    return;
  }
  if (!grants.length) {
    localError.value = '至少选择一种授权流程';
    return;
  }

  let jwks;
  if (isPrivateKeyJwt.value) {
    if (!jwksText.value.trim()) {
      localError.value = 'Private Key JWT 需要填写 JWKS';
      return;
    }
    try {
      jwks = JSON.parse(jwksText.value);
      if (!jwks || typeof jwks !== 'object' || Array.isArray(jwks)) throw new Error();
    } catch {
      localError.value = 'JWKS 不是有效的 JSON 对象';
      return;
    }
  }

  const payload = {
    client_name: name,
    redirect_uris: redirectUris,
    post_logout_redirect_uris: postLogoutUris,
    token_endpoint_auth_method: authMethod.value,
    scope: ['openid', ...selectedScopes.value].join(' '),
    grant_types: grants,
    require_signed_request_object: requireSignedRequest.value,
  };
  if (jwks) payload.jwks = jwks;
  emit('submit', payload);
}
</script>
