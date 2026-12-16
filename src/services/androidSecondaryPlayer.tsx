import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { PlayerState } from '../types';
import SceneHost from '../components/scenes/engine/SceneHost';
import FloatingPlayerControls from '../components/FloatingPlayerControls';
import { PlayerBottomBarLayoutContext } from '../components/floating-player/PlayerBottomBarLayoutContext';
import { buildVisualizerTheme } from '../components/app/presentation/buildVisualizerTheme';
import { useVisualizerRendererModel } from '../components/visualizer/useVisualizerRendererModel';
import { useThemeController } from '../hooks/useThemeController';
import { DAYLIGHT_THEME, DEFAULT_THEME } from './baseThemes';
import { currentTime, lyricCurrentTime } from '../stores/motionSignals';
import { usePlaybackStore } from '../stores/usePlaybackStore';
import { useAppViewStore } from '../stores/useAppViewStore';
import { useThemeSettingsStore } from '../stores/useThemeSettingsStore';
import { useTypographySettingsStore } from '../stores/useTypographySettingsStore';
import { useVisualizerSettingsStore } from '../stores/useVisualizerSettingsStore';
import type { SecondaryDisplayState } from './androidSecondaryDisplay';

// src/services/androidSecondaryPlayer.tsx
// 副屏播放页（Android 专属，上游桌面版没有对应物）：原生 Presentation 里的第二个 WebView
// 以 ?foliaSecondary=1 加载同一 app，只挂沉浸歌词页（SceneHost 可视化 + 底部胶囊），
// 不挂主页/导航，不请求音源、不自己播放。播放状态由主屏经原生插件中继推送
// （window.__foliaSecondaryApply），喂进本窗口的 store；胶囊按钮经
// FoliaSecondaryBridge.postAction 回传主屏执行。设置/主题走共享 localStorage 在本窗口
// 读到的同一份，歌曲主题按主屏同一套缓存恢复。

type SecondaryBridge = {
    postAction: (actionJson: string) => void;
    getInitialState: () => string;
    reportReady?: () => void;
    reportError?: (message: string) => void;
};

const getBridge = (): SecondaryBridge | null => (
    (window as unknown as { FoliaSecondaryBridge?: SecondaryBridge }).FoliaSecondaryBridge ?? null
);

const postAction = (action: string, positionMs?: number) => {
    try {
        getBridge()?.postAction(JSON.stringify({ action, positionMs }));
    } catch {
        // 桥不在（桌面预览）时按钮空转，不报错。
    }
};

