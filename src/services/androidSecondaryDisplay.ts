import { PlayerState, type LyricData, type SongResult } from '../types';
import { currentTime, lyricCurrentTime } from '../stores/motionSignals';
import {
    selectDisplayCoverUrl,
    selectDisplayDuration,
    selectDisplayLyrics,
    selectDisplayPlayerState,
    selectDisplaySong,
    usePlaybackStore,
} from '../stores/usePlaybackStore';
import { useAudioSettingsStore } from '../stores/useAudioSettingsStore';
import { useThemeSettingsStore } from '../stores/useThemeSettingsStore';
import { useVisualizerSettingsStore } from '../stores/useVisualizerSettingsStore';

// src/services/androidSecondaryDisplay.ts
// 「副屏显示播放页」的主屏侧：开关存 localStorage（默认开——没副屏时原生侧什么都不画，
// 检测到副屏才显示）；播放状态订阅主屏 store，序列化成 JSON 经原生插件中继给副屏
// WebView（services/androidSecondaryPlayer.tsx 接收，喂进它自己的 store 渲染沉浸歌词页）。
// 副屏按钮动作经 mediaAction 事件回来，走既有的 folia-native-media-action 在主屏执行。

export const SECONDARY_DISPLAY_STORAGE_KEY = 'folia_android_secondary_display';

/** 主屏推给副屏的一帧状态。歌词只在换歌/到达时带全量（lyricsChanged），心跳只带位置。 */
export type SecondaryDisplayState = {
    song: SongResult | null;
    coverUrl: string | null;
    lyricsChanged: boolean;
    lyrics?: LyricData | null;
    playing: boolean;
    positionSec: number;
    lyricPositionSec: number;
    durationSec: number;
    currentLineIndex: number;
    loopMode: 'off' | 'all' | 'one';
    isDaylight: boolean;
    visualizerMode: string;
};

type SecondaryDisplayPlugin = {
    setEnabled: (options: { enabled: boolean }) => Promise<unknown>;
    updateState: (options: { stateJson: string }) => Promise<unknown>;
    clearState: () => Promise<unknown>;
    getDiagnostics?: () => Promise<SecondaryDisplayDiagnostics>;
    requestOverlayPermission?: () => Promise<{ overlayPermission?: boolean }>;
    addListener: (
        eventName: string,
        listener: (event: { action?: string; positionMs?: number }) => void,
    ) => Promise<{ remove: () => Promise<void> }> | { remove: () => Promise<void> };
};

export type SecondaryDisplayDiagnostics = {
    enabled?: boolean;
    showing?: boolean;
    pageReady?: boolean;
    jsReady?: boolean;
    placeholderVisible?: boolean;
    currentUrl?: string;
    consoleError?: string;
    jsError?: string;
    windowSize?: string;
    /** 是否已授权悬浮窗（副屏强制最上层的前提）。 */
    overlayPermission?: boolean;
    /** 当前副屏窗口是否已以悬浮窗类型显示。 */
    overlayActive?: boolean;
    lastError?: string;
    displays?: Array<{ id: number; name?: string; category?: string; isValid?: boolean }>;
};

export const getSecondaryDisplayDiagnostics = async (): Promise<SecondaryDisplayDiagnostics | null> => {
    const plugin = getPlugin();
    if (!plugin?.getDiagnostics) return null;
    try { return await plugin.getDiagnostics(); } catch { return null; }
};

/** 打开系统悬浮窗授权页；授权回来原生侧自动把副屏窗口重建为最上层。 */
export const requestSecondaryOverlayPermission = async (): Promise<void> => {
    const plugin = getPlugin();
    try { await plugin?.requestOverlayPermission?.(); } catch { /* 打开失败不拖垮设置页 */ }
};

export const readStoredSecondaryDisplay = (): boolean => {
    if (typeof window === 'undefined') return true;
    try {
        return localStorage.getItem(SECONDARY_DISPLAY_STORAGE_KEY) !== 'false';
    } catch {
        return true;
    }
};

export const writeStoredSecondaryDisplay = (enabled: boolean): void => {
    if (typeof window === 'undefined') return;
    try {
        localStorage.setItem(SECONDARY_DISPLAY_STORAGE_KEY, enabled ? 'true' : 'false');
    } catch {
        // 存不下来也不能让开关当场失效。
    }
};

const getPlugin = (): SecondaryDisplayPlugin | null => {
    if (typeof window === 'undefined') return null;
    return (window as unknown as {
        Capacitor?: { Plugins?: { FoliaSecondaryDisplay?: SecondaryDisplayPlugin } };
    }).Capacitor?.Plugins?.FoliaSecondaryDisplay ?? null;
};

let installed = false;
let secondaryEnabled = false;
let secondaryActive = false;
let lastIdentity = '';
let lastLyricsKey = '';

