import type {
    AudioQualityPreference,
    LoginState,
    OnlineMusicProvider,
    PersonalFmRequestOptions,
    ProviderCollection,
    ProviderExploreItem,
    ProviderExploreSection,
    ProviderPage,
    ProviderUser,
} from '../../../types/onlineMusic';
import type { SongResult, UnifiedSong } from '../../../types';
import { registerOnlineMusicProvider } from '../providerRegistry';
import { androidBridgeBase } from './androidBridgeFetch';
import { parsedAndroidLyrics } from './androidLyrics';

// src/services/onlineMusic/web/androidNetease.ts
// 网易云 provider（Android）：上游把网易云移出内置音源后，安卓注册表里没有它，
// 但原生桥（src/nativeBridge/api/folia.js + netease.js）里整套
// NeteaseCloudMusicApi 兼容路由还在：搜索 / 播放 / 歌词 / 扫码登录 / 用户歌单 / 推荐 / 探索。
// 这里把它们按 OnlineMusicProvider 接口接回宿主，请求经 androidBridgeFetch
// 的伪主机交给原生桥，Cookie 由桥自己保管（扫码确认时写入）。

type Raw = Record<string, unknown>;

const base = (): string => androidBridgeBase('netease');

const asRaw = (value: unknown): Raw => (
    value && typeof value === 'object' ? value as Raw : {}
);

const asList = (value: unknown): Raw[] => (
    Array.isArray(value) ? value.map(asRaw) : []
);

const text = (value: unknown): string => (value == null ? '' : String(value));

const api = async (path: string, params: Record<string, string | number> = {}): Promise<Raw> => {
    const query = new URLSearchParams(
        Object.entries(params).map(([key, value]) => [key, String(value)]),
    ).toString();
    const response = await fetch(`${base()}${path}${query ? `?${query}` : ''}`);
    const body = asRaw(await response.json().catch(() => ({})));
    if (!response.ok) {
        throw new Error(text(body.message) || `网易云请求失败（${response.status}）`);
    }
    return body;
};

const normalizeSong = (rawInput: unknown): UnifiedSong => {
    const raw = asRaw(rawInput);
    const artists = asList(raw.ar ?? raw.artists).map(artist => ({
        id: text(artist.id),
        name: text(artist.name),
    })).filter(artist => artist.name);
    const album = asRaw(raw.al ?? raw.album);
    const id = text(raw.id);
    return {
        id,
        name: text(raw.name),
        artists: artists.length > 0 ? artists : [{ id: '', name: '未知歌手' }],
        album: {
            id: text(album.id),
            name: text(album.name),
            coverUrl: text(album.picUrl) || undefined,
        },
        durationMs: Number(raw.dt ?? raw.duration ?? 0) || 0,
        fee: Number(raw.fee ?? 0) || undefined,
        sourceType: 'netease',
        sourceRef: { kind: 'online', providerId: 'netease', mediaId: id },
    };
};

const normalizeUser = (rawInput: unknown): ProviderUser => {
    const raw = asRaw(rawInput);
    return {
        id: text(raw.userId ?? raw.id),
        nickname: text(raw.nickname),
        avatarUrl: text(raw.avatarUrl) || undefined,
        backgroundUrl: text(raw.backgroundUrl) || undefined,
        vipType: Number(raw.vipType ?? 0) || undefined,
    };
};

const normalizeCollection = (rawInput: unknown): ProviderCollection => {
    const raw = asRaw(rawInput);
    return {
        providerId: 'netease',
        id: text(raw.id),
        name: text(raw.name),
        type: 'playlist',
        coverUrl: text(raw.coverImgUrl ?? raw.picUrl) || undefined,
        // 推荐歌单的文案在 copywriter、榜单的更新说明在 updateFrequency，都当描述用。
        description: text(raw.description ?? raw.copywriter ?? raw.updateFrequency) || undefined,
        trackCount: Number(raw.trackCount ?? 0) || undefined,
        playCount: Number(raw.playCount ?? 0) || undefined,
        ...(raw.creator ? { creator: normalizeUser(raw.creator) } : {}),
    };
};

const pageOf = <T,>(items: T[], total: number, limit: number, offset: number): ProviderPage<T> => ({
    items,
    total,
    hasMore: offset + items.length < total,
    nextOffset: offset + items.length,
});

