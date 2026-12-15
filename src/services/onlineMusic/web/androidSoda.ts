import type {
    AudioQualityPreference,
    LoginState,
    OnlineMusicProvider,
    ProviderCollection,
    ProviderExploreSection,
    ProviderPage,
    ProviderUser,
} from '../../../types/onlineMusic';
import type { SongResult, UnifiedSong } from '../../../types';
import { registerOnlineMusicProvider } from '../providerRegistry';
import { requestFoliaExtension } from '../../foliaExtensionBridge';
import { nativeHttpGetText } from './androidNativeHttp';
import { parsedAndroidLyrics } from './androidLyrics';

// src/services/onlineMusic/web/androidSoda.ts
// 汽水 provider（Android，上游没有的移植接线）：扫码登录后走原生桥的车机协议
// （src/nativeBridge/api/qishui.js，provider='qishui' 的 operation 通道）：关键词搜索、
// 完整播放、歌词、用户歌单、推荐（feed/feed_modes 接探索页与私人 FM）。未登录或桥失败时
// 回退免登录 SEO 路线（beta-luna seo_track）：
// 搜索框粘贴分享链接 / track_id 解析一首，播放是试听流。SEO 接口形状源自 YUMI 的
// SourceHub.resolveSoda/seoTrack/playSoda/sodaLyric，请求经原生 httpRequest 带 Referer。

const REFERER = { Referer: 'https://www.qishui.com/' };
const SEO_BASE = 'https://beta-luna.douyin.com/luna/h5/seo_track';

type Raw = Record<string, unknown>;

const asRaw = (value: unknown): Raw => (
    value && typeof value === 'object' ? value as Raw : {}
);

const asList = (value: unknown): Raw[] => (
    Array.isArray(value) ? value.map(asRaw) : []
);

const text = (value: unknown): string => (value == null ? '' : String(value));

const pageOf = <T,>(items: T[], total: number, limit: number, offset: number): ProviderPage<T> => ({
    items,
    total,
    hasMore: offset + items.length < total,
    nextOffset: offset + items.length,
});

// ── 原生桥（车机协议） ────────────────────────────────────────────────────────

class BridgeError extends Error {
    code: string;
    constructor(code: string, message: string) {
        super(message);
        this.code = code;
    }
}

/** 调桥的一个 qishui operation；桥回 {ok,data} / {ok:false,error:{code,message}}。 */
const bridge = async (operation: string, params: Record<string, unknown> = {}): Promise<unknown> => {
    const answer = asRaw(await requestFoliaExtension({
        provider: 'qishui',
        operation,
        params,
    }));
    if (answer.ok !== true) {
        const error = asRaw(answer.error);
        throw new BridgeError(text(error.code) || 'unavailable', text(error.message) || '汽水请求失败');
    }
    return answer.data;
};

const coverUrlOf = (holder: Raw): string => {
    const cover = asRaw(holder.url_cover ?? holder.cover);
    const urls = Array.isArray(cover.urls) ? cover.urls.map(text).filter(Boolean) : [];
    let url = urls[0] ?? text(holder.cover_url ?? holder.coverUrl ?? holder.pic_url);
    const uri = text(cover.uri);
    if (url && uri && !url.includes(uri)) url += uri;
    if (url && !url.includes('~')) url += '~c5_300x300.jpg';
    return url;
};

const artistOf = (raw: Raw): { id: string; name: string } => {
    const base = asRaw(raw.base_info);
    return {
        id: text(raw.id ?? base.id),
        name: text(raw.name ?? base.name),
    };
};