const pushState = (plugin: SecondaryDisplayPlugin, force = false) => {
    // 流畅度：副屏没启用或没真正显示时不序列化/不走桥推送（此前播放中每秒心跳都推）。
    // 副屏出现时 secondaryReady 会触发全量推送，不会丢状态。
    if (!secondaryEnabled || !secondaryActive) return;
    const state = usePlaybackStore.getState();
    const song = selectDisplaySong(state);
    const lyrics = selectDisplayLyrics(state);
    const lyricsKey = song
        ? `${song.id ?? song.name}:${lyrics?.lines.length ?? 0}:${lyrics?.lines[0]?.fullText ?? ''}`
        : '';
    const identity = JSON.stringify([
        song?.id ?? song?.name ?? null,
        selectDisplayCoverUrl(state),
        selectDisplayPlayerState(state) === PlayerState.PLAYING,
        state.currentLineIndex,
        lyricsKey,
        useAudioSettingsStore.getState().loopMode,
        useThemeSettingsStore.getState().isDaylight,
        useVisualizerSettingsStore.getState().visualizerMode,
    ]);
    if (!force && identity === lastIdentity) return;
    const lyricsChanged = lyricsKey !== lastLyricsKey;
    lastIdentity = identity;
    lastLyricsKey = lyricsKey;
    const payload: SecondaryDisplayState = {
        song,
        coverUrl: selectDisplayCoverUrl(state),
        lyricsChanged,
        ...(lyricsChanged ? { lyrics } : {}),
        playing: selectDisplayPlayerState(state) === PlayerState.PLAYING,
        positionSec: Math.max(0, currentTime.get()),
        lyricPositionSec: Math.max(0, lyricCurrentTime.get()),
        durationSec: Math.max(0, selectDisplayDuration(state)),
        currentLineIndex: state.currentLineIndex,
        loopMode: useAudioSettingsStore.getState().loopMode,
        isDaylight: useThemeSettingsStore.getState().isDaylight,
        visualizerMode: useVisualizerSettingsStore.getState().visualizerMode,
    };
    void plugin.updateState({ stateJson: JSON.stringify(payload) }).catch(() => undefined);
};

export const applySecondaryDisplay = (enabled: boolean): void => {
    const plugin = getPlugin();
    secondaryEnabled = enabled;
    if (!plugin) return;
    void plugin.setEnabled({ enabled }).catch(() => undefined);
    if (enabled) {
        // 开关打开时先探一次副屏是否已在显示，是则立即推全量。
        void getSecondaryDisplayDiagnostics().then(diag => {
            secondaryActive = Boolean(diag?.showing);
            if (secondaryActive) { lastLyricsKey = ''; pushState(plugin, true); }
        });
    } else {
        secondaryActive = false;
    }
};

/** 启动时装一次：同步开关、订阅播放状态、把副屏按钮动作转回主屏。桌面/网页无插件时空转。 */
export const installSecondaryDisplay = (): void => {
    if (installed) return;
    const plugin = getPlugin();
    if (!plugin) {
        // Capacitor 插件表可能晚于 index.tsx 就绪：重试到拿到插件为止，否则整会话不装。
        window.setTimeout(installSecondaryDisplay, 500);
        return;
    }
    installed = true;
    applySecondaryDisplay(readStoredSecondaryDisplay());
    try {
        // 副屏页面（重新）就绪时强制推送含全量歌词的一帧：心跳帧不带歌词，
        // 副屏晚打开/页面重载后若只靠心跳，歌词区会一直空白。
        void plugin.addListener('secondaryReady', () => {
            secondaryActive = true;
            lastLyricsKey = '';
            pushState(plugin, true);
        });
        void plugin.addListener('mediaAction', ({ action, positionMs }) => {
            if (!action) return;
            window.dispatchEvent(new CustomEvent('folia-native-media-action', {
                detail: { action, positionMs },
            }));
        });
    } catch (error) {
        console.warn('[FoliaSecondaryDisplay] Failed to listen for media actions', error);
    }
    usePlaybackStore.subscribe(() => pushState(plugin));
    useAudioSettingsStore.subscribe(() => pushState(plugin));
    useThemeSettingsStore.subscribe(() => pushState(plugin));
    useVisualizerSettingsStore.subscribe(() => pushState(plugin));
    // 播放中每秒心跳校准副屏位置（副屏本地 tick 推进，心跳只纠偏）。
    let heartbeatCount = 0;
    window.setInterval(() => {
        if (selectDisplayPlayerState(usePlaybackStore.getState()) === PlayerState.PLAYING) {
            heartbeatCount += 1;
            // 兜底：每 10 秒带一次全量歌词，防止 secondaryReady 事件丢失后副屏无歌词。
            if (heartbeatCount % 10 === 0) lastLyricsKey = '';
            pushState(plugin, true);
        }
    }, 1000);
    // 每 10 秒探一次副屏是否还在显示：拔掉/关掉模拟屏后停推，重新出现靠 secondaryReady 恢复。
    window.setInterval(() => {
        if (!secondaryEnabled || !secondaryActive) return;
        void getSecondaryDisplayDiagnostics().then(diag => {
            if (!diag?.showing) secondaryActive = false;
        });
    }, 10000);
};
