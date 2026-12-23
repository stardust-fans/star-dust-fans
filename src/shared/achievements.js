// 徽章成就目录与规则。
//
// 第一版是「可预览的规则系统」：根据用户资料和已公开投稿实时计算点亮状态，
// 不写数据库，也不自动发放通知。
// 默认不展示；在用户页地址后加 ?badges=preview 即可预览。
// 确认规则与视觉后，把 ACHIEVEMENTS_ENABLED 改成 true 即可全站启用。

export const ACHIEVEMENTS_ENABLED = false;

export const ACHIEVEMENT_PREVIEW_PARAM = 'preview';

export const ACHIEVEMENT_CATEGORIES = {
  journey: '足迹',
  profile: '档案',
  creation: '创作',
  market: '集市',
  special: '特别',
};

export const ACHIEVEMENT_TIERS = {
  1: '一星成就',
  2: '二星成就',
  3: '三星成就',
};

// 文案里可以用 {subject}（站点名，如「诗岸」）、{universe}（站点宇宙，如「诗岸宇宙」）
// 两个占位符；站点可以在 sites.js 的 copy.achievements 里覆盖任意一项。
export const ACHIEVEMENT_COPY_DEFAULTS = {
  kicker: 'ACHIEVEMENTS',
  title: '成就徽章',
  previewLabel: '预览',
  previewHint: '成就系统尚未正式启用，当前为预览',
  subtitle: '记录你在{universe}留下的足迹。',
  note: '仅统计当前站点已公开的同人作品与量贩商品；审核中的投稿通过后会重新计算。',
};

const ACHIEVEMENT_TOKEN_PATTERN = /\{(subject|site|universe)\}/g;

export function formatAchievementText(value, tokens = {}) {
  return String(value ?? '').replace(ACHIEVEMENT_TOKEN_PATTERN, (_, key) => {
    if (key === 'site') return tokens.subject ?? '';
    return tokens[key] ?? '';
  });
}

export function resolveAchievementCopy(overrides = {}, fallbackName = '') {
  const source = overrides || {};
  const subject = String(source.subject || fallbackName || '星尘').trim() || '星尘';
  const universe = String(source.universe || `${subject}宇宙`).trim() || `${subject}宇宙`;
  const tokens = { subject, universe };
  const defaults = ACHIEVEMENT_COPY_DEFAULTS;
  return {
    ...source,
    kicker: formatAchievementText(source.kicker || defaults.kicker, tokens),
    title: formatAchievementText(source.title || defaults.title, tokens),
    previewLabel: formatAchievementText(source.previewLabel || defaults.previewLabel, tokens),
    previewHint: formatAchievementText(source.previewHint || defaults.previewHint, tokens),
    subtitle: formatAchievementText(source.subtitle || defaults.subtitle, tokens),
    note: formatAchievementText(source.note || defaults.note, tokens),
    categories: { ...ACHIEVEMENT_CATEGORIES, ...(source.categories || {}) },
    subject,
    universe,
  };
}

const clamp = (value, max) => Math.max(0, Math.min(Number(value) || 0, max));

function daysProgress(stats, target) {
  const days = Math.max(0, Number(stats.registerDays) || 0);
  return {
    current: Math.min(days, target),
    target,
    detail: `${days} / ${target} 天`,
  };
}

function countProgress(count, target, unit) {
  const value = Math.max(0, Number(count) || 0);
  return {
    current: Math.min(value, target),
    target,
    detail: `${value} / ${target} ${unit}`,
  };
}

