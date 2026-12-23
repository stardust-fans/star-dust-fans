import { describe, it, expect } from 'vitest';
import { siteCopy } from '../src/shared/sites.js';
import {
    buildAchievementStats,
    evaluateAchievements,
    resolveAchievementCopy,
} from '../src/shared/achievements.js';

const baseStats = {
    accountCreated: true,
    registerDays: 10,
    fanartPublished: 2,
    shopPublished: 0,
    hasAvatar: true,
    hasBio: false,
};

describe('achievement rules', () => {
    it('counts only public submissions on the personal page', () => {
        const stats = buildAchievementStats({
            profile: { id: 1 },
            fanart: [{ status: 'published' }, { status: 'pending' }, { status: 'rejected' }],
            shop: [{ status: 'waiting' }, { status: 'rejected' }],
        });
        expect(stats.fanartPublished).toBe(1);
        expect(stats.shopPublished).toBe(1);
    });

    it('treats status-less public API items as public', () => {
        const stats = buildAchievementStats({
            profile: { id: 1 },
            fanart: [{ id: 1 }],
            shop: [{ id: 1 }],
        });
        expect(stats.fanartPublished).toBe(1);
        expect(stats.shopPublished).toBe(1);
    });

    it('uses the current site copy in badge names and descriptions', () => {
        const copy = resolveAchievementCopy(siteCopy('shian').achievements, '诗岸');
        const badges = evaluateAchievements(baseStats, copy);
        const find = (id) => badges.find((badge) => badge.id === id);

        expect(find('newcomer').name).toBe('诗岸新客');
        expect(find('newcomer').description).toBe('创建账号，成为诗岸宇宙的一员。');
        expect(find('seven-day-orbit').description).toBe('与诗岸同行满 7 天。');
        expect(find('star-artisan').name).toBe('诗岸名匠');
        expect(find('newcomer').earned).toBe(true);
        expect(find('self-introduction').earned).toBe(false);
    });

    it('supports per-site badge name overrides', () => {
        const copy = resolveAchievementCopy({
            subject: '诗岸',
            universe: '诗岸宇宙',
            badges: { newcomer: { name: '山山来客' } },
        });
        const badges = evaluateAchievements(baseStats, copy);
        expect(badges.find((badge) => badge.id === 'newcomer').name).toBe('山山来客');
    });
});