// 沉浸页渲染崩溃时的兜底：纯本地状态简化播放页（封面/歌名/当前歌词行/进度/播放按钮），
// 不挂 SceneHost/胶囊，避免同一崩溃在兜底里再触发。状态仍由主屏推送更新。
const SecondaryFallbackPlayer: React.FC = () => {
    const [synced, setSynced] = useState<SecondaryDisplayState | null>(null);
    const syncedRef = useRef<SecondaryDisplayState | null>(null);
    const receivedAtRef = useRef(0);
    const restoredSongKeyRef = useRef('');
    const [, setTick] = useState(0);

    useEffect(() => {
        const apply = (stateJson: string) => {
            try {
                const state = JSON.parse(stateJson) as SecondaryDisplayState;
                syncedRef.current = state;
                receivedAtRef.current = performance.now();
                if (state.lyricsChanged) {
                    usePlaybackStore.setState({ lyrics: state.lyrics ?? null });
                }
                setSynced(state);
            } catch { /* 坏帧丢弃 */ }
        };
        (window as unknown as { __foliaSecondaryApply?: (stateJson: string) => void })
            .__foliaSecondaryApply = apply;
        const initial = getBridge()?.getInitialState();
        if (initial) apply(initial);
        try { getBridge()?.reportReady?.(); } catch { /* 静默 */ }
        const timer = window.setInterval(() => setTick(value => value + 1), 500);
        return () => window.clearInterval(timer);
    }, []);

    const state = syncedRef.current ?? synced;
    const elapsed = state?.playing ? (performance.now() - receivedAtRef.current) / 1000 : 0;
    const position = Math.min((state?.positionSec ?? 0) + elapsed, state?.durationSec || Infinity);
    const lyricPosition = (state?.lyricPositionSec ?? 0) + elapsed;
    const lines = usePlaybackStore.getState().lyrics?.lines ?? [];
    let currentLine = '';
    for (const line of lines) {
        if (line.startTime <= lyricPosition) currentLine = line.text ?? '';
        else break;
    }
    const progress = state?.durationSec ? Math.min(1, position / state.durationSec) : 0;
    const fmt = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

    return (
        <div className="fixed inset-0 flex flex-col items-center justify-center gap-5 overflow-hidden bg-[#101418] px-8 text-center text-white">
            {state?.coverUrl && (
                <img src={state.coverUrl} alt="" className="h-44 w-44 rounded-3xl object-cover shadow-2xl" />
            )}
            <div className="max-w-full truncate text-2xl font-bold">{state?.song?.name ?? 'Folia'}</div>
            <div className="min-h-7 max-w-full truncate text-lg opacity-85">{currentLine}</div>
            <div className="w-full max-w-md">
                <div className="h-1.5 overflow-hidden rounded-full bg-white/20">
                    <div className="h-full rounded-full bg-white" style={{ width: `${progress * 100}%` }} />
                </div>
                <div className="mt-2 flex justify-between text-xs opacity-70">
                    <span>{fmt(position)}</span>
                    <span>{fmt(state?.durationSec ?? 0)}</span>
                </div>
            </div>
            <div className="flex items-center gap-6">
                <button type="button" onClick={() => postAction('previous')} className="text-3xl" aria-label="previous">⏮</button>
                <button
                    type="button"
                    onClick={() => postAction('toggle')}
                    className="flex h-16 w-16 items-center justify-center rounded-full bg-white text-2xl text-black"
                    aria-label={state?.playing ? 'pause' : 'play'}
                >
                    {state?.playing ? '⏸' : '▶'}
                </button>
                <button type="button" onClick={() => postAction('next')} className="text-3xl" aria-label="next">⏭</button>
            </div>
        </div>
    );
};

class SecondaryErrorBoundary extends React.Component<
    { children: React.ReactNode },
    { failed: boolean }
> {
    state = { failed: false };

    static getDerivedStateFromError() {
        return { failed: true };
    }

    componentDidCatch(error: Error) {
        try { getBridge()?.reportError?.(`secondary render: ${error.message}`); } catch { /* 静默 */ }
    }

    render() {
        return this.state.failed ? <SecondaryFallbackPlayer /> : this.props.children;
    }
}