/** 桥的 publicTrack：{id, base_info, related_info, display_info, commerce_info}。 */
const normalizeBridgeTrack = (rawInput: unknown): UnifiedSong => {
    const raw = asRaw(rawInput);
    const base = asRaw(raw.base_info);
    const related = asRaw(raw.related_info);
    const display = asRaw(raw.display_info);
    const id = text(raw.id ?? base.id);
    const artists = asList(related.artists ?? base.artists ?? display.artists)
        .map(artistOf)
        .filter(artist => artist.name);
    const album = asRaw(related.album ?? base.album);
    const albumBase = asRaw(album.base_info);
    let durationMs = Number(base.duration ?? base.duration_ms ?? raw.duration ?? 0) || 0;
    if (durationMs > 0 && durationMs < 1000) durationMs *= 1000;
    return {
        id,
        name: text(base.name ?? base.title ?? raw.name) || '汽水音乐曲目',
        artists: artists.length > 0 ? artists : [{ id: '', name: '未知歌手' }],
        album: {
            id: text(album.id ?? albumBase.id),
            name: text(album.name ?? albumBase.name),
            coverUrl: coverUrlOf(album) || coverUrlOf(display) || coverUrlOf(base) || undefined,
        },
        durationMs,
        sourceRef: { kind: 'online', providerId: 'soda', mediaId: id },
    };
};

const normalizeUser = (rawInput: unknown): ProviderUser => {
    const raw = asRaw(rawInput);
    return {
        id: text(raw.id),
        nickname: text(raw.nickname),
        avatarUrl: text(raw.avatar) || undefined,
        vipType: raw.isVip === true ? 1 : undefined,
    };
};

const normalizeCollection = (rawInput: unknown): ProviderCollection => {
    const raw = asRaw(rawInput);
    const base = asRaw(raw.base_info);
    const ownerId = text(base.owner_id ?? raw.ownerId);
    return {
        providerId: 'soda',
        id: text(base.id ?? raw.id),
        name: text(base.name ?? raw.name),
        type: 'playlist',
        coverUrl: coverUrlOf(raw) || coverUrlOf(base) || undefined,
        trackCount: Number(base.track_count ?? base.track_cnt ?? base.media_count ?? 0) || undefined,
        isOwned: raw.isOwned === true,
        // playlist_tracks 要 owner_id 才能翻页；type=1 是「我喜欢」。
        providerData: { ownerId, liked: Number(base.type) === 1 },
    };
};

// ── SEO 回退（免登录） ────────────────────────────────────────────────────────

const TRACK_ID_PATTERN = /(?:track_id=|\/track\/)(\d{10,})/;

/** 从分享链接 / track_id= / 纯数字 ID 里认出汽水曲目 id；认不出回 null。 */
const extractTrackId = async (input: string): Promise<string | null> => {
    const trimmed = input.trim();
    const direct = TRACK_ID_PATTERN.exec(trimmed);
    if (direct) return direct[1];
    if (/^\d{10,}$/.test(trimmed)) return trimmed;
    if (/^https?:\/\//.test(trimmed)) {
        // 分享短链的落地页 HTML 里带 track_id。
        const html = await nativeHttpGetText(trimmed, REFERER, 8000).catch(() => '');
        return TRACK_ID_PATTERN.exec(html)?.[1] ?? null;
    }
    return null;
};

const seoTrack = async (id: string): Promise<Raw> => {
    const body = await nativeHttpGetText(
        `${SEO_BASE}?track_id=${encodeURIComponent(id)}&device_platform=web`,
        REFERER,
        8000,
    );
    const root = asRaw(JSON.parse(body));
    const track = asRaw(asRaw(root.seo_track).track);
    if (!text(track.id)) throw new Error('未找到该汽水音乐曲目');
    return root;
};

const durationMsOf = (track: Raw): number => {
    let duration = Number(track.duration) || 0;
    if (duration > 0 && duration < 1000) duration *= 1000;
    return duration;
};

const normalizeSeoTrack = (id: string, track: Raw): UnifiedSong => {
    const artists = asList(track.artists)
        .map(artist => ({ id: text(artist.id), name: text(artist.name) }))
        .filter(artist => artist.name);
    const album = asRaw(track.album);
    return {
        id,
        name: text(track.name) || '汽水音乐曲目',
        artists: artists.length > 0 ? artists : [{ id: '', name: '未知歌手' }],
        album: {
            id: text(album.id),
            name: text(album.name),
            coverUrl: coverUrlOf(album) || undefined,
        },
        durationMs: durationMsOf(track),
        sourceRef: { kind: 'online', providerId: 'soda', mediaId: id },
    };
};

