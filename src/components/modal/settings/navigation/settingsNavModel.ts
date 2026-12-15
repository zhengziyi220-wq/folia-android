import { Boxes, Cable, Contrast, Database, FolderOpen, Gauge, Monitor, MonitorPlay, PictureInPicture2, PlayCircle, SlidersHorizontal, TextAlignStart, type LucideIcon } from 'lucide-react';
// src/components/modal/settings/navigation/settingsNavModel.ts
// Single source of truth for the settings categories: their order in the side list, their grouping,
// icons and names. A category is cut by what the listener is looking at or doing, so each page holds
// one subject; which page an option is on is settingsAnchorModel's and the page files' to say.

export type SettingsSectionId =
    | 'appearance'
    | 'player'
    | 'graphics'
    | 'playback'
    | 'lyrics'
    | 'localLibrary'
    | 'sources'
    | 'general'
    | 'storage'
    | 'desktop'
    | 'remote'
    | 'mods';

export interface SettingsNavItem {
    id: SettingsSectionId;
    icon: LucideIcon;
    label: string;
}

export interface SettingsNavGroup {
    id: string;
    label: string;
    items: SettingsNavItem[];
}

type Translate = (key: string) => string;

interface SectionSpec {
    id: SettingsSectionId;
    icon: LucideIcon;
    labelKey: string;
    /** Sections that only exist on the desktop build. */
    electronOnly?: boolean;
}

interface GroupSpec {
    id: string;
    labelKey: string;
    sections: SectionSpec[];
}

export const SETTINGS_NAV_GROUP_SPECS: GroupSpec[] = [
    {
        id: 'interface',
        labelKey: 'options.settingsGroupInterface',
        sections: [
            { id: 'appearance', icon: Contrast, labelKey: 'options.settingsPageAppearance' },
            { id: 'player', icon: MonitorPlay, labelKey: 'options.settingsPagePlayer' },
            { id: 'graphics', icon: Gauge, labelKey: 'options.settingsPageGraphics' },
        ],
    },
    {
        id: 'music',
        labelKey: 'options.settingsGroupMusic',
        sections: [
            { id: 'playback', icon: PlayCircle, labelKey: 'options.settingsPagePlayback' },
            { id: 'lyrics', icon: TextAlignStart, labelKey: 'options.settingsPageLyrics' },
            // Folium 2.0 (plan §5.3): every online source's state. The desktop main process keeps the states;
            // Android keeps the same table in its local bridge (androidSourceStates.ts).
            { id: 'localLibrary', icon: FolderOpen, labelKey: 'options.settingsPageLocalLibrary' },
            // Folium 2.0 (plan §5.3): every online source's state. The desktop main process keeps the states;
            // Android keeps the same table in its local bridge (androidSourceStates.ts).
            { id: 'sources', icon: Cable, labelKey: 'options.settingsPageSources', electronOnly: true },
        ],
    },
    {
        id: 'app',
        labelKey: 'options.settingsGroupApp',
        sections: [
            { id: 'general', icon: SlidersHorizontal, labelKey: 'options.settingsPageGeneral' },
            { id: 'storage', icon: Database, labelKey: 'options.settingsPageStorage' },
            { id: 'desktop', icon: Monitor, labelKey: 'options.settingsPageDesktop', electronOnly: true },
            // The Remote Control window is a desktop-app window; its settings key opens this page.
            { id: 'remote', icon: PictureInPicture2, labelKey: 'options.settingsPageRemote', electronOnly: true },
        ],
    },
    {
        id: 'advanced',
        labelKey: 'options.settingsGroupAdvanced',
        sections: [
            // The loader only exists in the desktop main process; on web there is nothing to switch on.
            { id: 'mods', icon: Boxes, labelKey: 'options.settingsPageMods', electronOnly: true },
        ],
    },
];

import { IS_ANDROID_WEBVIEW } from '../../../../utils/platform';

/** Resolves the grouping into translated nav items, dropping desktop-only sections (and groups left empty) on web. */
export const buildSettingsNavGroups = (
    t: Translate,
    options: { isElectron: boolean; isAndroid?: boolean },
): SettingsNavGroup[] => {
    const isAndroid = options.isAndroid ?? IS_ANDROID_WEBVIEW;
    return SETTINGS_NAV_GROUP_SPECS
        .map(group => ({
            id: group.id,
            label: t(group.labelKey),
            items: group.sections
                // mods 与音源表在安卓壳里也有（同一个 bundle，能力探测决定）：安卓用本地音源表，桌面走主进程。
                .filter(section => !section.electronOnly
                    || options.isElectron
                    || ((section.id === 'mods' || section.id === 'sources') && isAndroid))
                .map(section => ({
                    id: section.id,
                    icon: section.icon,
                    label: t(section.labelKey),
                })),
        }))
        .filter(group => group.items.length > 0);
};

export const flattenSettingsNavItems = (groups: SettingsNavGroup[]): SettingsNavItem[] => (
    groups.flatMap(group => group.items)
);

export const findSettingsNavItem = (groups: SettingsNavGroup[], id: SettingsSectionId): SettingsNavItem | undefined => (
    flattenSettingsNavItems(groups).find(item => item.id === id)
);