export const ACHIEVEMENTS = [
  {
    id: 'newcomer',
    name: '{subject}新客',
    category: 'journey',
    tier: 1,
    icon: 'stardust',
    description: '创建账号，成为{universe}的一员。',
    progress: (stats) => ({
      current: stats.accountCreated ? 1 : 0,
      target: 1,
      detail: stats.accountCreated ? '账号已创建' : '尚未创建账号',
    }),
  },
  {
    id: 'seven-day-orbit',
    name: '七日同轨',
    category: 'journey',
    tier: 1,
    icon: 'week',
    description: '与{subject}同行满 7 天。',
    progress: (stats) => daysProgress(stats, 7),
  },
  {
    id: 'one-month-orbit',
    name: '满月星迹',
    category: 'journey',
    tier: 2,
    icon: 'month',
    description: '与{subject}同行满 30 天。',
    progress: (stats) => daysProgress(stats, 30),
  },
  {
    id: 'one-year-orbit',
    name: '周年星辰',
    category: 'journey',
    tier: 3,
    icon: 'year',
    description: '与{subject}同行满 365 天。',
    progress: (stats) => daysProgress(stats, 365),
  },
  {
    id: 'self-introduction',
    name: '自我介绍',
    category: 'profile',
    tier: 1,
    icon: 'profile',
    description: '设置头像和简介，让大家认识你。',
    progress: (stats) => {
      const avatarDone = stats.hasAvatar ? 1 : 0;
      const bioDone = stats.hasBio ? 1 : 0;
      return {
        current: avatarDone + bioDone,
        target: 2,
        detail: `头像 ${avatarDone}/1 · 简介 ${bioDone}/1`,
      };
    },
  },
  {
    id: 'first-fanart',
    name: '初露锋芒',
    category: 'creation',
    tier: 1,
    icon: 'seed',
    description: '发布第 1 件同人作品。',
    progress: (stats) => countProgress(stats.fanartPublished, 1, '件'),
  },
  {
    id: 'fanart-creator',
    name: '同人创作者',
    category: 'creation',
    tier: 2,
    icon: 'brush',
    description: '发布 3 件同人作品。',
    progress: (stats) => countProgress(stats.fanartPublished, 3, '件'),
  },
  {
    id: 'star-artisan',
    name: '{subject}名匠',
    category: 'creation',
    tier: 3,
    icon: 'sparkles',
    description: '发布 8 件同人作品。',
    progress: (stats) => countProgress(stats.fanartPublished, 8, '件'),
  },
  {
    id: 'first-shop',
    name: '初次出摊',
    category: 'market',
    tier: 1,
    icon: 'store',
    description: '上架第 1 件量贩商品。',
    progress: (stats) => countProgress(stats.shopPublished, 1, '件'),
  },
  {
    id: 'market-regular',
    name: '集市常驻',
    category: 'market',
    tier: 2,
    icon: 'bag',
    description: '上架 3 件量贩商品。',
    progress: (stats) => countProgress(stats.shopPublished, 3, '件'),
  },
  {
    id: 'star-stall',
    name: '星光摊主',
    category: 'market',
    tier: 3,
    icon: 'award',
    description: '上架 8 件量贩商品。',
    progress: (stats) => countProgress(stats.shopPublished, 8, '件'),
  },
  {
    id: 'dual-creator',
    name: '双栖创作者',
    category: 'special',
    tier: 3,
    icon: 'dual',
    description: '同时发布 3 件同人作品与 3 件量贩商品。',
    progress: (stats) => {
      const fanart = Math.max(0, Number(stats.fanartPublished) || 0);
      const shop = Math.max(0, Number(stats.shopPublished) || 0);
      return {
        current: Math.min(fanart, shop, 3),
        target: 3,
        detail: `同人 ${clamp(fanart, 3)}/3 · 量贩 ${clamp(shop, 3)}/3`,
      };
    },
  },
];

function parseDate(value) {
  if (
    typeof value === 'number' ||
    (typeof value === 'string' && /^\d+(\.\d+)?$/.test(value))
  ) {
    const numeric = Number(value);
    return new Date(numeric < 1e12 ? numeric * 1000 : numeric);
  }
  const parsed = new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function countRegistrationDays(createdAt) {
  const date = parseDate(createdAt);
  if (!date) return null;
  const diff = Date.now() - date.getTime();
  return Math.max(0, Math.floor(diff / 86400000));
}

// 公开用户接口只返回已公开的投稿，不带 status；个人中心返回全部投稿并带 status。
// 统一规则：有 status 就按公开状态过滤，没给 status 就视为已公开。
function isPublishedFanart(item) {
  if (!item) return false;
  return item.status ? item.status === 'published' : true;
}

function isPublishedShop(item) {
  if (!item) return false;
  return item.status ? item.status === 'waiting' || item.status === 'shipped' : true;
}

export function buildAchievementStats({ profile = {}, fanart = [], shop = [] } = {}) {
  const registerDays = countRegistrationDays(profile?.created_at);
  return {
    accountCreated: Boolean(profile?.id || profile?.username || profile?.created_at),
    registerDays: registerDays ?? 0,
    hasAvatar: Boolean(profile?.avatar_url),
    hasBio: Boolean(String(profile?.bio || '').trim()),
    fanartPublished: (Array.isArray(fanart) ? fanart : []).filter(isPublishedFanart).length,
    shopPublished: (Array.isArray(shop) ? shop : []).filter(isPublishedShop).length,
  };
}

export function evaluateAchievements(stats = {}, copy = {}) {
  const resolvedCopy = resolveAchievementCopy(copy);
  const tokens = { subject: resolvedCopy.subject, universe: resolvedCopy.universe };
  const categories = resolvedCopy.categories || ACHIEVEMENT_CATEGORIES;
  const badgeOverrides = resolvedCopy.badges || {};

  return ACHIEVEMENTS.map((achievement) => {
    const progress = achievement.progress(stats) || { current: 0, target: 1, detail: '' };
    const currentRaw = Math.max(0, Number(progress.current) || 0);
    const target = Math.max(1, Number(progress.target) || 1);
    const current = Math.min(currentRaw, target);
    const badgeOverride = badgeOverrides[achievement.id] || {};
    return {
      ...achievement,
      name: formatAchievementText(badgeOverride.name ?? achievement.name, tokens),
      description: formatAchievementText(
        badgeOverride.description ?? achievement.description,
        tokens,
      ),
      categoryLabel:
        badgeOverride.categoryLabel || categories[achievement.category] || '',
      tierLabel: ACHIEVEMENT_TIERS[achievement.tier] || '',
      current,
      target,
      progressDetail: progress.detail || '',
      percent: Math.min(100, Math.round((current / target) * 100)),
      earned: currentRaw >= target,
    };
  });
}

export function isAchievementsPreview(query) {
  if (!query) return false;
  const raw = Array.isArray(query.badges) ? query.badges[0] : query.badges;
  const value = String(raw ?? '').toLowerCase();
  return value === ACHIEVEMENT_PREVIEW_PARAM || value === '1' || value === 'true';
}

export function shouldShowAchievements(query) {
  return ACHIEVEMENTS_ENABLED || isAchievementsPreview(query);
}