/** normalizeSong 两种形状都认：桥的 publicTrack（有 base_info）和 SEO 的 track。 */
const normalizeSong = (rawInput: unknown): UnifiedSong => {
    const raw = asRaw(rawInput);
    return raw.base_info ? normalizeBridgeTrack(raw) : normalizeSeoTrack(text(raw.id), raw);
};

/** [startMs,durMs]逐字<标签> 格式转行级 LRC（SEO 与桥 lyric_info 同一种）。 */
const convertSodaLyric = (raw: string): string => raw
    .split('\n')
    .map((line) => {
        const match = /^\[(\d+),(\d+)\](.*)$/.exec(line.trim());
        if (!match) return '';
        const start = Number(match[1]);
        const lyricText = match[3].replace(/<[^>]*>/g, '');
        const mm = String(Math.floor(start / 60000)).padStart(2, '0');
        const ss = String(Math.floor((start % 60000) / 1000)).padStart(2, '0');
        const cs = String(Math.floor((start % 1000) / 10)).padStart(2, '0');
        return `[${mm}:${ss}.${cs}]${lyricText}`;
    })
    .filter(Boolean)
    .join('\n');

/** 桥 lyrics 回 display_info.lyric_info，形状不定：字符串 / {content} / 句子数组都认。 */
const lyricTextOf = (lyricInfo: unknown): string | null => {
    if (typeof lyricInfo === 'string') {
        return convertSodaLyric(lyricInfo) || (lyricInfo.includes('[') ? lyricInfo : null);
    }
    const info = asRaw(lyricInfo);
    const raw = text(info.content ?? info.lyric ?? info.text);
    if (raw) return convertSodaLyric(raw) || (raw.includes('[') ? raw : null);
    const sentences = asList(info.sentences ?? info.lines);
    if (sentences.length > 0) {
        const lrc = sentences.map((sentence) => {
            const start = Number(sentence.start_ms ?? sentence.startMs ?? sentence.start ?? 0) || 0;
            const words = asList(sentence.words).map(word => text(word.text ?? word.word)).join('');
            const line = text(sentence.text ?? sentence.line ?? sentence.content) || words;
            if (!line) return '';
            const mm = String(Math.floor(start / 60000)).padStart(2, '0');
            const ss = String(Math.floor((start % 60000) / 1000)).padStart(2, '0');
            const cs = String(Math.floor((start % 1000) / 10)).padStart(2, '0');
            return `[${mm}:${ss}.${cs}]${line.replace(/<[^>]*>/g, '')}`;
        }).filter(Boolean).join('\n');
        return lrc || null;
    }
    return null;
};

const seoAudioSource = async (id: string, quality: AudioQualityPreference) => {
    const root = await seoTrack(id);
    const infoUrl = text(asRaw(root.track_player).url_player_info);
    if (!infoUrl) return null;
    const info = asRaw(JSON.parse(await nativeHttpGetText(infoUrl, REFERER, 8000)));
    const list = asList(asRaw(asRaw(info.Result).Data).PlayInfoList);
    let best: Raw | null = null;
    let bestSize = -1;
    for (const item of list) {
        const url = text(item.MainPlayUrl) || text(item.BackupPlayUrl);
        if (!url) continue;
        const size = Number(item.Size) || 0;
        if (size > bestSize) {
            bestSize = size;
            best = item;
        }
    }
    if (!best) return null;
    const url = text(best.MainPlayUrl) || text(best.BackupPlayUrl);
    const durationMs = durationMsOf(asRaw(asRaw(root.seo_track).track));
    // seo 只给试听流：整曲时长明显对不上文件大小的就是试听片段，标 preview 交宿主决定。
    const preview = durationMs > 60000 && bestSize > 0 && bestSize < (durationMs / 1000) * 8000;
    return {
        url,
        fetchedAt: Date.now(),
        quality,
        ...(preview ? { preview: true } : {}),
    };
};

