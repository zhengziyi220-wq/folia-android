import type {
    FoliumSourceExplore, FoliumSourceExploreItem, FoliumSourceExploreSection, FoliumText,
} from '@folia/folium';
import {
    normalizeAppleMusicCatalogCollection, normalizeAppleMusicPlaylist, normalizeAppleMusicSong,
} from './appleMusicNormalize';
import { appleMusicCodeOf, requestAppleMusic } from './appleMusicTransport';

// sources/appleMusic/client/appleMusicExplore.ts
// Apple Music 的探索页（explore@1）：伴侣程序一次读回两面——账号的个人推荐
// （v1/me/recommendations，Apple 自己排的栏，标题照它给的）与目录排行榜
// （v1/catalog/{storefront}/charts，歌曲与专辑，标题照榜单给的）。两面在
// main/companionRequests.cjs 的 `explore` 操作里读并净化，这里只转成契约形状。
// 一栏一次交一批，余下的留在本模块里给「更多」；游标带读取序号，旧游标答空。
// 个人推荐要登录的 Music User Token（伴侣页面里有）；没登录时整页优雅降级为空。

const BATCH = 12;

interface WireSection {
    id?: unknown;
    title?: unknown;
    items?: unknown;
}

const itemOf = (raw: unknown): FoliumSourceExploreItem | null => {
    const type = (raw as { type?: unknown } | null)?.type;
    try {
        if (type === 'songs') return { kind: 'song', song: normalizeAppleMusicSong(raw) };
        if (type === 'albums') return { kind: 'collection', collection: normalizeAppleMusicCatalogCollection(raw) };
        if (type === 'playlists') return { kind: 'collection', collection: normalizeAppleMusicPlaylist(raw) };
        // 电台（stations）不在这里出：非直播的个人电台没有可读的曲目页，出卡片也点不开。
        return null;
    } catch { return null; }
};

// 一次读取各栏持有的整份条目；游标只在下一次从头读之前有效。
let reads = 0;
let held = new Map<string, FoliumSourceExploreItem[]>();

/** Apple Music 的探索页；`text` 是模组语言表的键（env.text），只给 Apple 没给标题的栏兜底。 */
export const createAppleMusicExplore = (text: (key: string) => FoliumText): FoliumSourceExplore => ({
    async getFeed(cursor) {
        if (cursor) {
            console.log('[AppleMusic] Explore page: further shelves asked for; this page is read anew instead');
            return { sections: [] };
        }
        reads += 1;
        held = new Map();
        let wire: { sections?: unknown };
        try {
            wire = await requestAppleMusic<{ sections?: unknown }>('explore');
        } catch (error) {
            if (appleMusicCodeOf(error) === 'auth-required') {
                console.log('[AppleMusic] Explore page: nothing read without a sign-in; an empty page is given');
                return { sections: [], refreshReadsAnew: true };
            }
            throw error;
        }
        const sections: FoliumSourceExploreSection[] = [];
        const seen = new Set<string>();
        for (const raw of Array.isArray(wire?.sections) ? wire.sections as WireSection[] : []) {
            const items = (Array.isArray(raw?.items) ? raw.items : [])
                .flatMap(item => itemOf(item) ?? [])
                .filter(item => {
                    const key = item.kind === 'song' ? `song:${item.song.id}` : `collection:${item.collection.type}:${item.collection.id}`;
                    if (seen.has(key)) return false;
                    seen.add(key);
                    return true;
                });
            if (items.length === 0) continue;
            const id = typeof raw.id === 'string' && raw.id ? `apple-${raw.id}` : `apple-shelf-${sections.length}`;
            held.set(id, items);
            sections.push({
                id,
                title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : text('explore.forYou'),
                items: items.slice(0, BATCH),
                ...(items.length > BATCH ? { moreCursor: `${reads}:${id}:${BATCH}` } : {}),
            });
        }
        console.log(`[AppleMusic] Explore page: ${sections.length} shelves, ${sections.reduce((sum, shelf) => sum + shelf.items.length, 0)} entries`);
        return { sections, refreshReadsAnew: true };
    },
    async getSectionItems(cursor) {
        const parts = String(cursor).split(':');
        const [read, place] = [parts[0], parts.at(-1)];
        const id = parts.slice(1, -1).join(':');
        const items = Number(read) === reads ? held.get(id) ?? [] : [];
        const from = Number(place) || 0;
        const end = from + BATCH;
        console.log(`[AppleMusic] Explore shelf ${id}: ${items.slice(from, end).length} further entries from place ${from}`);
        return { items: items.slice(from, end), ...(end < items.length ? { moreCursor: `${reads}:${id}:${end}` } : {}) };
    },
});
