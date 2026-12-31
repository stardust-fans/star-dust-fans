import { describe, it, expect } from 'vitest';
import {
    NEW_YEAR_GREETING,
    getNewYearSeason,
    isNewYearSeason,
    parseNewYearPreference,
} from '../src/public/lib/newYear.js';

describe('New Year season helpers', () => {
    it('uses the UTC+8 boundary for New Year greetings', () => {
        expect(NEW_YEAR_GREETING).toBe('新年快乐');
        expect(getNewYearSeason(new Date('2026-12-31T23:59:59.999+08:00'))).toEqual({
            active: false,
            year: 2026,
        });
        expect(getNewYearSeason(new Date('2026-12-31T16:00:00.000Z'))).toEqual({
            active: true,
            year: 2027,
        });
        expect(getNewYearSeason(new Date('2027-01-01T00:00:00.000+08:00'))).toEqual({
            active: true,
            year: 2027,
        });
        expect(isNewYearSeason(new Date('2026-12-31T15:59:59.999Z'))).toBe(false);
        expect(isNewYearSeason(new Date('2026-12-31T16:00:00.000Z'))).toBe(true);
    });

    it('ends globally at March 1 00:00 China Standard Time', () => {
        expect(getNewYearSeason(new Date('2027-02-28T23:59:59.999+08:00'))).toEqual({
            active: true,
            year: 2027,
        });
        expect(getNewYearSeason(new Date('2027-03-01T00:00:00.000+08:00'))).toEqual({
            active: false,
            year: 2027,
        });
        expect(isNewYearSeason(new Date('2027-02-28T16:00:00.000Z'))).toBe(false);
        expect(isNewYearSeason(new Date('2027-03-01T12:00:00.000+08:00'))).toBe(false);
    });

    it('handles leap years and the turn of the year', () => {
        expect(getNewYearSeason(new Date('2028-02-29T23:59:59.999+08:00'))).toEqual({
            active: true,
            year: 2028,
        });
        expect(getNewYearSeason(new Date('2028-03-01T00:00:00.000+08:00'))).toEqual({
            active: false,
            year: 2028,
        });
        expect(getNewYearSeason(new Date('2026-12-31T23:59:59.999+08:00')).active).toBe(false);
        expect(getNewYearSeason(new Date('2027-01-01T00:00:00.000+08:00')).year).toBe(2027);
    });

    it('rejects invalid dates and handles timestamps/date-like values', () => {
        expect(getNewYearSeason(new Date('invalid'))).toEqual({ active: false, year: null });
        expect(getNewYearSeason(Infinity)).toEqual({ active: false, year: null });
        expect(getNewYearSeason('not-a-date')).toEqual({ active: false, year: null });

        const newYearEveInstant = Date.parse('2026-12-31T16:00:00.000Z');
        expect(getNewYearSeason(newYearEveInstant)).toEqual({ active: true, year: 2027 });
        expect(getNewYearSeason(new Date(newYearEveInstant))).toEqual({ active: true, year: 2027 });
    });
});

describe('New Year preference parsing', () => {
    it('defaults on and only turns off when explicitly saved as off', () => {
        expect(parseNewYearPreference(null)).toBe(true);
        expect(parseNewYearPreference(undefined)).toBe(true);
        expect(parseNewYearPreference('off')).toBe(false);
        expect(parseNewYearPreference('on')).toBe(true);
        expect(parseNewYearPreference('')).toBe(true);
    });
});