const QUALITY_OF: Record<AudioQualityPreference, string> = {
    standard: 'standard',
    high: 'high',
    ultra: 'high',
    lossless: 'lossless',
    hires: 'hires',
};

// ── 推荐（桥 feed / feed_modes） ───────────────────────────────────────────────
// 桥的 feed 是无游标的推荐流：入参 scene（feed_modes 的 scene_mode_id）/ queue / first /
// limit，桥内按 queue+scene 记队列状态，同一队列连着调就是下一批，first=true 或换了
// scene 则按首请求重开一流；回 {items: publicTrack[], hasMore}。feed_modes 回扁平的
// [{id, name, group, coverUrl}]。两者都不要求登录（桥用公共 client token，登录时带
// user_id 个性化），未登录拿到的是公开推荐；失败时探索页回空、私人 FM 回空，不抛错。

const EXPLORE_BATCH = 12;
const EXPLORE_FIRST_PAGE_MODES = 2;
const EXPLORE_MODES_PER_PAGE = 3;
const EXPLORE_MAX_MODES = 30;
// 一栏在一次读取里最多交几批：交完「换一批」才会重读整页，而不是永远续这一栏。
const EXPLORE_MAX_BATCHES = 6;
const FM_BATCH = 20;

interface SodaFeedMode {
    id: string;
    name: string;
    group: string;
}

interface SodaFeedBatch {
    songs: UnifiedSong[];
    hasMore: boolean;
}

/** 一次探索页读取的状态：模式清单供游标分页，seen 记各栏已交过的歌防重复。 */
interface SodaExploreRead {
    seq: number;
    modes: SodaFeedMode[];
    seen: Map<string, Set<string>>;
}

let exploreSeq = 0;
let currentExploreRead: SodaExploreRead | null = null;
let lastFeedWarnAt = 0;

/** 推荐读失败只留一条节流过的日志：探索页/FM 反复刷新时不刷屏。 */
const warnFeed = (where: string, error: unknown): void => {
    const now = Date.now();
    if (now - lastFeedWarnAt < 60_000) return;
    lastFeedWarnAt = now;
    console.warn(`[Soda] ${where} feed failed`, error);
};

const fetchFeedBatch = async (
    scene: string | null,
    queue: 'explore' | 'fm',
    limit: number,
    first = false,
): Promise<SodaFeedBatch> => {
    const data = asRaw(await bridge('feed', {
        queue,
        limit,
        ...(scene ? { scene } : {}),
        ...(first ? { first: true } : {}),
    }));
    const seen = new Set<string>();
    const songs = asList(data.items)
        .map(normalizeBridgeTrack)
        .filter((song) => {
            if (!song.id || seen.has(song.id)) return false;
            seen.add(song.id);
            return true;
        });
    return { songs, hasMore: data.hasMore === true };
};

const fetchFeedModes = async (): Promise<SodaFeedMode[]> => {
    const data = await bridge('feed_modes');
    const seen = new Set<string>();
    const modes: SodaFeedMode[] = [];
    for (const row of asList(data)) {
        const id = text(row.id);
        if (!/^\d+$/.test(id) || seen.has(id)) continue;
        seen.add(id);
        modes.push({ id, name: text(row.name), group: text(row.group) });
        if (modes.length >= EXPLORE_MAX_MODES) break;
    }
    return modes;
};

const exploreSectionId = (scene: string | null): string => (
    scene ? `soda:feed:scene:${scene}` : 'soda:feed:default'
);

/**
 * 读一栏的一批歌：与本栏已交过的去重，不够一批且还有下一批时再补读（至多三读），
 * 免得「换一批」换出大半重复。补读失败时交已读到的，下一批靠 moreCursor 再试。
 */
