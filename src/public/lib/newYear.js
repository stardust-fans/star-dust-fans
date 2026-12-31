// 新年活动按中国标准时间（UTC+8）计算：1 月 1 日 00:00 开始，3 月 1 日 00:00 结束。
// 中国不实行夏令时，直接加固定偏移量比依赖浏览器时区更可靠。
export const NEW_YEAR_GREETING = '新年快乐';
export const NEW_YEAR_PREFERENCE_KEY = 'sd-new-year-effects';

const CHINA_STANDARD_TIME_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * 返回指定时刻的新年季状态。
 * active 为 true 表示正处于 1 月 1 日至 2 月底；year 为对应年份（1、2 月属于新的一年）。
 */
export function getNewYearSeason(date = new Date()) {
  const time = date instanceof Date ? date.getTime() : new Date(date).getTime();
  if (!Number.isFinite(time)) return { active: false, year: null };

  const chinaTime = new Date(time + CHINA_STANDARD_TIME_OFFSET_MS);
  return {
    active: chinaTime.getUTCMonth() <= 1,
    year: chinaTime.getUTCFullYear(),
  };
}

export function isNewYearSeason(date = new Date()) {
  return getNewYearSeason(date).active;
}

// 仅有明确保存为 off 时才关闭；没有保存或存储异常时默认开启。
export function parseNewYearPreference(stored) {
  return stored === null || stored === undefined ? true : stored !== 'off';
}
