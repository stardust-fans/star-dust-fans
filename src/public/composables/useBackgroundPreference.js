import { ref } from 'vue';

// 用户本地显示偏好：动态背景特效（星空 / 粒子 / 雪花）。
// 这是纯浏览器端开关，不改站点配置，也不需要服务端接口。
const STORAGE_KEY = 'sd-background-effects';
const backgroundEnabled = ref(readPreference());

function readPreference() {
  if (typeof window === 'undefined') return true;
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored === null ? true : stored !== 'off';
  } catch {
    return true;
  }
}

function writePreference(value) {
  try {
    window.localStorage.setItem(STORAGE_KEY, value ? 'on' : 'off');
  } catch {
    // 隐私模式 / 存储被禁用时仍允许本次会话内切换
  }
}

function setBackgroundEnabled(value) {
  backgroundEnabled.value = Boolean(value);
  writePreference(backgroundEnabled.value);
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY) return;
    backgroundEnabled.value = event.newValue !== 'off';
  });
}

export function useBackgroundPreference() {
  return { backgroundEnabled, setBackgroundEnabled };
}