const readExploreBatch = async (
    read: SodaExploreRead,
    scene: string | null,
    first: boolean,
): Promise<SodaFeedBatch> => {
    const sectionId = exploreSectionId(scene);
    let seen = read.seen.get(sectionId);
    if (!seen) {
        seen = new Set<string>();
        read.seen.set(sectionId, seen);
    }
    const songs: UnifiedSong[] = [];
    let hasMore = false;
    for (let attempt = 0; attempt < 3 && songs.length < EXPLORE_BATCH; attempt += 1) {
        let batch: SodaFeedBatch;
        try {
            batch = await fetchFeedBatch(scene, 'explore', EXPLORE_BATCH - songs.length, first && attempt === 0);
        } catch (error) {
            if (songs.length === 0) throw error;
            warnFeed('Explore', error);
            return { songs, hasMore: true };
        }
        hasMore = batch.hasMore;
        for (const song of batch.songs) {
            if (seen.has(song.id)) continue;
            seen.add(song.id);
            songs.push(song);
        }
        if (!hasMore || batch.songs.length === 0) break;
    }
    return { songs, hasMore };
};

const exploreSection = async (
    read: SodaExploreRead,
    scene: string | null,
    title: string,
): Promise<ProviderExploreSection | null> => {
    try {
        const batch = await readExploreBatch(read, scene, true);
        if (batch.songs.length === 0) return null;
        return {
            id: exploreSectionId(scene),
            title,
            items: batch.songs.map(song => ({ kind: 'song' as const, song })),
            ...(batch.hasMore
                ? { moreCursor: `${read.seq}:${scene ?? ''}:1` }
                : {}),
        };
    } catch (error) {
        // 一栏读不到只略过这一栏，不拖垮整页。
        warnFeed('Explore', error);
        return null;
    }
};

const modeTitle = (mode: SodaFeedMode): string => {
    if (mode.name && mode.group && mode.group !== mode.name) return `${mode.group} · ${mode.name}`;
    return mode.name || mode.group || '汽水推荐';
};

