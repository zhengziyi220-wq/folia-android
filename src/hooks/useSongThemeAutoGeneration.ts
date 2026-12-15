import { useEffect, useRef } from 'react';
import type { GenerateSongThemeOptions, GenerateSongThemeResult } from './useThemeController';
import type { SongResult } from '../types';
import { getCachedThemeStateForSong } from '../services/themeCache';
import {
    getSongThemeAutoGenerationKey,
    isSongThemeGenerationStillCurrent,
    shouldRequestSongThemeAutoGeneration,
} from '../utils/songThemeAutoGeneration';
import { usePlaybackStore } from '../stores/usePlaybackStore';

// src/hooks/useSongThemeAutoGeneration.ts
// Coordinates delayed cover-derived song-theme generation for the real current playback song.

type GenerateSongTheme = (
    currentSong: SongResult | null,
    options?: GenerateSongThemeOptions,
) => Promise<GenerateSongThemeResult>;

type UseSongThemeAutoGenerationParams = {
    enabled: boolean;
    generateSongTheme: GenerateSongTheme;
};

const AUTO_GENERATE_DELAY_MS = 650;

export function useSongThemeAutoGeneration({
    enabled,
    generateSongTheme,
}: UseSongThemeAutoGenerationParams) {
    const currentSong = usePlaybackStore(state => state.currentSong);

    const latestSongKeyRef = useRef<string | null>(null);
    const latestEnabledRef = useRef(enabled);
    const latestSongRef = useRef(currentSong);
    const attemptedSongKeysRef = useRef(new Set<string>());
    const generateSongThemeRef = useRef(generateSongTheme);
    const songKey = getSongThemeAutoGenerationKey(currentSong);

    useEffect(() => {
        generateSongThemeRef.current = generateSongTheme;
    }, [generateSongTheme]);

    useEffect(() => {
        latestSongRef.current = currentSong;
    }, [currentSong]);

    useEffect(() => {
        latestEnabledRef.current = enabled;
    }, [enabled]);

    useEffect(() => {
        latestSongKeyRef.current = songKey;
    }, [songKey]);

    useEffect(() => {
        const scheduledSong = latestSongRef.current;
        if (!scheduledSong || !songKey) {
            return;
        }

        if (!shouldRequestSongThemeAutoGeneration({
            enabled,
            currentSong: scheduledSong,
            hasAttempted: attemptedSongKeysRef.current.has(songKey),
            hasCachedTheme: false,
        })) {
            return;
        }

        const targetSongKey = songKey;
        let cancelled = false;
        const timeoutId = window.setTimeout(() => {
            void (async () => {
                if (cancelled || !isSongThemeGenerationStillCurrent({
                    latestSongKey: latestSongKeyRef.current,
                    targetSongKey,
                    enabled: latestEnabledRef.current,
                })) {
                    return;
                }

                const latestSong = latestSongRef.current;
                if (!latestSong) {
                    return;
                }

                const cachedTheme = await getCachedThemeStateForSong(latestSong);
                if (cancelled || !isSongThemeGenerationStillCurrent({
                    latestSongKey: latestSongKeyRef.current,
                    targetSongKey,
                    enabled: latestEnabledRef.current,
                })) {
                    return;
                }
                if (!shouldRequestSongThemeAutoGeneration({
                    enabled: latestEnabledRef.current,
                    currentSong: latestSong,
                    hasAttempted: attemptedSongKeysRef.current.has(targetSongKey),
                    hasCachedTheme: cachedTheme.kind !== 'none',
                })) {
                    attemptedSongKeysRef.current.add(targetSongKey);
                    return;
                }

                attemptedSongKeysRef.current.add(targetSongKey);
                await generateSongThemeRef.current(latestSong, {
                    source: 'auto',
                    shouldApply: () => isSongThemeGenerationStillCurrent({
                        latestSongKey: latestSongKeyRef.current,
                        targetSongKey,
                        enabled: latestEnabledRef.current,
                    }),
                });
            })();
        }, AUTO_GENERATE_DELAY_MS);

        return () => {
            cancelled = true;
            window.clearTimeout(timeoutId);
        };
    }, [enabled, songKey]);
}
