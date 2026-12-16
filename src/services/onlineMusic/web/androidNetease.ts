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
import { removeProviderSessionValue } from '../providerStorage';
import { androidBridgeBase } from './androidBridgeFetch';
import { parsedAndroidLyrics } from './androidLyrics';

// src/services/onlineMusic/web/androidNetease.ts
// 网易云 provider（Android）：上游把网易云移出内置音源后，安卓注册表里没有它，
// 但原生桥（src/nativeBridge/api/folia.js + netease.js）里整套
// NeteaseCloudMusicApi 兼容路由还在：搜索 / 播放 / 歌词 / 扫码登录 / 用户歌单 / 推荐 / 探索。
// 这里把它们按 OnlineMusicProvider 接口接回宿主，请求经 androidBridgeFetch
// 的伪主机交给原生桥，Cookie 由桥自己保管（扫码确认时写入、退出时由桥清掉）。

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

// 上游拿不到专辑/歌手时给 id 0：留着它，宿主会把「0」当真 id 去开专辑/歌手页。
const catalogId = (value: unknown): string => {
    const id = text(value);
    return id === '0' ? '' : id;
};

const normalizeSong = (rawInput: unknown): UnifiedSong => {
    const raw = asRaw(rawInput);
    const artists = asList(raw.ar ?? raw.artists).map(artist => ({
        id: catalogId(artist.id),
        name: text(artist.name),
    })).filter(artist => artist.name);
    const album = asRaw(raw.al ?? raw.album);
    const id = text(raw.id);
    return {
        id,
        name: text(raw.name),
        artists: artists.length > 0 ? artists : [{ id: '', name: '未知歌手' }],
        album: {
            id: catalogId(album.id),
            name: text(album.name),
            coverUrl: text(album.picUrl ?? album.coverUrl) || undefined,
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

// 歌单 / 专辑 / 歌手在桥里都是上游原始形状，字段名各说各的：封面 coverImgUrl（歌单）、
// picUrl（专辑）、img1v1Url（歌手）；曲数 trackCount（歌单）、size（专辑）、musicSize（歌手）。
// 一处认全，type 由调用方给（宿主按 type 决定点开走哪条 catalog 路）。
const normalizeCollection = (rawInput: unknown, type = 'playlist'): ProviderCollection => {
    const raw = asRaw(rawInput);
    const artists = asList(raw.artists).map(artist => ({
        id: catalogId(artist.id),
        name: text(artist.name),
    })).filter(artist => artist.name);
    const singleArtist = asRaw(raw.artist);
    if (artists.length === 0 && text(singleArtist.name)) {
        artists.push({ id: catalogId(singleArtist.id), name: text(singleArtist.name) });
    }
    const aliases = Array.isArray(raw.alias)
        ? raw.alias.map(text).filter(Boolean)
        : [];
    const publishedAt = Number(raw.publishTime ?? 0) || 0;
    return {
        providerId: 'netease',
        id: text(raw.id),
        name: text(raw.name),
        type,
        coverUrl: text(
            raw.coverImgUrl ?? raw.picUrl ?? raw.img1v1Url ?? raw.cover ?? raw.avatar ?? raw.blurPicUrl,
        ) || undefined,
        // 推荐歌单的文案在 copywriter、榜单的更新说明在 updateFrequency、
        // 专辑/歌手简介在 description / briefDesc，都当描述用。
        description: text(
            raw.description ?? raw.briefDesc ?? raw.copywriter ?? raw.updateFrequency,
        ) || undefined,
        trackCount: Number(raw.trackCount ?? raw.size ?? raw.musicSize ?? raw.songCount ?? 0) || undefined,
        albumCount: Number(raw.albumSize ?? raw.albumCount ?? 0) || undefined,
        playCount: Number(raw.playCount ?? 0) || undefined,
        ...(artists.length > 0 ? { artists } : {}),
        ...(aliases.length > 0 ? { aliases } : {}),
        ...(publishedAt > 0 ? { publishedAt } : {}),
        ...(text(raw.company) ? { publisher: text(raw.company) } : {}),
        ...(raw.creator ? { creator: normalizeUser(raw.creator) } : {}),
    };
};

const normalizeAlbum = (rawInput: unknown): ProviderCollection => normalizeCollection(rawInput, 'album');

const normalizeArtist = (rawInput: unknown): ProviderCollection => normalizeCollection(rawInput, 'artist');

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

// 退出：先丢页面侧存的旧会话（老版本把 cookie 存成 online_provider:netease:cookie
// 随请求带回桥，留着它退出后还会被当登录凭据），再让桥清它保管的那份
// （原生 cookie 罐 + 桥存储，见桥的退出处理）。
// 本地这份必须在第一次等待之前丢（宿主契约：账号一下屏就有人来问登录状态）。
const logoutSession = async (): Promise<void> => {
    removeProviderSessionValue('netease', 'cookie', ['netease_cookie', 'netease_anonymous_cookie']);
    await api('/logout').catch(() => undefined);
};

// 喜欢列表：桥 /likelist 一次回全部 id（loggedIn 区分未登录与真的没喜欢过）。
// 未登录不是空列表——回空会让宿主把手上的红心清掉，所以读不到就抛，
// 宿主据此保留红心（见 accountRead 的喜欢读取规则）；数目读不到回 null，宿主不读整份。
const fetchLikedSongIds = async (): Promise<string[]> => {
    const body = await api('/likelist');
    if (body.loggedIn === false) throw new Error('网易云未登录');
    const code = Number(body.code ?? 200);
    if (code !== 200) throw new Error(text(body.message) || `网易云喜欢列表读取失败（${code}）`);
    return (Array.isArray(body.ids) ? body.ids : [])
        .map(id => text(id))
        .filter(id => id && id !== '0');
};

// 专辑详情与曲目在桥里是同一条 /album（上游 /api/v1/album/{id} 一次回 album + songs）。
const fetchAlbum = async (id: string): Promise<{ album: Raw; songs: UnifiedSong[] }> => {
    const body = await api('/album', { id });
    const album = asRaw(body.album);
    const songs = asList(body.songs).map(normalizeSong)
        .filter(song => song.id && song.name)
        .map(song => ({
            ...song,
            album: {
                id: song.album.id || text(album.id) || id,
                name: song.album.name || text(album.name),
                coverUrl: song.album.coverUrl || text(album.picUrl) || undefined,
            },
        }));
    return { album, songs };
};

// 歌手详情形状：桥 /artist/detail 透传上游 /api/artist/head/info/get，
// 歌手在 data.artist；旧形状 artist / data 本身也认，免得上游挪字段整页空白。
const artistRawOf = (body: Raw): Raw => {
    const data = asRaw(body.data);
    const nested = asRaw(data.artist);
    if (text(nested.name)) return nested;
    const direct = asRaw(body.artist);
    if (text(direct.name)) return direct;
    return text(data.name) ? data : nested;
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
        albums: true,
        artists: true,
        recommendations: true,
        explore: true,
        mutations: true,
        // 红心要 mutations + likes + mutations.likeSong 三样齐（omni.sourceHasLikes）。
        likes: true,
        userAlbums: true,
        wordByWordLyrics: true,
    },
    normalizeSong,
    normalizeUser,
    normalizeCollection: (raw, type) => normalizeCollection(raw, type),
    getSongPageUrl: song => `https://music.163.com/song?id=${song.id}`,
    search: {
        async searchSongs(query, limit, offset) {
            const body = await api('/cloudsearch', { keywords: query, type: 1, limit, offset });
            const result = asRaw(body.result);
            const songs = asList(result.songs).map(normalizeSong);
            return pageOf(songs, Number(result.songCount ?? songs.length) || songs.length, limit, offset);
        },
        // cloudsearch 的 type：10 专辑 / 1000 歌单（桥 handleSearch 按 type 转发）。
        async searchAlbums(query, limit, offset) {
            const body = await api('/cloudsearch', { keywords: query, type: 10, limit, offset });
            const result = asRaw(body.result);
            const albums = asList(result.albums).map(normalizeAlbum)
                .filter(album => album.id && album.name);
            return pageOf(albums, Number(result.albumCount ?? albums.length) || albums.length, limit, offset);
        },
        async searchPlaylists(query, limit, offset) {
            const body = await api('/cloudsearch', { keywords: query, type: 1000, limit, offset });
            const result = asRaw(body.result);
            const playlists = asList(result.playlists).map(raw => normalizeCollection(raw))
                .filter(playlist => playlist.id && playlist.name);
            return pageOf(
                playlists,
                Number(result.playlistCount ?? playlists.length) || playlists.length,
                limit,
                offset,
            );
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
        logout: logoutSession,
        // 平台说没人登录、账号要下屏时，死会话一并清掉，免得残留 cookie
        // 下次启动又被桥读成「待确认资料的登录态」。
        signInRanOut: logoutSession,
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
            const items = asList(body.playlist).map(raw => normalizeCollection(raw));
            return pageOf(items, items.length, limit, offset);
        },
        // /likelist 一次回全部喜欢 id，没有分页，所以 whole 恒真。
        async getLikedSongIds() {
            return { ids: await fetchLikedSongIds(), whole: true };
        },
        // 数目只能从同一份列表数（上游没有单独的计数接口）：一次请求，
        // 不缓存——宿主拿它和手上的数目比，缓存的旧数目会把别处的改动盖住。
        async getLikedSongCount() {
            try {
                return (await fetchLikedSongIds()).length;
            } catch {
                return null;
            }
        },
        // 专辑栏显示推荐/新专辑（桥 /album/new，上游 albums + total，免登录），
        // 不再是账号收藏专辑：收藏通常只有几张，页面太空（用户 2026-12-16 要求）。
        async getUserAlbums(_userId, limit, offset) {
            const body = await api('/album/new', { limit, offset });
            const items = asList(body.albums ?? body.data).map(normalizeAlbum)
                .filter(album => album.id && album.name);
            const code = Number(body.code ?? 200);
            if (items.length === 0 && code !== 200) {
                throw new Error(text(body.message) || `网易云推荐专辑读取失败（${code}）`);
            }
            const total = Number(body.total ?? body.count ?? 0) || offset + items.length;
            return pageOf(items, total, limit, offset);
        },
    },
    catalog: {
        async getPlaylistTracks(id, limit, offset) {
            const body = await api('/playlist/track/all', { id: String(id) });
            const all = asList(body.songs).map(normalizeSong);
            const items = all.slice(offset, offset + limit);
            return pageOf(items, all.length, limit, offset);
        },
        async getAlbumDetail(id, collection) {
            const { album, songs } = await fetchAlbum(String(id));
            if (!text(album.name)) return collection ?? null;
            const detail = normalizeAlbum({ ...album, id: text(album.id) || String(id) });
            const coverUrl = detail.coverUrl || collection?.coverUrl;
            const description = detail.description || collection?.description;
            const trackCount = detail.trackCount || songs.length || collection?.trackCount;
            const artists = detail.artists?.length ? detail.artists : collection?.artists;
            return {
                ...detail,
                ...(coverUrl ? { coverUrl } : {}),
                ...(description ? { description } : {}),
                ...(trackCount ? { trackCount } : {}),
                ...(artists?.length ? { artists } : {}),
            };
        },
        // /album 一次回整张专辑，页窗本地切（与歌单曲目同一种处理）。
        async getAlbumTracks(id, limit = 50, offset = 0) {
            const { songs } = await fetchAlbum(String(id));
            const items = songs.slice(offset, offset + limit);
            return pageOf(items, songs.length, limit, offset);
        },
        async getArtistDetail(id) {
            const artistId = String(id);
            if (!artistId || artistId === '0') return null;
            const raw = artistRawOf(await api('/artist/detail', { id: artistId }));
            if (!text(raw.name)) return null;
            return normalizeArtist({ ...raw, id: text(raw.id) || artistId });
        },
        async getArtistSongs(id, limit, offset) {
            const body = await api('/artist/songs', {
                id: String(id), limit, offset, order: 'hot',
            });
            const items = asList(body.songs).map(normalizeSong)
                .filter(song => song.id && song.name);
            const total = Number(body.total ?? 0) || 0;
            const nextOffset = offset + items.length;
            return {
                items,
                ...(total > 0 ? { total } : {}),
                // 上游 more 是准信；没给 more 时才按 total / 满页推。
                hasMore: items.length > 0 && (typeof body.more === 'boolean'
                    ? body.more
                    : total > 0 ? nextOffset < total : items.length >= limit),
                nextOffset,
            };
        },
        async getArtistAlbums(id, limit, offset) {
            const body = await api('/artist/album', { id: String(id), limit, offset });
            const items = asList(body.hotAlbums).map(normalizeAlbum)
                .filter(album => album.id && album.name);
            return {
                items,
                hasMore: items.length > 0 && body.more === true,
                nextOffset: offset + items.length,
            };
        },
    },
    mutations: {
        // 桥 /like 走 handleSongLike：写完用 like/check 复查，没写进去回 error，
        // 不假报成功。未登录回 LOGIN_REQUIRED——抛错让宿主把红心退回去并提示，
        // 静默成功只会让界面和账号里的喜欢列表对不上。
        async likeSong(song, liked) {
            const id = typeof song === 'object' ? text(song.id) : text(song);
            if (!id) throw new Error('缺少歌曲 id');
            const body = await api('/like', { id, like: String(liked) });
            if (body.error || body.loggedIn === false) {
                throw new Error(body.error === 'LOGIN_REQUIRED' || body.loggedIn === false
                    ? '网易云未登录，无法收藏'
                    : text(body.message) || text(body.error) || '网易云收藏失败');
            }
            if (typeof body.liked === 'boolean' && body.liked !== liked) {
                throw new Error('网易云收藏没有生效');
            }
        },
    },
    recommendations: {
        getDailySongs: fetchDailySongs,
        getPersonalFm: fetchPersonalFm,
        getRecommendedCollections: fetchRecommendedCollections,
    },
    explore: {
        // 五栏并行读、各自失败各自跳过；每日推荐与收藏专辑要登录，未登录只跳过这两栏，
        // 推荐歌单 / 榜单 / 热门歌单是公开接口照常出。榜单卡片的 id 就是歌单 id，
        // 点开走 catalog.getPlaylistTracks；收藏专辑卡片是 album 类型，点开走专辑详情。
        // 刷新即整页重读（refreshReadsAnew）。
        async getFeed() {
            const sections = await Promise.all([
                exploreSection('netease-daily-songs', '每日推荐', async () => {
                    if (!await fetchLoginUser().catch(() => null)) return [];
                    return (await fetchDailySongs()).map(song => ({ kind: 'song' as const, song }));
                }),
                // 主页专辑栏已改成新专辑（554），收藏专辑的入口补在这里：
                // 桥 /album/sublist 是账号收藏列表，未登录/为空整栏不出。
                exploreSection('netease-collected-albums', '我收藏的专辑', async () => {
                    if (!await fetchLoginUser().catch(() => null)) return [];
                    const body = await api('/album/sublist', { limit: 24, offset: 0 });
                    return asList(body.data ?? body.albums).map(normalizeAlbum)
                        .filter(album => album.id && album.name)
                        .map(collection => ({ kind: 'collection' as const, collection }));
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
