import { describe, expect, it } from 'vitest';
import {
    getSongThemeAutoGenerationKey,
    isSongThemeGenerationStillCurrent,
    shouldRequestSongThemeAutoGeneration,
} from '@/utils/songThemeAutoGeneration';
import type { SongResult } from '@/types';

// test/unit/theme/songThemeAutoGeneration.test.ts
// Verifies the pure guards used before cover-derived song-theme generation requests.

const song = {
    id: 101,
    name: 'Test Song',
} as SongResult;

describe('songThemeAutoGeneration', () => {
    it('keeps the same generation key across repeated song object instances', () => {
        expect(getSongThemeAutoGenerationKey(song)).toBe('online:netease:101');
        expect(getSongThemeAutoGenerationKey({ ...song } as SongResult)).toBe('online:netease:101');
        expect(getSongThemeAutoGenerationKey(null)).toBeNull();
    });

    it('generates from the cover without needing lyrics', () => {
        expect(shouldRequestSongThemeAutoGeneration({
            enabled: true,
            currentSong: song,
            hasAttempted: false,
            hasCachedTheme: false,
        })).toBe(true);
    });

    it('skips when disabled, already cached, already attempted, or no song', () => {
        const base = { currentSong: song, hasAttempted: false, hasCachedTheme: false };
        expect(shouldRequestSongThemeAutoGeneration({ ...base, enabled: false })).toBe(false);
        expect(shouldRequestSongThemeAutoGeneration({ ...base, enabled: true, hasCachedTheme: true })).toBe(false);
        expect(shouldRequestSongThemeAutoGeneration({ ...base, enabled: true, hasAttempted: true })).toBe(false);
        expect(shouldRequestSongThemeAutoGeneration({ ...base, enabled: true, currentSong: null })).toBe(false);
    });

    it('detects stale generation results', () => {
        expect(isSongThemeGenerationStillCurrent({
            latestSongKey: '202',
            targetSongKey: '101',
            enabled: true,
        })).toBe(false);
        expect(isSongThemeGenerationStillCurrent({
            latestSongKey: '101',
            targetSongKey: '101',
            enabled: false,
        })).toBe(false);
        expect(isSongThemeGenerationStillCurrent({
            latestSongKey: '101',
            targetSongKey: '101',
            enabled: true,
        })).toBe(true);
    });
});
