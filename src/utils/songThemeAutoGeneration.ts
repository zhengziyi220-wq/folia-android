import type { SongResult } from '../types';
import { getPlaybackSongKey } from './appPlaybackGuards';

// src/utils/songThemeAutoGeneration.ts
// Pure guards for deciding whether playback should auto-generate a song theme from its cover.

export type SongThemeAutoGenerationDecisionInput = {
    enabled: boolean;
    currentSong: SongResult | null;
    hasAttempted: boolean;
    hasCachedTheme: boolean;
};

export const getSongThemeAutoGenerationKey = (song: SongResult | null) => (
    song ? getPlaybackSongKey(song) : null
);

export const isSongThemeGenerationStillCurrent = ({
    latestSongKey,
    targetSongKey,
    enabled,
}: {
    latestSongKey: string | null;
    targetSongKey: string;
    enabled: boolean;
}) => latestSongKey === targetSongKey && enabled;

export const shouldRequestSongThemeAutoGeneration = ({
    enabled,
    currentSong,
    hasAttempted,
    hasCachedTheme,
}: SongThemeAutoGenerationDecisionInput) => {
    if (!enabled || !currentSong || hasAttempted || hasCachedTheme) {
        return false;
    }

    // Cover-derived themes read the artwork, not the lyrics, so no lyric prompt source is needed.
    return true;
};