export const createSodaAndroidProvider = (): OnlineMusicProvider => ({
    id: 'soda',
    displayName: '汽水音乐',
    shortName: '汽水',
    mark: { letter: '汽', color: '#00b8a9' },
    // 音频 CDN 不回 CORS 头，播放地址先经原生桥拉成同源 blob（见 onlinePlayback）。
    requiresSameOriginAudio: true,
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
        wordByWordLyrics: false,
    },
    normalizeSong,
    normalizeUser,
    normalizeCollection: raw => normalizeCollection(raw),
    getSongPageUrl: song => `https://www.qishui.com/track/${song.id}`,
    search: {
        async searchSongs(query, limit, offset) {
            // 粘贴分享链接 / track_id：SEO 解析那一首（登录与否都能用）。
            const trackId = await extractTrackId(query).catch(() => null);
            if (trackId) {
                if (offset > 0) return pageOf([], 0, limit, offset);
                const root = await seoTrack(trackId).catch(() => null);
                if (!root) return pageOf([], 0, limit, offset);
                const song = normalizeSeoTrack(trackId, asRaw(asRaw(root.seo_track).track));
                return pageOf([song], 1, limit, offset);
            }
            // 关键词搜索走桥（车机协议，登录后完整；未登录桥用公共 token 也可能给结果）。
            const data = asRaw(await bridge('search', { query, limit, offset }));
            const songs = asList(data.items).map(normalizeBridgeTrack);
            const total = data.hasMore === true
                ? offset + songs.length + 1
                : offset + songs.length;
            return pageOf(songs, total, limit, offset);
        },
    },
    playback: {
        async getSongDetail(id) {
            const data = await bridge('song_detail', { id: String(id) }).catch(() => null);
            if (data) return normalizeBridgeTrack(data);
            const root = await seoTrack(String(id)).catch(() => null);
            if (!root) return null;
            return normalizeSeoTrack(String(id), asRaw(asRaw(root.seo_track).track));
        },
        async getAudioSource(song: SongResult, quality: AudioQualityPreference) {
            const data = asRaw(await bridge('audio', {
                id: String(song.id),
                quality: QUALITY_OF[quality] ?? 'high',
            }).catch(() => null));
            const url = text(data.url);
            if (url) {
                return {
                    url,
                    fetchedAt: Number(data.fetchedAt) || Date.now(),
                    quality,
                    ...(Number(data.expiresAt) > 0 ? { expiresAt: Number(data.expiresAt) } : {}),
                    ...(data.preview === true ? { preview: true } : {}),
                    ...(Number(data.clipStartMs) > 0 ? { clipStartMs: Number(data.clipStartMs) } : {}),
                };
            }
            // 未登录 / 桥拿不到完整地址：SEO 试听流回退。
            return seoAudioSource(String(song.id), quality);
        },
    },
    lyrics: {
        async getLyrics(song: SongResult) {
            const data = await bridge('lyrics', { id: String(song.id) }).catch(() => null);
            const bridgeText = data ? lyricTextOf(data) : null;
            if (bridgeText) return parsedAndroidLyrics({ mainText: bridgeText }, 'soda');
            const root = await seoTrack(String(song.id)).catch(() => null);
            const raw = root ? text(asRaw(root.lyric).content) : '';
            const mainText = raw ? convertSodaLyric(raw) || null : null;
            return parsedAndroidLyrics({ mainText }, 'soda');
        },
    },
    auth: {
        async getLoginStatus() {
            const data = await bridge('login_status').catch(() => null);
            if (!data) return null;
            const user = normalizeUser(data);
            return user.id ? user : null;
        },
        async logout() {
            await bridge('logout').catch(() => undefined);
        },
        showsKeptAccountAtStart: true,
        async startLogin() {
            const data = asRaw(await bridge('login_qr_key'));
            const key = text(data.key);
            if (!key) throw new Error('获取汽水二维码失败');
            return key;
        },
        async createQr(key) {
            const data = asRaw(await bridge('login_qr_create', { key }));
            return text(data.imageUrl);
        },
        async checkLogin(key): Promise<LoginState> {
            try {
                const data = asRaw(await bridge('login_qr_check', { key }));
                const state = text(data.state);
                if (state === 'confirmed') return { state: 'confirmed' };
                if (state === 'scanned') return { state: 'scanned' };
                if (state === 'waiting') return { state: 'waiting' };
                if (state === 'expired') return { state: 'expired' };
                return { state: 'error', message: '汽水扫码被拒绝或失败' };
            } catch (error) {
                return {
                    state: 'error',
                    message: error instanceof Error ? error.message : undefined,
                    transient: error instanceof BridgeError && error.code === 'network',
                };
            }
        },
        async cancelLogin(key) {
            await bridge('login_qr_cancel', { key }).catch(() => undefined);
        },
        getLoginTtlMs: () => 5 * 60 * 1000,
    },
    library: {
        async getUserPlaylists(_userId, limit, offset) {
            const data = asRaw(await bridge('user_playlists', { limit, offset }));
            const items = asList(data.items).map(normalizeCollection);
            return pageOf(items, Number(data.total ?? items.length) || items.length, limit, offset);
        },
    },
    catalog: {
        async getPlaylistTracks(id, limit, offset, collection) {
            const providerData = asRaw(collection?.providerData);
            const data = asRaw(await bridge('playlist_tracks', {
                id: String(id),
                ownerId: text(providerData.ownerId),
                liked: providerData.liked === true,
                limit,
                offset,
            }));
            const songs = asList(data.items).map(normalizeBridgeTrack);
            const total = data.hasMore === true
                ? offset + songs.length + 1
                : offset + songs.length;
            return pageOf(songs, total, limit, offset);
        },
    },
    recommendations: {
        // 汽水的 feed 本身就是一条私人 FM 流（桥的默认 queue 即 'fm'，连着调续批），
        // 不是按日固定的一份歌单，所以接 getPersonalFm 而不是 getDailySongs。
        // 模式选择器没有汽水自己的目录（不宣告 personalFmModes）；options 里若带了
        // 数字的 station/submode（feed_modes 的 scene id）就按那个场景读，其余忽略。
        async getPersonalFm(options) {
            const candidate = options?.station ?? options?.submode ?? null;
            const scene = candidate && /^\d+$/.test(candidate) ? candidate : null;
            try {
                const batch = await fetchFeedBatch(scene, 'fm', FM_BATCH);
                return batch.songs;
            } catch (error) {
                warnFeed('Personal FM', error);
                return [];
            }
        },
    },
    explore: {
        // 首页探索页：首栏「为你推荐」是默认 feed，其后每个场景模式一栏；模式多时
        // 用 nextCursor 分页（游标记模式下标），一栏的下一批用 moreCursor 续读。
        // feed 每批都是新挑的歌、栏目标题稳定，「换一批」靠各栏续批即可，不声明
        // refreshReadsAnew。游标只在下一次从头读之前有效，旧游标回空、不发请求。
        async getFeed(cursor) {
            try {
                if (cursor) {
                    const [seqText, offsetText] = cursor.split(':');
                    const read = currentExploreRead;
                    const offset = Number(offsetText);
                    if (!read || Number(seqText) !== read.seq
                        || !Number.isSafeInteger(offset) || offset < 0 || offset >= read.modes.length) {
                        return { sections: [] };
                    }
                    const pageModes = read.modes.slice(offset, offset + EXPLORE_MODES_PER_PAGE);
                    const sections = (await Promise.all(
                        pageModes.map(mode => exploreSection(read, mode.id, modeTitle(mode))),
                    )).filter((section): section is ProviderExploreSection => section !== null);
                    const nextOffset = offset + pageModes.length;
                    return {
                        sections,
                        ...(nextOffset < read.modes.length
                            ? { nextCursor: `${read.seq}:${nextOffset}` }
                            : {}),
                    };
                }
                const read: SodaExploreRead = { seq: ++exploreSeq, modes: [], seen: new Map() };
                currentExploreRead = read;
                const [modes, main] = await Promise.all([
                    fetchFeedModes().catch((error: unknown) => {
                        warnFeed('Explore', error);
                        return [] as SodaFeedMode[];
                    }),
                    exploreSection(read, null, '为你推荐'),
                ]);
                read.modes = modes;
                const firstModes = modes.slice(0, EXPLORE_FIRST_PAGE_MODES);
                const modeSections = (await Promise.all(
                    firstModes.map(mode => exploreSection(read, mode.id, modeTitle(mode))),
                )).filter((section): section is ProviderExploreSection => section !== null);
                const sections = [
                    ...(main ? [main] : []),
                    ...modeSections,
                ];
                return {
                    sections,
                    ...(modes.length > firstModes.length
                        ? { nextCursor: `${read.seq}:${firstModes.length}` }
                        : {}),
                };
            } catch (error) {
                warnFeed('Explore', error);
                return { sections: [] };
            }
        },
        async getSectionItems(cursor) {
            const [seqText, sceneText, batchText] = cursor.split(':');
            const read = currentExploreRead;
            const batchNo = Number(batchText);
            if (!read || Number(seqText) !== read.seq
                || !Number.isSafeInteger(batchNo) || batchNo < 1
                || (sceneText !== '' && !/^\d+$/.test(sceneText ?? ''))) {
                return { items: [] };
            }
            const scene = sceneText ? sceneText : null;
            const moreCursor = batchNo < EXPLORE_MAX_BATCHES
                ? `${read.seq}:${scene ?? ''}:${batchNo + 1}`
                : undefined;
            try {
                const batch = await readExploreBatch(read, scene, false);
                return {
                    items: batch.songs.map(song => ({ kind: 'song' as const, song })),
                    ...(batch.hasMore && moreCursor ? { moreCursor } : {}),
                };
            } catch (error) {
                // 这一批没读到：交空并把游标推进一位，下次「换一批」再试，
                // 批数有上限，不会无限重试。
                warnFeed('Explore', error);
                return { items: [], ...(moreCursor ? { moreCursor } : {}) };
            }
        },
    },
});

/** 把汽水注册进宿主（Android 注册表调用）；回注册的音源 id。 */
export const registerSodaAndroid = (): string[] => {
    registerOnlineMusicProvider(createSodaAndroidProvider());
    return ['soda'];
};