const AndroidSecondaryPlayerInner: React.FC = () => {
    const { t } = useTranslation();
    const [synced, setSynced] = useState<SecondaryDisplayState | null>(null);
    const syncedRef = useRef<SecondaryDisplayState | null>(null);
    const receivedAtRef = useRef(0);
    const [isDaylight, setIsDaylight] = useState(() => useThemeSettingsStore.getState().isDaylight);

    const song = synced?.song ?? null;
    const coverUrl = synced?.coverUrl ?? null;

    const themeController = useThemeController({
        defaultTheme: DEFAULT_THEME,
        daylightTheme: DAYLIGHT_THEME,
        isDaylight,
        setDaylightPreference: setIsDaylight,
        coverUrl,
        t,
    });
    const { theme, songThemePair, restoreCachedThemeForSong } = themeController;
    const restoreRef = useRef(restoreCachedThemeForSong);
    restoreRef.current = restoreCachedThemeForSong;

    const applyState = useCallback((state: SecondaryDisplayState) => {
        syncedRef.current = state;
        receivedAtRef.current = performance.now();
        setSynced(state);
        // 明暗/样式以主屏推送为准，但值没变不写 store，避免心跳帧反复触发订阅者重渲染。
        setIsDaylight(previous => (previous === state.isDaylight ? previous : state.isDaylight));
        if (useThemeSettingsStore.getState().isDaylight !== state.isDaylight) {
            useThemeSettingsStore.setState({ isDaylight: state.isDaylight });
        }
        if (state.visualizerMode
            && useVisualizerSettingsStore.getState().visualizerMode !== state.visualizerMode) {
            useVisualizerSettingsStore.setState({
                visualizerMode: state.visualizerMode as never,
            });
        }
        usePlaybackStore.setState({
            currentSong: state.song,
            ...(state.lyricsChanged ? { lyrics: state.lyrics ?? null } : {}),
            cachedCoverUrl: state.coverUrl,
            duration: state.durationSec,
            playerState: state.playing ? PlayerState.PLAYING : PlayerState.PAUSED,
            isLoadingToPlay: false,
            currentLineIndex: state.currentLineIndex,
            transitionDisplay: null,
        });
        currentTime.set(state.positionSec);
        lyricCurrentTime.set(state.lyricPositionSec);
        // 歌曲主题只在换歌时恢复：心跳帧反复 restore 会每次生成新主题对象触发整页重渲染。
        const songKey = state.song ? String(state.song.id ?? state.song.name) : '';
        if (state.song && songKey !== restoredSongKeyRef.current) {
            restoredSongKeyRef.current = songKey;
            restoreRef.current(state.song);
        }
    }, []);

    useEffect(() => {
        useAppViewStore.getState().setView('player');
        const apply = (stateJson: string) => {
            try {
                applyState(JSON.parse(stateJson) as SecondaryDisplayState);
            } catch (error) {
                console.warn('[AndroidSecondaryPlayer] Bad state payload', error);
            }
        };
        (window as unknown as { __foliaSecondaryApply?: (stateJson: string) => void })
            .__foliaSecondaryApply = apply;
        const initial = getBridge()?.getInitialState();
        if (initial) apply(initial);
        // 通知原生撤掉占位层：走到这里说明 JS 已挂载渲染。
        try { getBridge()?.reportReady?.(); } catch { /* 桥不在时静默 */ }
        return () => {
            delete (window as unknown as { __foliaSecondaryApply?: unknown }).__foliaSecondaryApply;
        };
    }, [applyState]);

    // 本地推进：播放中按主屏推送位置 + 流逝时间走进度与歌词行，心跳到达时校准。
    useEffect(() => {
        const timer = window.setInterval(() => {
            const state = syncedRef.current;
            if (!state?.playing) return;
            const elapsed = (performance.now() - receivedAtRef.current) / 1000;
            const position = Math.min(state.positionSec + elapsed, state.durationSec || Infinity);
            const lyricPosition = state.lyricPositionSec + elapsed;
            currentTime.set(position);
            lyricCurrentTime.set(lyricPosition);
            const lines = usePlaybackStore.getState().lyrics?.lines ?? [];
            let index = -1;
            for (let i = 0; i < lines.length; i += 1) {
                if (lines[i].startTime <= lyricPosition) index = i;
                else break;
            }
            if (index !== usePlaybackStore.getState().currentLineIndex) {
                usePlaybackStore.setState({ currentLineIndex: index });
            }
        }, 250);
        return () => window.clearInterval(timer);
    }, []);

    // 必须 useShallow：选择器每次返回新对象时 zustand 快照不缓存，React 会无限重渲染（#301）。
    const typography = useTypographySettingsStore(useShallow(state => ({
        hidePlayerTranslationSubtitle: state.hidePlayerTranslationSubtitle,
        lyricsFontStyle: state.lyricsFontStyle,
        lyricsFontWeight: state.lyricsFontWeight,
        lyricsFontFallbackFamilies: state.lyricsFontFallbackFamilies,
        subtitleFontInheritsLyrics: state.subtitleFontInheritsLyrics,
        subtitleFontStyle: state.subtitleFontStyle,
        subtitleFontWeight: state.subtitleFontWeight,
        subtitleFontFamily: state.subtitleFontFamily,
        subtitleFontFallbackFamilies: state.subtitleFontFallbackFamilies,
        lyricsCustomFontFamily: state.lyricsCustomFontFamily,
    })));
    const visualizerMode = useVisualizerSettingsStore(state => state.visualizerMode);

    const { visualizerTheme, visualizerSubtitleTheme, visualizerGeometrySeed } = useMemo(
        () => buildVisualizerTheme({
            appStyle: { '--bg-color': theme.backgroundColor } as React.CSSProperties,
            theme,
            lyricsFontStyle: typography.lyricsFontStyle,
            lyricsFontWeight: typography.lyricsFontWeight,
            lyricsCustomFontFamily: typography.lyricsCustomFontFamily,
            lyricsFontFallbackFamilies: typography.lyricsFontFallbackFamilies,
            subtitleFontInheritsLyrics: typography.subtitleFontInheritsLyrics,
            subtitleFontStyle: typography.subtitleFontStyle,
            subtitleFontWeight: typography.subtitleFontWeight,
            subtitleFontFamily: typography.subtitleFontFamily,
            subtitleFontFallbackFamilies: typography.subtitleFontFallbackFamilies,
            currentSongId: song?.id,
            visualizerMode,
        }),
        [theme, typography, song?.id, visualizerMode],
    );

    const visualizerRendererModel = useVisualizerRendererModel({
        theme: visualizerTheme,
        subtitleTheme: visualizerSubtitleTheme,
        seed: visualizerGeometrySeed,
        isObsBrowserSourceRendering: false,
        shouldPauseVisualizerBackground: false,
        hideTranslationSubtitle: typography.hidePlayerTranslationSubtitle,
        isPlayerPageTransparent: false,
        onLyricLineSeek: () => undefined,
        onBack: () => undefined,
    });

    const lyrics = usePlaybackStore(state => state.lyrics);

    return (
        <div
            className="fixed inset-0 overflow-hidden"
            style={{ backgroundColor: theme.backgroundColor, color: theme.primaryColor }}
        >
            <div className="absolute inset-0 z-0">
                <PlayerBottomBarLayoutContext.Provider value>
                    <SceneHost
                        {...visualizerRendererModel}
                        songThemePair={songThemePair}
                        animateStyleSwitch
                    />
                </PlayerBottomBarLayoutContext.Provider>
            </div>
            {song && (
                <FloatingPlayerControls
                    currentSong={song}
                    playerState={synced?.playing ? PlayerState.PLAYING : PlayerState.PAUSED}
                    currentTime={currentTime}
                    lyricCurrentTime={lyricCurrentTime}
                    duration={synced?.durationSec ?? 0}
                    loopMode={synced?.loopMode ?? 'off'}
                    currentView="player"
                    audioSrc={null}
                    canTogglePlay
                    lyrics={lyrics}
                    onSeek={time => postAction('seek', Math.round(time * 1000))}
                    onTogglePlay={() => postAction('toggle')}
                    onToggleLoop={() => postAction('loop')}
                    onNavigateToPlayer={() => undefined}
                    primaryColor="var(--text-primary)"
                    secondaryColor="var(--text-secondary)"
                    theme={theme}
                    isDaylight={isDaylight}
                    slotPrimary="loop"
                    slotSecondary="lyrics-timeline"
                    slotContext={{
                        onShuffle: () => postAction('shuffle'),
                        canShuffle: false,
                        onLike: () => postAction('like'),
                        isLiked: false,
                        likeDisabled: true,
                        invokeCommandById: () => undefined,
                        canInvokeCommandById: () => false,
                    }}
                    onCommitBottomBarOffset={() => undefined}
                    trackNavigation={{
                        currentTrackKey: String(song.id ?? song.name),
                        onPrev: () => postAction('previous'),
                        onNext: () => postAction('next'),
                        canPrev: true,
                        canNext: true,
                        prevTitle: null,
                        nextTitle: null,
                        prevLabel: t('commandPalette.playback-prev.title'),
                        nextLabel: t('commandPalette.playback-next.title'),
                    }}
                />
            )}
        </div>
    );
};

const AndroidSecondaryPlayer: React.FC = () => (
    <SecondaryErrorBoundary>
        <AndroidSecondaryPlayerInner />
    </SecondaryErrorBoundary>
);

export default AndroidSecondaryPlayer;
