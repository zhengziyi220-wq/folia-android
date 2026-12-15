import React from 'react';
import type { SettingsOptionDef } from '../kit';
import type { SettingsSectionId } from '../navigation/settingsNavModel';
import * as appearance from './AppearancePage';
import * as desktop from './DesktopPage';
import * as general from './GeneralPage';
import * as graphics from './GraphicsPage';
import * as localLibrary from './LocalLibraryPage';
import * as lyrics from './LyricsPage';
import * as mods from './ModsPage';
import * as playback from './PlaybackPage';
import * as player from './PlayerPage';
import * as remote from './RemotePage';
import * as sources from './SourcesPage';
import * as storage from './StoragePage';

// src/components/modal/settings/pages/index.ts
// The page of every settings category. A category in settingsNavModel without an entry here does
// not compile. 精简版把相邻类别合并成一页：外观=外观+播放页+动画与性能，播放=播放控制+歌词，
// 曲库与音源=本地曲库+音源，通用=通用+存储与备份。各子页的分组标题保留，锚点与搜索照旧工作。

type PageModule = { default: React.FC; OPTIONS: readonly SettingsOptionDef[] };

const combine = (...modules: PageModule[]): PageModule => ({
    default: () => React.createElement(
        React.Fragment,
        null,
        modules.map((module, index) => React.createElement(
            'div',
            { key: index, className: index > 0 ? 'mt-10' : undefined },
            React.createElement(module.default),
        )),
    ),
    OPTIONS: modules.flatMap(module => module.OPTIONS),
});

/** Each category's page. Its component and its options are read together, so the two cannot be paired wrongly. */
const PAGE_MODULES: Record<SettingsSectionId, PageModule> = {
    appearance: combine(appearance, player, graphics),
    playback: combine(playback, lyrics),
    localLibrary: combine(localLibrary, sources),
    general: combine(general, storage),
    desktop,
    remote,
    mods,
};

const fromPages = <T>(read: (page: PageModule) => T) => (
    Object.fromEntries(Object.entries(PAGE_MODULES).map(([section, page]) => [section, read(page)])) as Record<SettingsSectionId, T>
);

/** What the dialog draws for a category. */
export const SETTINGS_PAGES: Record<SettingsSectionId, React.FC> = fromPages(page => page.default);

/** The options each page declares, which is what the settings search can find on it. */
export const SETTINGS_PAGE_OPTIONS: Record<SettingsSectionId, readonly SettingsOptionDef[]> = fromPages(page => page.OPTIONS);
