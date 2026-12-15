import type { SettingsSubviewId } from '../stores/useSettingsModalStore';

// src/utils/settingsAnchorModel.ts
// The places inside the settings that other code names: commands, Ponder scenes and links open the
// dialog on one of these. Each entry says which category's page the place is on, which a caller has
// to know before that page exists. The id itself is carried by a group or a row of the page:
// settingsAnchorCoverage.test.ts holds this table against the options the pages declare. The
// settings search finds a place by that group or row, under the page's name for it, and leaves it
// out where the page does not draw it (kit/options.ts); the table says nothing about either.

export const SETTINGS_ANCHOR_DEFINITIONS = {
    // pages/AppearancePage
    lyricsRenderer: { section: 'appearance' },
    themePresets: { section: 'appearance' },


    // pages/PlayerPage
    playbackEntryView: { section: 'player' },
    latticeSettings: { section: 'player' },
    bottomUiSettings: { section: 'player' },
    stageTrackPill: { section: 'player' },
    videoLayerSettings: { section: 'player' },
    labPlayerUi: { section: 'player' },


    // pages/LyricsPage
    localLyricFormatOrder: { section: 'lyrics' },

    // pages/LocalLibraryPage; the folder watch group only where the browser can watch a folder.
    localLibraryOnlineFill: { section: 'localLibrary' },
    localLibraryWatch: { section: 'localLibrary' },
    localLibraryIgnoreRules: { section: 'localLibrary' },

    // pages/PlaybackPage, pages/LyricsPage
    queueSettings: { section: 'playback' },
    transitionSettings: { section: 'playback' },
    replayGainSettings: { section: 'playback' },
    audioOutputSettings: { section: 'playback' },
    lyrics: { section: 'lyrics' },

    // pages/hifi/ on pages/PlaybackPage (desktop app only); the mpv output group only while mpv is the engine.
    hifiEngine: { section: 'playback' },
    hifiOutput: { section: 'playback' },

    // pages/GeneralPage
    languageSettings: { section: 'general' },
    ponderHints: { section: 'general' },

    // pages/GeneralPage (start-up and window)
    labWindowAndTools: { section: 'general' },



    // pages/StoragePage
    cacheDetails: { section: 'storage' },
    mediaCache: { section: 'storage' },

    // pages/StoragePage (backup and import)
    importExportTitle: { section: 'storage' },
    allSettingsTitle: { section: 'storage' },

    // pages/DesktopPage, and the update check on pages/GeneralPage
    desktopTrayBehavior: { section: 'desktop' },
    uiZoom: { section: 'desktop' },
    wallpaperMode: { section: 'desktop' },
    updateCheck: { section: 'general' },

    // pages/RemotePage (desktop app only)
    remoteControl: { section: 'remote' },
    remoteLyrics: { section: 'remote' },
    alphaVideoExport: { section: 'remote' },


    // pages/GraphicsPage; the render GPU row only in the Windows desktop app.
    graphicsPerformance: { section: 'graphics' },
    graphicsMotion: { section: 'graphics' },
    gpuPreference: { section: 'graphics' },
    lyricRenderScale: { section: 'graphics' },

    // pages/SourcesPage (desktop app only)
    sourceList: { section: 'sources' },
    sourceInstall: { section: 'sources' },
    sourceOther: { section: 'sources' },

    // pages/ModsPage
    modSystem: { section: 'mods' },
    modList: { section: 'mods' },
} as const satisfies Record<string, { section: SettingsSubviewId }>;

export type SettingsAnchorId = keyof typeof SETTINGS_ANCHOR_DEFINITIONS;

export const SETTINGS_ANCHOR_SECTION = Object.fromEntries(
    Object.entries(SETTINGS_ANCHOR_DEFINITIONS).map(([id, definition]) => [id, definition.section]),
) as Record<SettingsAnchorId, SettingsSubviewId>;

export const settingsAnchorSubview = (anchorId: SettingsAnchorId): SettingsSubviewId => (
    SETTINGS_ANCHOR_SECTION[anchorId]
);
