import { computed, ref } from 'vue';
import {
  getNewYearSeason,
  parseNewYearPreference,
  NEW_YEAR_PREFERENCE_KEY,
} from '../lib/newYear.js';

// 用户本地显示偏好：新年灯笼与 Live2D 自动祝福。
// 与动态背景特效分开保存，关闭动态背景时仍可单独保留或关闭新年氛围。
const newYearEffectsEnabled = ref(readPreference());
const newYearSeason = ref(getNewYearSeason());

function readPreference() {
  if (typeof window === 'undefined') return true;
  try {
    return parseNewYearPreference(window.localStorage.getItem(NEW_YEAR_PREFERENCE_KEY));
  } catch {
    return true;
  }
}

function writePreference(value) {
  try {
    window.localStorage.setItem(NEW_YEAR_PREFERENCE_KEY, value ? 'on' : 'off');
  } catch {
    // 隐私模式 / 存储被禁用时仍允许本次会话内切换
  }
}

function setNewYearEffectsEnabled(value) {
  newYearEffectsEnabled.value = Boolean(value);
  writePreference(newYearEffectsEnabled.value);
}

function refreshNewYearSeason() {
  newYearSeason.value = getNewYearSeason();
}

// 页面跨年或跨过 3 月 1 日时无需刷新：每 30 秒校时一次，回到前台时立即校时。
function handleVisibilityChange() {
  if (document.visibilityState === 'visible') refreshNewYearSeason();
}

if (typeof window !== 'undefined') {
  window.setInterval(refreshNewYearSeason, 30_000);
  window.addEventListener('focus', refreshNewYearSeason);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('storage', (event) => {
    if (event.key === NEW_YEAR_PREFERENCE_KEY || event.key === null) {
      newYearEffectsEnabled.value = parseNewYearPreference(event.newValue);
    }
  });
}

const newYearEffectsActive = computed(
  () => newYearSeason.value.active && newYearEffectsEnabled.value
);
const newYearSeasonYear = computed(() =>
  newYearSeason.value.active ? newYearSeason.value.year : null
);

export function useNewYearEffects() {
  return {
    newYearEffectsEnabled,
    newYearEffectsActive,
    newYearSeasonYear,
    setNewYearEffectsEnabled,
    refreshNewYearSeason,
  };
}
