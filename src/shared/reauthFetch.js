import { createApp, h, reactive } from 'vue';

let active = false;

export async function reauthFetch(url, { action, detail, role = 'user', ...options } = {}) {
  if (!action) return fetch(url, options);
  const previousURL = location.href;
  if (new URL(url, previousURL).origin !== location.origin) throw new Error('验证请求来源无效');
  const response = await fetch(`/api/${role}/auth/reauth`, {
    headers: options.headers, cache: 'no-store', redirect: 'error',
  });
  if (!response.ok) return response;
  const challenge = await response.json();
  if (!['totp', 'password'].includes(challenge.method)) throw new Error('无法获取验证方式');
  const { default: ReauthDialog } = await import('./ReauthDialog.vue');
  if (active || previousURL !== location.href) throw new DOMException('已取消操作', 'AbortError');

  const payload = options.body ? JSON.parse(options.body) : {};
  const headers = new Headers(options.headers);
  headers.set('Content-Type', 'application/json');
  const state = reactive({ method: challenge.method, busy: false, error: '' });
  active = true;
  return new Promise((resolve, reject) => {
    const app = createApp({
      render: () => h(ReauthDialog, {
        ...state, action, detail, role, username: challenge.username, onCancel: cancel, onSubmit: submit,
      }),
    });

    function close() {
      window.removeEventListener('popstate', cancel);
      window.removeEventListener('pagehide', cancel);
      app.unmount();
      active = false;
    }

    function cancel() {
      if (state.busy) return;
      close();
      reject(new DOMException('已取消操作', 'AbortError'));
    }

    async function submit(value) {
      if (state.busy) return;
      if (previousURL !== location.href) return cancel();
      state.busy = true;
      state.error = '';
      try {
        const reauth = state.method === 'totp' ? { code: value } : { password: value };
        const result = await fetch(url, {
          ...options, headers, body: JSON.stringify({ ...payload, reauth }), redirect: 'error',
        });
        if (result.status === 403) {
          const error = await result.clone().json().catch(() => null);
          if (error?.code === 'reauth_failed') {
            state.method = error.method;
            state.error = error.error;
            state.busy = false;
            return;
          }
        }
        close();
        resolve(result);
      } catch (error) {
        close();
        reject(error);
      }
    }

    app.config.idPrefix = 'reauth';
    app.mount(document.createElement('div'));
    window.addEventListener('popstate', cancel);
    window.addEventListener('pagehide', cancel);
  });
}
