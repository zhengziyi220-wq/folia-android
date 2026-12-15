import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import type { DualTheme, SongResult, Theme } from '../../types';
import type { ThemeCacheSongKey } from '../../services/themeCache';
import { FALLBACK_AI_DUAL_THEME, sanitizeDualTheme } from '../../services/themeSanitizer';
import { BASE_DUAL_THEME } from '../../services/baseThemes';
import { useThemeQuickEditorStore, type ThemeQuickEditorKind } from '../../stores/useThemeQuickEditorStore';
import { Button, CopyButton } from '../modal/settings/kit';
import { ThemeColorPickerCard, ThemeColorWells, ThemeModeSwitch } from '../modal/theme-park/ThemeColorParts';
import ThemeNameField from '../modal/theme-park/ThemeNameField';
import { SAMPLE_COLOR_MOTION_CLASS, ThemeSampleButton, ThemeSampleCard, themeSampleVars } from '../modal/theme-park/ThemeSample';
import { isThemeNameValid, type EditableColorKey, type EditableMode } from '../modal/theme-park/themeParkDraft';
import { useThemeRecommendedColors } from '../modal/theme-park/useThemeRecommendedColors';
import { Sheet, SheetButton } from '../shared/Sheet';
import { useColorPreviewThrottle } from '../shared/useColorPreviewThrottle';
import { VIS_PLAYGROUND_PREVIEW_LINES } from '../visualizer/PreviewPlaceholder';

// src/components/panelTab/ThemeQuickEditor.tsx
// The quick theme editor, opened from the control panel's theme row: a dialog with a sample strip,
// the light and dark sides, the four colours and one picker, and the name of the side being edited.
// It is the colour tab of Theme Park made small, built from the same parts.

/** The line the sample strip shows: the lyric sample's line in Latin letters, with its translation. */
const SAMPLE_LINE = VIS_PLAYGROUND_PREVIEW_LINES[1];
/** How many of its words are drawn as sung already; the next one is the word being sung. */
const SAMPLE_SUNG_WORDS = 2;

/** The theme at work, small: a lyric line, a now-playing card and a button. */
const ThemeQuickSample: React.FC<{ theme: Theme }> = ({ theme }) => (
    <div
        aria-hidden
        className={`${SAMPLE_COLOR_MOTION_CLASS} relative flex h-[104px] items-center gap-4 overflow-hidden rounded-xl bg-[var(--ts-bg)] px-5 shadow-[0_0_0_1px_var(--st-line)]`}
        style={themeSampleVars(theme)}
    >
        {/* A glow of the secondary colour behind the line, as the lyric backgrounds have. */}
        <span className={`${SAMPLE_COLOR_MOTION_CLASS} pointer-events-none absolute inset-0 bg-[var(--ts-muted)] opacity-[0.28] [mask-image:radial-gradient(60%_75%_at_50%_46%,#000,transparent)]`} />
        <div className="relative min-w-0 flex-1">
            <p className={`${SAMPLE_COLOR_MOTION_CLASS} truncate text-xl font-semibold leading-7 text-[color:var(--ts-fg)]`}>
                {(SAMPLE_LINE.words ?? []).map((word, index) => (
                    <span
                        key={index}
                        className={index < SAMPLE_SUNG_WORDS ? 'opacity-[0.42]' : index === SAMPLE_SUNG_WORDS ? `${SAMPLE_COLOR_MOTION_CLASS} text-[color:var(--ts-accent)]` : undefined}
                    >
                        {word.text}{' '}
                    </span>
                ))}
            </p>
            <p className={`${SAMPLE_COLOR_MOTION_CLASS} mt-1 truncate text-xs leading-[18px] text-[color:var(--ts-muted)]`}>{SAMPLE_LINE.translation}</p>
        </div>
        <ThemeSampleCard />
        <ThemeSampleButton />
    </div>
);

type ThemeQuickEditorProps = {
    isOpen: boolean;
    kind: ThemeQuickEditorKind;
    initialTheme: DualTheme;
    coverUrl: string | null;
    isDaylight: boolean;
    onClose: () => void;
    onSave: (theme: DualTheme) => void;
};

