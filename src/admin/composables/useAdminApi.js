import { reauthFetch } from '../../shared/reauthFetch.js';
import { API_BASE } from '../../shared/api.js';
import { adminSite } from '../site.js';
import { useAdminAuth } from './useAdminAuth.js';

// /api/admin/* 请求封装
export function useAdminApi() {
    const { expire } = useAdminAuth();

    async function adminFetch(path, options = {}) {
        const headers = { ...options.headers, 'X-Admin-Site': adminSite.key };
        if (options.body && !headers['Content-Type']) {
            headers['Content-Type'] = 'application/json';
        }

        const res = await reauthFetch(`${API_BASE}${path}`, { ...options, role: 'admin', headers, credentials: 'same-origin' });

        if (res.status === 401) {
            expire();
            throw new Error('登录已过期，请重新登录');
        }

        if (!res.ok) {
            let message = '请求失败';
            try {
                const errData = await res.json();
                if (errData && errData.error) message = errData.error;
            } catch {
                // 响应体不是 JSON，使用默认错误信息
            }
            throw new Error(message);
        }

        if (res.status === 204) return null;
        const text = await res.text();
        return text ? JSON.parse(text) : null;
    }

    return { adminFetch };
}
