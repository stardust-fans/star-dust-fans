export const API_BASE = '/api';

export async function fetchAPI(endpoint, options = {}) {
    const headers = {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
    };

    let response;
    try {
        response = await fetch(`${API_BASE}${endpoint}`, {
            ...options,
            headers,
        });
    } catch (error) {
        console.error(`请求 ${endpoint} 失败:`, error);
        throw error;
    }

    if (response.status === 401 && /(?:^|;\s*)authToken=/.test(document.cookie)) {
        redirectToFallback('session-expired');
    }

    if (response.status === 403) {
        redirectToFallback('admin-only');
    }

    if (response.status >= 500) {
        redirectToFallback('server-error');
    }

    if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || `HTTP ${response.status}`);
    }

    if (response.status === 204) return null;
    return await response.json();
}

let isRedirecting = false;
function redirectToFallback(reason) {
    if (isRedirecting) return;
    if (window.location.pathname === '/fallback') return;
    isRedirecting = true;
    window.location.href = `/fallback?reason=${reason}`;
}