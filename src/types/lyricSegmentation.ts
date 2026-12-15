// src/types/lyricSegmentation.ts
// Cross-layer contract for the per-song word segmentation a user saves for their lyrics.
//
// Lives in types/ rather than next to the service because three layers read it: the service that
// persists it, the util that bakes it onto Line objects, and the command surface that edits it.

/** How a saved segmentation was produced ('ai' only on records saved before AI removal). */
export type LyricSegmentationSource = 'ai' | 'manual';

export interface LyricSegmentationRecord {
    version: 1;
    /** Provider-prefixed playback key from getPlaybackSongKey, not the raw song id. */
    songKey: string;
    updatedAt: number;
    source: LyricSegmentationSource;
    /**
     * Line key -> word boundaries for that line. Each boundary array joins back to the line's
     * fullText exactly; a line whose key is absent keeps the default split (icu-folia).
     */
    lines: Record<string, string[]>;
}

export const LYRIC_SEGMENTATION_RECORD_VERSION = 1;
