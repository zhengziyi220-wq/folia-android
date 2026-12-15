import type {
    AudioQualityPreference,
    LoginState,
    OnlineMusicProvider,
    ProviderCollection,
    ProviderPage,
    ProviderUser,
} from '../../../types/onlineMusic';
import type { SongResult, UnifiedSong } from '../../../types';
import { registerOnlineMusicProvider } from '../providerRegistry';
import { androidBridgeBase } from './androidBridgeFetch';

// src/services/onlineMusic/web/androidNetease.ts
// 网易云 provider（Android）：上游把网易云移出内置音源后，安卓注册表里没有它，
// 但原生桥（src/nativeBridge/api/folia.js + netease.js）里整套
// NeteaseCloudMusicApi 兼容路由还在：搜索 / 播放 / 歌词 / 扫码登录 / 用户歌单。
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
        description: text(raw.description) || undefined,
        trackCount: Number(raw.trackCount ?? 0) || undefined,
    };
};

const pageOf = <T,>(items: T[], total: number, limit: number, offset: number): ProviderPage<T> => ({
    items,
    total,
    hasMore: offset + items.length < total,
    nextOffset: offset + items.length,
});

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
        recommendations: false,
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
            const mainText = text(asRaw(body.lrc).lyric) || null;
            const wordByWordText = text(asRaw(body.yrc).lyric) || null;
            const translationText = text(asRaw(body.tlyric).lyric) || null;
            return {
                lyrics: null,
                mainText,
                wordByWordText,
                translationText,
                isPureMusic: !mainText && !wordByWordText,
            };
        },
    },
    auth: {
        async getLoginStatus() {
            const body = await api('/login/status');
            const data = asRaw(body.data);
            const profile = asRaw(data.profile);
            if (!data.account || !profile.userId) return null;
            return normalizeUser(profile);
        },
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
});

/** 把网易云注册进宿主（Android 注册表调用）；回注册的音源 id。 */
export const registerNeteaseAndroid = (): string[] => {
    registerOnlineMusicProvider(createNeteaseAndroidProvider());
    return ['netease'];
};