// 桥回的是上游原始形状，各路由放列表的位置不一（data.dailySongs / data / result /
// playlists / list），按候选顺序取第一个非空数组，形状变了也不至于整栏空白。
const firstList = (...values: unknown[]): Raw[] => {
    for (const value of values) {
        if (Array.isArray(value) && value.length > 0) return value.map(asRaw);
    }
    return [];
};

const songsOf = (body: Raw): UnifiedSong[] => firstList(
    asRaw(body.data).dailySongs,
    body.dailySongs,
    asRaw(body.data).songs,
    body.songs,
    body.data,
    asRaw(body.result).songs,
    body.result,
).map(normalizeSong).filter(song => song.id && song.name);

const collectionsOf = (body: Raw): ProviderCollection[] => firstList(
    body.result,
    body.playlists,
    body.list,
    body.recommend,
    asRaw(body.data).playlists,
    body.data,
).map(normalizeCollection).filter(collection => collection.id && collection.name);

// 推荐类接口未登录或失败时回空列表而不是抛错：主页/探索页据此跳过对应栏，
// 不让一栏失败刷屏或拖垮整页。
const fetchDailySongs = async (refresh = false): Promise<UnifiedSong[]> => {
    try {
        return songsOf(await api('/recommend/songs', refresh ? { afresh: 'true' } : {}));
    } catch {
        return [];
    }
};

const fetchPersonalFm = async (options?: PersonalFmRequestOptions): Promise<UnifiedSong[]> => {
    try {
        return songsOf(await api('/personal_fm', {
            ...(options?.mode ? { mode: options.mode } : {}),
            ...(options?.submode ? { submode: options.submode } : {}),
        }));
    } catch {
        return [];
    }
};

const fetchRecommendedCollections = async (limit: number): Promise<ProviderCollection[]> => {
    try {
        return collectionsOf(await api('/personalized', { limit })).slice(0, limit);
    } catch {
        return [];
    }
};

const fetchLoginUser = async (): Promise<ProviderUser | null> => {
    const body = await api('/login/status');
    const data = asRaw(body.data);
    const profile = asRaw(data.profile);
    if (!data.account || !profile.userId) return null;
    return normalizeUser(profile);
};

// 探索页一栏：读不到或读回空就整栏跳过（回 null），不拖垮其余栏。
const exploreSection = async (
    id: string,
    title: string,
    load: () => Promise<ProviderExploreItem[]>,
): Promise<ProviderExploreSection | null> => {
    try {
        const items = await load();
        return items.length > 0 ? { id, title, items } : null;
    } catch {
        return null;
    }
};

const LEVEL_OF: Record<AudioQualityPreference, string> = {
    standard: 'standard',
    high: 'exhigh',
    ultra: 'exhigh',
    lossless: 'lossless',
    hires: 'hires',
};