const ThemeQuickEditor: React.FC<ThemeQuickEditorProps> = ({
    isOpen,
    kind,
    initialTheme,
    coverUrl,
    isDaylight,
    onClose,
    onSave,
}) => {
    const { t } = useTranslation();
    const normalizedInitialTheme = useMemo(() => sanitizeDualTheme(initialTheme), [initialTheme]);
    const [draftTheme, setDraftTheme] = useState<DualTheme>(() => normalizedInitialTheme);
    const [mode, setMode] = useState<EditableMode>(() => (isDaylight ? 'light' : 'dark'));
    const [activeKey, setActiveKey] = useState<EditableColorKey>('accentColor');
    const [themeNames, setThemeNames] = useState(() => ({
        light: normalizedInitialTheme.light.name || '',
        dark: normalizedInitialTheme.dark.name || '',
    }));

    useEffect(() => {
        setDraftTheme(normalizedInitialTheme);
        setThemeNames({
            light: normalizedInitialTheme.light.name || '',
            dark: normalizedInitialTheme.dark.name || '',
        });
        setMode(isDaylight ? 'light' : 'dark');
        setActiveKey('accentColor');
    }, [isDaylight, normalizedInitialTheme]);

    // 组件内调色板产生的必定是合法 Hex，直接跳过 sanitizeDualTheme 以节约性能
    const activeTheme = draftTheme[mode];
    const recommendedColors = useThemeRecommendedColors(normalizedInitialTheme, coverUrl);

    const writeColor = (color: string) => {
        setDraftTheme(previous => ({
            ...previous,
            [mode]: {
                ...previous[mode],
                [activeKey]: color,
            },
        }));
    };
    // A drag writes at the pace of the app's colour previews; a choice writes at once, after what
    // the drag still held back.
    const { previewColor, flushColor } = useColorPreviewThrottle(writeColor);
    const chooseColor = (color: string) => {
        flushColor();
        writeColor(color);
    };

    // Returns a safe, named dual theme for saving or copying.
    const buildFinalTheme = () => sanitizeDualTheme({
        ...draftTheme,
        light: { ...draftTheme.light, name: themeNames.light.trim() },
        dark: { ...draftTheme.dark, name: themeNames.dark.trim() },
    }, normalizedInitialTheme);

    const isNameValid = isThemeNameValid(themeNames.light) && isThemeNameValid(themeNames.dark);

    const handleSave = () => {
        if (!isNameValid) return;
        onSave(buildFinalTheme());
    };

    const handleReset = () => {
        if (kind === 'custom') {
            setDraftTheme(previous => ({
                ...previous,
                light: {
                    ...previous.light,
                    backgroundColor: BASE_DUAL_THEME.light.backgroundColor,
                    primaryColor: BASE_DUAL_THEME.light.primaryColor,
                    accentColor: BASE_DUAL_THEME.light.accentColor,
                    secondaryColor: BASE_DUAL_THEME.light.secondaryColor,
                },
                dark: {
                    ...previous.dark,
                    backgroundColor: BASE_DUAL_THEME.dark.backgroundColor,
                    primaryColor: BASE_DUAL_THEME.dark.primaryColor,
                    accentColor: BASE_DUAL_THEME.dark.accentColor,
                    secondaryColor: BASE_DUAL_THEME.dark.secondaryColor,
                },
            }));
            return;
        }
        setDraftTheme(normalizedInitialTheme);
        setThemeNames({
            light: normalizedInitialTheme.light.name || '',
            dark: normalizedInitialTheme.dark.name || '',
        });
    };

    return (
        <Sheet
            isOpen={isOpen}
            onClose={onClose}
            size="m"
            title={t(kind === 'custom' ? 'options.customThemeQuickEditTitle' : 'options.songThemeQuickEditTitle')}
            headerActions={(
                <Button variant="quiet" onClick={handleReset}>{t('ui.resetToDefaultTheme')}</Button>
            )}
            footer={(
                <>
                    <div className="mr-auto flex flex-wrap gap-2">
                        <CopyButton text={() => JSON.stringify(buildFinalTheme(), null, 2)} disabled={!isNameValid}>
                            {t('options.copyThemeJson')}
                        </CopyButton>
                    </div>
                    <SheetButton variant="primary" disabled={!isNameValid} onClick={handleSave}>
                        {t(kind === 'custom' ? 'options.customThemeQuickEditSave' : 'options.songThemeQuickEditSave')}
                    </SheetButton>
                </>
            )}
        >
            <div>
                <ThemeQuickSample theme={activeTheme} />
                <div className="mt-4 grid gap-5 sm:grid-cols-[220px_minmax(0,1fr)]">
                    <div className="flex min-w-0 flex-col gap-3">
                        <ThemeModeSwitch mode={mode} onChange={setMode} />
                        <ThemeColorWells theme={activeTheme} activeKey={activeKey} onChange={setActiveKey} stacked />
                        <label className="block">
                            <span className="mb-1.5 ml-0.5 block text-xs leading-[18px] text-[color:var(--st-t2)]">{t('options.themeName')}</span>
                            <ThemeNameField
                                value={themeNames[mode]}
                                onChange={name => setThemeNames(previous => ({ ...previous, [mode]: name }))}
                            />
                        </label>
                    </div>
                    <ThemeColorPickerCard
                        theme={activeTheme}
                        activeKey={activeKey}
                        recommendedColors={recommendedColors}
                        onDrag={previewColor}
                        onChange={chooseColor}
                        areaHeight={150}
                    />
                </div>
            </div>
        </Sheet>
    );
};

