import type {
    FoliumSourceCollection, FoliumSourceExplore, FoliumSourceExploreItem, FoliumSourceExploreSection, FoliumText,
} from '@folia/folium';
import { requestBodian } from './bodianTransport';
import { bodianRecord, normalizeBodianCollection, normalizeBodianSong } from './bodianNormalize';

// sources/bodian/client/bodianExplore.ts
// 波点的探索页（explore@1）：平台自己的推荐面拼成几栏——首页 AI 歌单（home_module 1 +
// ai_playlist_detail，与推荐页签同一批）、发现页推荐歌单的分组（recommendations，
// service/finds/playlist，分组标题照平台给的）、私人 FM 的一批歌（personal_fm）。
// 没有单独的排行榜接口可用（bodian-music-api 0.1.2 的操作表里只有这几条推荐面），不拿搜索充数。
// 一栏一次交一批，余下的留在本模块里给「更多」；游标带读取序号，旧游标答空。
// 「换一批」从头重读（refreshReadsAnew）：FM 每读一次换一批歌，其余两栏也跟着平台当时的答复走。

const BATCH = 12;
const DISCOVER_MODULE_ID = 1;

type BodianDiscoverDetail = { title?: unknown; subTitle?: unknown; musicList?: unknown[] };

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value as unknown[] : []);

const normalizeDiscoverCollection = (detail: BodianDiscoverDetail, index: number, fallbackTitle?: unknown): FoliumSourceCollection => {
    const songs = listOf(detail.musicList).flatMap(raw => {
        try { return [normalizeBodianSong(raw)]; } catch { return []; }
    });
    return {
        id: `discover-${index}`,
        type: 'playlist',
        name: String(detail.title || fallbackTitle || `Discover ${index + 1}`),
        coverUrl: songs.at(0)?.album?.coverUrl || '',
        description: String(detail.subTitle || '「为你量身打造的专属歌单」'),
        trackCount: songs.length,
        data: { discoverIndex: index },
    };
};

/** 首页 AI 歌单（「潮趣日推」一类）；读不到时回空，不拖累其余推荐。推荐页签与探索页共用。 */
export async function getBodianDiscoverCollections(): Promise<FoliumSourceCollection[]> {
    try {
        const module = await requestBodian<{ songList?: unknown }>('home_module', { moduleId: DISCOVER_MODULE_ID });
        const results = await Promise.allSettled(listOf(module.songList).map(async (raw) => {
            const card = bodianRecord(raw) as { id?: unknown; title?: unknown };
            const index = Number(card.id);
            if (!Number.isInteger(index) || index < 0) return null;
            const detail = await requestBodian<BodianDiscoverDetail>('ai_playlist_detail', { index });
            return normalizeDiscoverCollection(detail, index, card.title);
        }));
        return results.flatMap(result => result.status === 'fulfilled' && result.value ? [result.value] : []);
    } catch {
        return [];
    }
}

const collectionItems = (raw: unknown[]): FoliumSourceExploreItem[] => {
    const seen = new Set<string>();
    return raw.flatMap(item => {
        try {
            const collection = normalizeBodianCollection(item);
            if (!collection.id || !collection.name || seen.has(collection.id)) return [];
            seen.add(collection.id);
            return [{ kind: 'collection', collection } as FoliumSourceExploreItem];
        } catch { return []; }
    });
};

// 一次读取各栏持有的整份条目；游标只在下一次从头读之前有效。
let reads = 0;
let held = new Map<string, FoliumSourceExploreItem[]>();

const section = (id: string, title: FoliumText, items: FoliumSourceExploreItem[]): FoliumSourceExploreSection | null => {
    if (items.length === 0) return null;
    held.set(id, items);
    return {
        id, title, items: items.slice(0, BATCH),
        ...(items.length > BATCH ? { moreCursor: `${reads}:${id}:${BATCH}` } : {}),
    };
};

/** 波点的探索页；`text` 是模组语言表的键（env.text）。 */
export const createBodianExplore = (text: (key: string) => FoliumText): FoliumSourceExplore => ({
    async getFeed(cursor) {
        if (cursor) {
            // 本页声明了 refreshReadsAnew，宿主不会拿游标来要下一页；真来了也只答空，不重读。
            console.log('[Bodian] Explore page: further shelves asked for; this page is read anew instead');
            return { sections: [] };
        }
        reads += 1;
        held = new Map();
        const failures: unknown[] = [];
        const part = async <T>(read: () => Promise<T>, none: T): Promise<T> => {
            try { return await read(); } catch (error) { failures.push(error); return none; }
        };
        const [discover, groups, fm] = await Promise.all([
            getBodianDiscoverCollections(),
            part(async () => listOf((await requestBodian<{ lists?: unknown }>('recommendations')).lists), [] as unknown[]),
            part(async () => listOf((await requestBodian<{ musicList?: unknown }>('personal_fm')).musicList), [] as unknown[]),
        ]);
        const sections: FoliumSourceExploreSection[] = [];
        const discoverSection = section('bodian-discover', text('explore.discover'),
            discover.map(collection => ({ kind: 'collection', collection })));
        if (discoverSection) sections.push(discoverSection);
        groups.forEach((raw, index) => {
            const group = bodianRecord(raw);
            const title = [group.title, group.name, group.subTitle].find(value => typeof value === 'string' && value.trim());
            const made = section(`bodian-recommended-${index}`,
                typeof title === 'string' ? title.trim() : text('explore.recommendedPlaylists'),
                collectionItems(listOf(group.playLists)));
            if (made) sections.push(made);
        });
        const fmSongs = fm.flatMap(raw => {
            try { return [normalizeBodianSong(raw)]; } catch { return []; }
        });
        const fmSection = section('bodian-personal-fm', text('explore.forYou'),
            fmSongs.map(song => ({ kind: 'song', song })));
        if (fmSection) sections.push(fmSection);
        console.log(`[Bodian] Explore page: ${sections.length} shelves, ${sections.reduce((sum, shelf) => sum + shelf.items.length, 0)} entries`);
        if (sections.length === 0 && failures.length > 0) {
            // 全都读不到才报失败；没登录时优雅降级为空页，不把登录错误抛给探索页。
            const codes = failures.map(error => (error as { code?: unknown })?.code);
            if (!codes.every(code => code === 'auth-required')) throw failures[0];
            console.log('[Bodian] Explore page: nothing read without a sign-in; an empty page is given');
        }
        return { sections, refreshReadsAnew: true };
    },
    async getSectionItems(cursor) {
        const [read, id, place] = String(cursor).split(':');
        const items = Number(read) === reads ? held.get(id) ?? [] : [];
        const from = Number(place) || 0;
        const end = from + BATCH;
        console.log(`[Bodian] Explore shelf ${id}: ${items.slice(from, end).length} further entries from place ${from}`);
        return { items: items.slice(from, end), ...(end < items.length ? { moreCursor: `${reads}:${id}:${end}` } : {}) };
    },
});
