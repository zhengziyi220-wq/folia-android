import React, { useEffect, useMemo, useRef, useState } from 'react';
import { WholeWord } from 'lucide-react';
import type { LyricData, StatusMessage, Theme } from '../../../types';
import type { LyricSegmentationRecord, LyricSegmentationSource } from '../../../types/lyricSegmentation';
import {
    SegmentationImportError,
    buildSegmentationExportText,
    countAppliedSegmentationLines,
    parseSegmentationImport,
} from '../../../utils/lyrics/lyricSegmentationRecord';
import { copyText } from '../../../utils/system/clipboard';
import LyricSegmentationActionBar from './LyricSegmentationActionBar';
import { registerLyricSegmentationHandle } from './lyricSegmentationSurface';
import type { LyricSegmentationAction } from '../lyricSegmentationQuery';
import LyricSegmentationLineList from './LyricSegmentationLineList';

// src/components/command-palette/surfaces/LyricSegmentationSurfaceView.tsx
// The lyric segmentation editor: paste a segmentation result to import it by hand, copy the
// current split, or reset to the default split (icu-folia, see utils/lyrics/icuFolia; plain
// Intl.Segmenter until its engines have loaded).
//
// Height is CSS-resolved throughout: the palette body is a fixed box and nothing here measures it.

type LyricSegmentationSurfaceViewProps = {
    isDaylight: boolean;
    theme: Theme;
    t: (key: string, fallback?: string) => string;
    lyrics: LyricData | null;
    setStatusMsg: React.Dispatch<React.SetStateAction<StatusMessage | null>>;
    record: LyricSegmentationRecord | null;
    onSave: (lines: Record<string, string[]>, source: LyricSegmentationSource) => Promise<void>;
    onReset: () => Promise<void>;
    /** The flag the user is part-way through typing, so the matching button can be highlighted. */
    pendingAction?: LyricSegmentationAction | null;
    refocusInput?: () => void;
};

/** Lines that carry text. Blank lines are skipped so they cannot shift the row mapping. */
const readSegmentableLines = (lyrics: LyricData) => lyrics.lines.filter(line => Boolean(line.fullText));

const LyricSegmentationSurfaceView: React.FC<LyricSegmentationSurfaceViewProps> = ({
    isDaylight,
    theme,
    t,
    lyrics,
    setStatusMsg,
    record,
    onSave,
    onReset,
    pendingAction,
}) => {
    const [isImporting, setIsImporting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const isMountedRef = useRef(true);
    useEffect(() => {
        isMountedRef.current = true;
        return () => {
            isMountedRef.current = false;
        };
    }, []);

    const segmentableLines = useMemo(() => (lyrics ? readSegmentableLines(lyrics) : []), [lyrics]);
    const appliedCount = countAppliedSegmentationLines(lyrics, record);

    const copySegmentation = async () => {
        if (!lyrics) return;
        try {
            await copyText(buildSegmentationExportText(lyrics));
            setStatusMsg({ type: 'success', text: t('lyricSegmentation.currentCopied', 'Current segmentation copied') });
        } catch {
            setError(t('lyricSegmentation.copyFailed', 'Could not write to the clipboard'));
        }
    };

    const runImport = async (text: string) => {
        if (!lyrics) return;
        setError(null);
        setIsImporting(true);
        try {
            const { lines } = parseSegmentationImport(text, lyrics);
            await onSave(lines, 'manual');
        } catch (importError) {
            if (!isMountedRef.current) return;
            setError(importError instanceof SegmentationImportError
                ? t(
                    `lyricSegmentation.importError.${importError.message}`,
                    importError.row ? `Line ${importError.row} does not match the lyrics` : 'Could not read that segmentation',
                ).replace('{{row}}', String(importError.row ?? ''))
                : String(importError));
        } finally {
            if (isMountedRef.current) setIsImporting(false);
        }
    };

    // One implementation behind both the button here and the palette input's flag/paste. Kept in
    // a ref so a re-render never leaves a stale closure registered.
    const handleRef = useRef({ copySegmentation, importText: runImport });
    handleRef.current = { copySegmentation, importText: runImport };
    const hasSegmentableLyrics = segmentableLines.length > 0;
    useEffect(() => {
        // Before lyrics arrive, leave paste events to the input so their content is not swallowed.
        if (!hasSegmentableLyrics) return;
        return registerLyricSegmentationHandle({
            copySegmentation: () => { void handleRef.current.copySegmentation(); },
            importText: (text: string) => { void handleRef.current.importText(text); },
        });
    }, [hasSegmentableLyrics]);

    // All hooks also run in the empty state: lyrics can arrive after this surface mounts.
    if (!lyrics || segmentableLines.length === 0) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-2 opacity-50">
                <WholeWord size={26} />
                <div className="text-sm">{t('lyricSegmentation.noLyrics', 'No lyrics to segment')}</div>
            </div>
        );
    }

    const statusText = record
        ? `${t(
            record.source === 'ai' ? 'lyricSegmentation.sourceAi' : 'lyricSegmentation.sourceManual',
            record.source === 'ai' ? 'AI' : 'Manual',
        )} · ${t('lyricSegmentation.appliedCount', '{{count}} lines').replace('{{count}}', String(appliedCount))}`
        : t('lyricSegmentation.statusDefault', 'Default segmentation');

    return (
        <div className="flex h-full min-h-0 flex-col gap-2">
            <LyricSegmentationActionBar
                isDaylight={isDaylight}
                t={t}
                statusText={statusText}
                isImporting={isImporting}
                hasRecord={Boolean(record)}
                pendingAction={pendingAction ?? null}
                onCopyCurrent={() => { void copySegmentation(); }}
                onReset={() => { setError(null); void onReset(); }}
            />

            {error && (
                <div role="alert" className="shrink-0 rounded-lg bg-red-500/15 px-2 py-1.5 text-[11px] text-red-400">{error}</div>
            )}

            {/* The one scroll region. Its height comes from flex against the palette's fixed body,
                so nothing here has to be measured. */}
            <div className="min-h-0 flex-1 overflow-y-auto">
                <LyricSegmentationLineList
                    isDaylight={isDaylight}
                    accentColor={theme.accentColor}
                    lyrics={lyrics}
                    record={record}
                />
            </div>
        </div>
    );
};

export default LyricSegmentationSurfaceView;