type ThemeQuickEditorHostProps = {
    onSaveSongTheme: (theme: DualTheme, song: SongResult | null, songKey: ThemeCacheSongKey | null) => void;
    onSaveCustomTheme: (theme: DualTheme) => void;
};

const ThemeQuickEditorHost: React.FC<ThemeQuickEditorHostProps> = ({ onSaveSongTheme, onSaveCustomTheme }) => {
    const { isOpen, editorKind, aiTheme, customTheme, coverUrl, isDaylight, song, songKey, closeEditor } = useThemeQuickEditorStore(useShallow(state => ({
        isOpen: state.isOpen,
        editorKind: state.editorKind,
        aiTheme: state.aiTheme,
        customTheme: state.customTheme,
        coverUrl: state.coverUrl,
        isDaylight: state.isDaylight,
        song: state.song,
        songKey: state.songKey,
        closeEditor: state.closeEditor,
    })));
    const initialTheme = editorKind === 'custom' ? customTheme : (aiTheme ?? FALLBACK_AI_DUAL_THEME);
    const open = isOpen && editorKind && initialTheme ? { kind: editorKind, initialTheme } : null;

    // The dialog keeps what it shows while it leaves, and every opening starts a new editor: the
    // last opened editor is held here, under a key that counts the openings. It stays mounted while
    // closed, with the cover it had: a closed editor does not read the next songs' covers.
    const heldRef = useRef<{ kind: ThemeQuickEditorKind; initialTheme: DualTheme; coverUrl: typeof coverUrl } | null>(null);
    const openingsRef = useRef(0);
    const wasOpenRef = useRef(false);
    if (open) {
        if (!wasOpenRef.current) openingsRef.current += 1;
        heldRef.current = { ...open, coverUrl };
    }
    wasOpenRef.current = Boolean(open);
    const held = heldRef.current;
    if (!held) {
        return null;
    }

    return (
        <ThemeQuickEditor
            key={openingsRef.current}
            isOpen={Boolean(open)}
            kind={held.kind}
            initialTheme={held.initialTheme}
            coverUrl={held.coverUrl}
            isDaylight={isDaylight}
            onClose={closeEditor}
            onSave={(theme) => {
                if (held.kind === 'custom') {
                    onSaveCustomTheme(theme);
                } else {
                    onSaveSongTheme(theme, song, songKey);
                }
                closeEditor();
            }}
        />
    );
};

export default ThemeQuickEditorHost;