export const createNeteaseAndroidProvider = (): OnlineMusicProvider => ({
    id: 'netease',
    displayName: '网易云音乐',
    shortName: '网易云',
    mark: { letter: '网', color: '#ec4141' },
    capabilities: {
        search: true,
        playback: true,
        lyrics: true,
        auth: true,
        userLibrary: true,
        playlists: true,
        albums: false,
        artists: false,
        recommendations: true,
        explore: true,
        mutations: false,
        wordByWordLyrics: true,
    },
    normalizeSong,
    normalizeUser,
    normalizeCollection: raw => normalizeCollection(raw),
    getSongPageUrl: song => `https://music.163.com/song?id=${song.id}`,
    search: {
        async searchSongs(query, limit, offset) {
            const body = await api('/cloudsearch', { keywords: query, type: 1, limit, offset });
            const result = asRaw(body.result);
            const songs = asList(result.songs).map(normalizeSong);
            return pageOf(songs, Number(result.songCount ?? songs.length) || songs.length, limit, offset);
        },
    },
    playback: {
        async getSongDetail(id) {
            const body = await api('/song/detail', { ids: String(id) });
            const song = asList(body.songs)[0];
            return song ? normalizeSong(song) : null;
        },
        async getSongDetails(ids) {
            if (ids.length === 0) return [];
            const body = await api('/song/detail', { ids: ids.join(',') });
            const byId = new Map(asList(body.songs).map(song => [text(song.id), normalizeSong(song)]));
            return ids.map(id => byId.get(String(id)) ?? null);
        },
        async getAudioSource(song: SongResult, quality: AudioQualityPreference) {
            const body = await api('/song/url/v1', {
                id: String(song.id),
                level: LEVEL_OF[quality] ?? 'exhigh',
            });
            const item = asList(body.data)[0];
            const url = text(item?.url);
            if (!url) return null;
            return {
                url,
                fetchedAt: Date.now(),
                quality,
                ...(item?.freeTrialInfo ? { preview: true } : {}),
            };
        },
    },
    lyrics: {
        async getLyrics(song: SongResult) {
            const body = await api('/lyric/new', { id: String(song.id) });
            return parsedAndroidLyrics({
                mainText: text(asRaw(body.lrc).lyric) || null,
                wordByWordText: text(asRaw(body.yrc).lyric) || null,
                translationText: text(asRaw(body.tlyric).lyric) || null,
            }, 'netease');
        },
    },
    auth: {
        getLoginStatus: fetchLoginUser,
        async logout() {
            await api('/logout').catch(() => undefined);
        },
        showsKeptAccountAtStart: true,
        async startLogin() {
            const body = await api('/login/qr/key');
            const key = text(asRaw(body.data).unikey);
            if (!key) throw new Error('获取网易云二维码失败');
            return key;
        },
        async createQr(key) {
            const body = await api('/login/qr/create', { key, qrimg: 'true' });
            const data = asRaw(body.data);
            return text(data.qrimg);
        },
        async checkLogin(key): Promise<LoginState> {
            const body = await api('/login/qr/check', { key });
            const code = Number(body.code ?? 0);
            // 网易云扫码状态：800 过期 / 801 待扫 / 802 已扫待确认 / 803 确认成功
            if (code === 803) return { state: 'confirmed' };
            if (code === 802) return { state: 'scanned' };
            if (code === 801) return { state: 'waiting' };
            if (code === 800) return { state: 'expired' };
            return { state: 'error', message: text(body.message) || undefined, transient: code === 0 };
        },
        getLoginTtlMs: () => 3 * 60 * 1000,
    },
    library: {
        async getUserPlaylists(userId, limit, offset) {
            const body = await api('/user/playlist', { uid: String(userId), limit, offset });
            const items = asList(body.playlist).map(normalizeCollection);
            return pageOf(items, items.length, limit, offset);
        },
    },
    catalog: {
        async getPlaylistTracks(id, limit, offset) {
            const body = await api('/playlist/track/all', { id: String(id) });
            const all = asList(body.songs).map(normalizeSong);
            const items = all.slice(offset, offset + limit);
            return pageOf(items, all.length, limit, offset);
        },
    },
    recommendations: {
        getDailySongs: fetchDailySongs,
        getPersonalFm: fetchPersonalFm,
        getRecommendedCollections: fetchRecommendedCollections,
    },
    explore: {
        // 四栏并行读、各自失败各自跳过；每日推荐要登录，未登录只跳过这一栏，
        // 推荐歌单 / 榜单 / 热门歌单是公开接口照常出。榜单卡片的 id 就是歌单 id，
        // 点开走 catalog.getPlaylistTracks。刷新即整页重读（refreshReadsAnew）。
        async getFeed() {
            const sections = await Promise.all([
                exploreSection('netease-daily-songs', '每日推荐', async () => {
                    if (!await fetchLoginUser().catch(() => null)) return [];
                    return (await fetchDailySongs()).map(song => ({ kind: 'song' as const, song }));
                }),
                exploreSection('netease-recommended-playlists', '推荐歌单', async () => (
                    (await fetchRecommendedCollections(12))
                        .map(collection => ({ kind: 'collection' as const, collection }))
                )),
                exploreSection('netease-toplists', '排行榜', async () => (
                    collectionsOf(await api('/toplist')).slice(0, 24)
                        .map(collection => ({ kind: 'collection' as const, collection }))
                )),
                exploreSection('netease-hot-playlists', '热门歌单', async () => (
                    collectionsOf(await api('/top/playlist', { cat: '全部', order: 'hot', limit: 12, offset: 0 }))
                        .map(collection => ({ kind: 'collection' as const, collection }))
                )),
            ]);
            return {
                sections: sections.filter((section): section is ProviderExploreSection => section !== null),
                refreshReadsAnew: true,
            };
        },
    },
});

/** 把网易云注册进宿主（Android 注册表调用）；回注册的音源 id。 */
export const registerNeteaseAndroid = (): string[] => {
    registerOnlineMusicProvider(createNeteaseAndroidProvider());
    return ['netease'];
};
