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
import {
    readProviderSessionValue,
    removeProviderSessionValue,
    writeProviderSessionValue,
} from '../providerStorage';
import { nativeHttpGetText } from './androidNativeHttp';
import { qPlay } from './androidKuwoCrypt';
import { parsedAndroidLyrics } from './androidLyrics';

// src/services/onlineMusic/web/androidKuwo.ts
// 酷我 provider（Android，上游没有的移植接线）：搜索/歌词走酷我公开接口（免登录），
// 扫码登录、用户歌单、喜欢列表、推荐歌单和登录后三档音质取流移植自 XMIN-AWA 的 Folia 酷我
// 音源模组 folia-kuwo-music（https://github.com/XMIN-AWA/folia-kuwo-music，MIT
// License，Copyright (c) 2026 XMIN-AWA）：i.kuwo.cn 扫码、nplserver pl.svc 歌单、
// nmobi 加密取流（见 androidKuwoCrypt）。每日推荐歌曲（模组没有）走 wapi 的
// openapi/v1/recommend/daily/main，接口与字段形状据 Zencok/baka-plugins 的酷我
// 每日推荐实现核对。请求经原生 httpRequest 带 Referer/UA（见 androidNativeHttp）。
// 登录态（uid/sid/nick）存 provider session 存储。

const REFERER = { Referer: 'https://www.kuwo.cn/' };
const WEB_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    Referer: 'http://www.kuwo.cn/',
};
const CAR_UA = { 'User-Agent': 'Dalvik/2.1.0 (Linux; U; Android 8; feiyuos Build/xinshidai)' };
const PLSVC_UA = { 'User-Agent': 'kwmusic/9.6.0.0' };
const PLSVC = 'http://nplserver.kuwo.cn/pl.svc';
const COVER_BASE = 'https://img1.kuwo.cn/star/albumcover/';

const QUALITY: Record<string, { br: string; format: string }> = {
    standard: { br: '128kmp3', format: 'mp3' },
    high: { br: '320kmp3', format: 'mp3' },
    lossless: { br: '20000knone', format: 'flac' },
};

type Raw = Record<string, unknown>;
type KuwoAuth = { uid: string; sid: string; nick: string };

const asRaw = (value: unknown): Raw => (
    value && typeof value === 'object' ? value as Raw : {}
);

const asList = (value: unknown): Raw[] => (
    Array.isArray(value) ? value.map(asRaw) : []
);

const text = (value: unknown): string => (value == null ? '' : String(value));

const clean = (value: string): string => value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();

const pageOf = <T,>(items: T[], total: number, limit: number, offset: number): ProviderPage<T> => ({
    items,
    total,
    hasMore: offset + items.length < total,
    nextOffset: offset + items.length,
});

const httpJson = async (url: string, headers: Record<string, string>): Promise<Raw> => {
    const body = await nativeHttpGetText(url, headers, 10000);
    return asRaw(JSON.parse(body));
};

// ── 登录态 ────────────────────────────────────────────────────────────────

const readAuth = (): KuwoAuth | null => {
    try {
        const raw = readProviderSessionValue('kuwo', 'auth');
        if (!raw) return null;
        const value = asRaw(JSON.parse(raw));
        if (value.uid && value.sid) {
            return { uid: text(value.uid), sid: text(value.sid), nick: text(value.nick) };
        }
    } catch {
        // 存坏了就当没登录。
    }
    return null;
};

const writeAuth = (auth: KuwoAuth | null): void => {
    if (auth) writeProviderSessionValue('kuwo', 'auth', JSON.stringify(auth));
    else removeProviderSessionValue('kuwo', 'auth');
};

const deviceId = (): string => {
    const saved = readProviderSessionValue('kuwo', 'deviceId');
    if (saved) return saved;
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    const id = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
    writeProviderSessionValue('kuwo', 'deviceId', id);
    return id;
};

const userOf = (auth: KuwoAuth): ProviderUser => ({
    id: auth.uid,
    nickname: auth.nick || `酷我用户 ${auth.uid.slice(-4)}`,
});

/** 问酷我这份 uid/sid 还算不算登录（模组 verify 同款接口）；网络失败不算掉登录。 */
const verifyAuth = async (auth: KuwoAuth): Promise<boolean | null> => {
    try {
        const url = 'http://loginserver.kuwo.cn/u.s?type=new_validate_ext'
            + `&uid=${encodeURIComponent(auth.uid)}&sid=${encodeURIComponent(auth.sid)}`
            + `&dev_id=${deviceId()}&req_enc=utf8&res_enc=utf8`;
        const data = await httpJson(url, CAR_UA);
        return data.msg === 'Login_OK' || data.result === 'ok';
    } catch {
        return null;
    }
};

// ── 搜索（免登录） ────────────────────────────────────────────────────────

/** 酷我老搜索接口是单引号伪 JSON：先按对象层级扫描出 abslist 的每一项，再逐字段正则取。 */
const parseKuwoItems = (body: string): Array<Record<string, string>> => {
    const key = "'abslist':[";
    const start = body.indexOf(key);
    if (start < 0) return [];
    const chunks: string[] = [];
    let depth = 0;
    let objStart = -1;
    let inQuote = false;
    for (let i = start + key.length; i < body.length; i += 1) {
        const ch = body[i];
        if (inQuote) {
            if (ch === '\\') i += 1;
            else if (ch === '\'') inQuote = false;
            continue;
        }
        if (ch === '\'') {
            inQuote = true;
        } else if (ch === '{') {
            if (depth === 0) objStart = i;
            depth += 1;
        } else if (ch === '}') {
            depth -= 1;
            if (depth === 0 && objStart >= 0) {
                chunks.push(body.slice(objStart, i + 1));
                objStart = -1;
            }
        } else if (ch === ']' && depth === 0) {
            break;
        }
    }
    return chunks.map((chunk) => {
        const fields: Record<string, string> = {};
        const pattern = /'([A-Za-z0-9_]+)':'((?:\\.|[^'])*)'/g;
        let match = pattern.exec(chunk);
        while (match) {
            fields[match[1]] = match[2].replace(/\\'/g, '\'').replace(/\\\\/g, '\\');
            match = pattern.exec(chunk);
        }
        return fields;
    });
};

const normalizeFields = (fields: Record<string, string>): UnifiedSong | null => {
    const rid = fields.DC_TARGETID || (fields.MUSICRID || '').replace(/^MUSIC_/, '');
    if (!rid) return null;
    const artist = clean(fields.ARTIST || '');
    const pic = fields.PICPATH
        ? fields.PICPATH.replace('{size}', '300')
        : fields.web_albumpic_short
            ? COVER_BASE + fields.web_albumpic_short.replace(/^\/+/, '')
            : '';
    return {
        id: rid,
        name: clean(fields.SONGNAME || fields.NAME || ''),
        artists: [{ id: fields.ARTISTID || '', name: artist || '未知歌手' }],
        album: {
            id: fields.ALBUMID || '',
            name: clean(fields.ALBUM || ''),
            coverUrl: pic || undefined,
        },
        durationMs: Math.round((Number(fields.DURATION) || 0) * 1000),
        sourceRef: { kind: 'online', providerId: 'kuwo', mediaId: rid },
    };
};

const normalizeSong = (rawInput: unknown): UnifiedSong => {
    const raw = asRaw(rawInput);
    const fields = Object.fromEntries(
        Object.entries(raw).map(([key, value]) => [key, text(value)]),
    );
    return normalizeFields(fields) ?? {
        id: text(raw.id),
        name: text(raw.name),
        artists: [{ id: '', name: '未知歌手' }],
        album: { id: '', name: '' },
        durationMs: 0,
        sourceRef: { kind: 'online', providerId: 'kuwo', mediaId: text(raw.id) },
    };
};

const searchKuwo = async (query: string, limit: number, offset: number): Promise<ProviderPage<UnifiedSong>> => {
    const page = Math.floor(offset / Math.max(1, limit));
    const url = 'https://search.kuwo.cn/r.s'
        + `?all=${encodeURIComponent(query)}&ft=music&itemset=web_2013&client=kt`
        + `&pn=${page}&rn=${limit}&rformat=json&encoding=utf8`;
    const body = await nativeHttpGetText(url, REFERER, 8000);
    const songs = parseKuwoItems(body)
        .map(normalizeFields)
        .filter((song): song is UnifiedSong => song !== null);
    const totalMatch = /'TOTAL':'(\d+)'/.exec(body);
    const total = totalMatch ? Number(totalMatch[1]) : offset + songs.length;
    return pageOf(songs, total, limit, offset);
};

// ── 歌单（pl.svc，登录后） ────────────────────────────────────────────────

const plsCommon = (auth: KuwoAuth): string => (
    'encode=utf-8&plat=pc&corp=kuwo'
    + `&uid=${encodeURIComponent(auth.uid)}&sid=${encodeURIComponent(auth.sid)}`
    + `&devid=0&prod=MUSIC_9.6.0.0_UG1&ttime=${Date.now()}&source=%20`
);

const fetchUserLists = async (auth: KuwoAuth): Promise<Raw[]> => {
    const data = await httpJson(`${PLSVC}?op=pl3_getuserlists&${plsCommon(auth)}`, PLSVC_UA);
    return asList(data.plist);
};

const plsItemToSong = (item: Raw): UnifiedSong | null => {
    const id = text(item.id);
    if (!id) return null;
    const pic = text(item.albumpic);
    return {
        id,
        name: text(item.name),
        artists: item.artist ? [{ id: text(item.artistid), name: text(item.artist) }] : [],
        album: {
            id: text(item.albumid),
            name: text(item.album),
            coverUrl: pic || undefined,
        },
        durationMs: Math.round((Number(item.duration) || 0) * 1000),
        sourceRef: { kind: 'online', providerId: 'kuwo', mediaId: id },
    };
};

const fetchPlaylistSongs = async (pid: string, auth: KuwoAuth): Promise<UnifiedSong[]> => {
    const data = await httpJson(
        `${PLSVC}?op=pl3_getlist&pid=${encodeURIComponent(pid)}&sig=0&pn=0&${plsCommon(auth)}`,
        PLSVC_UA,
    );
    return asList(asRaw(data.info).musiclist)
        .map(plsItemToSong)
        .filter((song): song is UnifiedSong => song !== null);
};

const webItemToSong = (item: Raw): UnifiedSong | null => {
    const id = text(item.rid);
    if (!id) return null;
    const pic = text(item.albumpic) || text(item.pic);
    return {
        id,
        name: text(item.name),
        artists: item.artist ? [{ id: text(item.artistid), name: text(item.artist) }] : [],
        album: {
            id: text(item.albumid),
            name: text(item.album),
            coverUrl: pic || undefined,
        },
        durationMs: Math.round((Number(item.duration) || 0) * 1000),
        sourceRef: { kind: 'online', providerId: 'kuwo', mediaId: id },
    };
};

/** 网页歌单详情（免登录，公开歌单）；自己的歌单网页接口读不到时回退 pl.svc。 */
const fetchWebPlaylistPage = async (
    pid: string,
    offset: number,
    limit: number,
): Promise<{ songs: UnifiedSong[]; total?: number }> => {
    const rn = Math.max(1, Math.min(100, limit || 100));
    const startPage = Math.floor(offset / rn);
    const fetchPage = async (pn: number) => {
        const data = await httpJson(
            `https://wapi.kuwo.cn/api/www/playlist/playListInfo?pid=${encodeURIComponent(pid)}&pn=${pn}&rn=${rn}&httpsStatus=1`,
            WEB_HEADERS,
        );
        const detail = asRaw(data.data);
        const songs = asList(detail.musicList)
            .map(webItemToSong)
            .filter((song): song is UnifiedSong => song !== null);
        const total = Number(detail.total);
        return { songs, total: Number.isFinite(total) && total > 0 ? total : undefined };
    };
    const skip = offset - startPage * rn;
    const first = await fetchPage(startPage + 1);
    const collected = [...first.songs];
    let { total } = first;
    if (first.songs.length && skip + rn > first.songs.length) {
        try {
            const second = await fetchPage(startPage + 2);
            collected.push(...second.songs);
            if (total === undefined) total = second.total;
        } catch {
            // 第二页拿不到就只回第一页。
        }
    }
    return { songs: collected.slice(skip, skip + rn), total };
};

let likesCache: { at: number; ids: string[] } = { at: 0, ids: [] };

const fetchLikes = async (): Promise<string[]> => {
    const now = Date.now();
    if (likesCache.at && now - likesCache.at < 5 * 60 * 1000) return likesCache.ids;
    const auth = readAuth();
    if (!auth) {
        likesCache = { at: now, ids: [] };
        return likesCache.ids;
    }
    try {
        const lists = await fetchUserLists(auth);
        const favorite = lists.find(list => list.type === 'MYFAVORITE');
        if (!favorite?.id) {
            likesCache = { at: now, ids: [] };
            return likesCache.ids;
        }
        const songs = await fetchPlaylistSongs(text(favorite.id), auth);
        likesCache = { at: now, ids: songs.map(song => String(song.id)) };
        return likesCache.ids;
    } catch {
        likesCache = { at: now, ids: [] };
        return likesCache.ids;
    }
};

// ── 播放 ──────────────────────────────────────────────────────────────────

/** 登录后走车载 mobi 加密取流（128k/320k/无损三档，模组 buildPlain 同款参数）。 */
const mobiAudioUrl = async (
    rid: string,
    quality: AudioQualityPreference,
    auth: KuwoAuth,
): Promise<string | null> => {
    const tier = QUALITY[quality] ?? QUALITY.lossless;
    const dev = deviceId();
    const plain = [
        `user=${dev}`,
        `android_id=${dev}`,
        'prod=kwplayer_ar_11.3.2.0',
        'corp=kuwo',
        'newver=3',
        'vipver=11.3.2.0',
        'source=kwplayercar_ar_6.0.0.9_B_jiakong_vh.apk',
        'p2p=1',
        'type=convert_url_with_sign',
        `br=${tier.br}`,
        `format=${tier.format}`,
        'sig=0',
        `rid=${rid}`,
        'priority=bitrate',
        'network=WIFI',
        'localUid=-1',
        'mode=audition',
        'token=aae8c712d440873b5e2cc16065086b0b',
        'bc_token=6524bc1bc7aa519c8b8ca54a8b44525c',
        'timestamp=1795304455',
        `uid=${auth.uid}`,
        `loginUid=${auth.uid}`,
        `loginSid=${auth.sid}`,
        `payUid=${auth.uid}`,
        'downloadPay=111111111111',
        'playPay=111111111111',
        'isstar=false',
        'surl=1',
    ].join('&');
    const data = await httpJson(
        `http://nmobi.kuwo.cn/mobi.s?f=kuwo&q=${encodeURIComponent(qPlay(plain))}`,
        CAR_UA,
    );
    if (data.code !== 200) return null;
    const payload = asRaw(data.data);
    return text(payload.url) || text(payload.surl) || null;
};

const normalizeCollection = (rawInput: unknown): ProviderCollection => {
    const raw = asRaw(rawInput);
    return {
        providerId: 'kuwo',
        id: text(raw.id),
        name: text(raw.title) || text(raw.name)
            || (raw.type === 'MYFAVORITE' ? '我喜欢听' : raw.type === 'PC_DEFAULT' ? '默认列表' : '歌单'),
        type: 'playlist',
        coverUrl: text(raw.pic) || undefined,
        trackCount: Number(raw.musicnum) || undefined,
        isOwned: true,
        isLiked: raw.type === 'MYFAVORITE',
    };
};

// ── 推荐歌单（公开接口，免登录；模组 getRecommendedCollections 同款） ────────

/** 推荐列表项（img/uname/total/listencnt）转 ProviderCollection；id 即网页歌单 pid，catalog 的 playListInfo 能直接打开。 */
const rcmToCollection = (raw: Raw): ProviderCollection | null => {
    const id = text(raw.id);
    const name = clean(text(raw.name));
    if (!id || !name) return null;
    const uname = clean(text(raw.uname));
    return {
        ...normalizeCollection({ id, name, pic: text(raw.img), musicnum: raw.total }),
        isOwned: false,
        isLiked: false,
        description: clean(text(raw.desc) || text(raw.info)) || undefined,
        playCount: Number(raw.listencnt) || undefined,
        creator: uname ? { id: text(raw.uid), nickname: uname } : undefined,
    };
};

/** order=hot 热门推荐 / order=new 最新歌单；失败回空，不抛错。 */
const fetchRecommendedCollections = async (
    limit: number,
    order: 'hot' | 'new' = 'hot',
): Promise<ProviderCollection[]> => {
    try {
        const rn = Math.max(1, Math.min(50, Math.floor(limit) || 20));
        const data = await httpJson(
            `https://wapi.kuwo.cn/api/www/classify/playlist/getRcmPlayList?pn=1&rn=${rn}&order=${order}`,
            WEB_HEADERS,
        );
        const seen = new Set<string>();
        return asList(asRaw(data.data).data)
            .map(rcmToCollection)
            .filter((collection): collection is ProviderCollection => {
                if (!collection || seen.has(String(collection.id))) return false;
                seen.add(String(collection.id));
                return true;
            });
    } catch {
        return [];
    }
};

// ── 每日推荐歌曲（登录后，wapi openapi） ──────────────────────────────────

const DAILY_UA = {
    'User-Agent': 'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Mobile Safari/537.36/ kuwopage',
};

/** 每日推荐封面只认酷我自己的图床，http 升 https 并去掉跟踪参数。 */
const dailyCover = (value: unknown): string | undefined => {
    const url = text(value);
    if (!/^https?:\/\/(?:[a-z0-9-]+\.)*kuwo\.cn\//i.test(url)) return undefined;
    return url.replace(/^http:/i, 'https:').split(/[?#]/)[0];
};

/** 每日推荐一项：歌曲字段在 data（或 musicdata）里，封面/时长在外层；多歌手用 & 分隔、id 同序。 */
const dailyItemToSong = (item: Raw): UnifiedSong | null => {
    const data = asRaw(item.data && typeof item.data === 'object' ? item.data : item.musicdata);
    const rid = text(data.rid);
    const name = clean(text(data.name) || text(item.title));
    if (!/^[1-9]\d*$/.test(rid) || !name) return null;
    const artistNames = text(data.artist).split('&').map(part => clean(part)).filter(Boolean);
    const artistIds = text(data.artistid).split('&');
    return {
        id: rid,
        name,
        artists: artistNames.length
            ? artistNames.map((artistName, index) => ({ id: text(artistIds[index]), name: artistName }))
            : [{ id: '', name: '未知歌手' }],
        album: {
            id: text(data.albumid),
            name: clean(text(data.album)),
            coverUrl: dailyCover(item.img) ?? dailyCover(data.img),
        },
        durationMs: Math.round((Number(item.duration ?? data.duration) || 0) * 1000),
        sourceRef: { kind: 'online', providerId: 'kuwo', mediaId: rid },
    };
};

/**
 * 每日三十首：个性化接口，未登录/登录失效回空对象 {}（实测），故未登录不发请求、
 * 失败回空列表不抛错（同网易云 fetchDailySongs 的约定）。refresh 没有对应的
 * 「换一批」参数，忽略。appuid 的确切取值无从实测（无有效登录态），先带 uid，
 * 回空再不带重试一次；两种形状都读不到就回空。
 */
const fetchDailySongs = async (): Promise<UnifiedSong[]> => {
    const auth = readAuth();
    if (!auth) return [];
    const base = 'https://wapi.kuwo.cn/openapi/v1/recommend/daily/main'
        + `?num=50&loginUid=${encodeURIComponent(auth.uid)}&loginSid=${encodeURIComponent(auth.sid)}`;
    for (const url of [`${base}&appuid=${encodeURIComponent(auth.uid)}`, base]) {
        try {
            const data = await httpJson(url, DAILY_UA);
            const group = asList(data.child).find(entry => Array.isArray(entry.child));
            if (!group) continue;
            const seen = new Set<string>();
            const songs = asList(group.child)
                .map(dailyItemToSong)
                .filter((song): song is UnifiedSong => {
                    if (!song || seen.has(String(song.id))) return false;
                    seen.add(String(song.id));
                    return true;
                })
                .slice(0, 30);
            if (songs.length) return songs;
        } catch {
            // 这一形状读不到就试下一种；都读不到回空。
        }
    }
    return [];
};

export const createKuwoAndroidProvider = (): OnlineMusicProvider => ({
    id: 'kuwo',
    displayName: '酷我音乐',
    shortName: '酷我',
    mark: { letter: '我', color: '#ff7a00' },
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
    normalizeUser: raw => userOf({
        uid: text(asRaw(raw).uid ?? asRaw(raw).id),
        sid: '',
        nick: text(asRaw(raw).nick ?? asRaw(raw).nickname),
    }),
    normalizeCollection: raw => normalizeCollection(raw),
    getSongPageUrl: song => `https://www.kuwo.cn/play_detail/${song.id}`,
    search: {
        searchSongs: (query, limit, offset) => searchKuwo(query, limit, offset),
    },
    playback: {
        audioQualityLevels: ['standard', 'high', 'lossless'],
        async getSongDetail(id) {
            const page = await searchKuwo(String(id), 1, 0).catch(() => null);
            return page?.items.find(song => String(song.id) === String(id)) ?? null;
        },
        async getAudioSource(song: SongResult, quality) {
            const rid = String(song.id).replace(/^MUSIC_/, '');
            const auth = readAuth();
            if (auth) {
                const url = await mobiAudioUrl(rid, quality, auth).catch(() => null);
                if (url) return { url, fetchedAt: Date.now(), quality };
            }
            // 未登录（或登录取流失败）：公开 convert_url，付费曲目可能拿不到。
            const url = 'https://antiserver.kuwo.cn/anti.s'
                + `?type=convert_url&format=mp3&rid=MUSIC_${encodeURIComponent(rid)}&response=url`;
            const body = (await nativeHttpGetText(url, REFERER, 8000)).trim();
            const playUrl = body.split('\n')[0]?.trim() ?? '';
            if (!playUrl.startsWith('http')) return null;
            return { url: playUrl, fetchedAt: Date.now(), quality: 'standard' as const };
        },
    },
    lyrics: {
        async getLyrics(song: SongResult) {
            const rid = String(song.id).replace(/^MUSIC_/, '');
            const body = await nativeHttpGetText(
                `https://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${encodeURIComponent(rid)}`,
                REFERER,
                8000,
            );
            const data = asRaw(asRaw(JSON.parse(body)).data);
            const lines = asList(data.lrclist)
                .map((entry) => {
                    const seconds = Number(entry.time) || 0;
                    const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
                    const ss = String(Math.floor(seconds % 60)).padStart(2, '0');
                    const cs = String(Math.floor((seconds % 1) * 100)).padStart(2, '0');
                    return `[${mm}:${ss}.${cs}]${text(entry.lineLyric)}`;
                })
                .filter(line => line.length > 10);
            const mainText = lines.length > 0 ? lines.join('\n') : null;
            return parsedAndroidLyrics({ mainText }, 'kuwo');
        },
    },
    auth: {
        async getLoginStatus() {
            const auth = readAuth();
            if (!auth) return null;
            const valid = await verifyAuth(auth);
            if (valid === false) {
                writeAuth(null);
                likesCache = { at: 0, ids: [] };
                return null;
            }
            return userOf(auth);
        },
        async logout() {
            writeAuth(null);
            likesCache = { at: 0, ids: [] };
        },
        showsKeptAccountAtStart: true,
        async startLogin() {
            const url = 'https://i.kuwo.cn/qrlogin/token'
                + `?devId=${deviceId()}&devName=PC&src=mbox&from=pc&devType=pc&version=1.0.0`;
            const data = await httpJson(url, REFERER);
            if (data.ret !== 0 || !data.token) throw new Error('获取酷我二维码失败');
            return text(data.token);
        },
        async createQr(key) {
            return `https://i.kuwo.cn/qrlogin/qrcode/unionPC/${encodeURIComponent(key)}`;
        },
        async checkLogin(key): Promise<LoginState> {
            let data: Raw;
            try {
                data = await httpJson(`https://i.kuwo.cn/qrlogin/check/${encodeURIComponent(key)}`, REFERER);
            } catch {
                return { state: 'error', transient: true };
            }
            const ret = Number(data.ret);
            if (ret === 1001 || ret === 11000) return { state: 'waiting' };
            if (ret === 1002) return { state: 'scanned' };
            if (ret === 1003 || ret === 1004) return { state: 'expired' };
            const payload = asRaw(data.data);
            const pick = (names: string[]): string => {
                for (const name of names) {
                    const value = text(data[name]) || text(payload[name]);
                    if (value) return value;
                }
                return '';
            };
            const uid = pick(['uid', 'userid', 'userId', 'netid', 'netId', 'kuwoId']);
            const sid = pick(['sid', 'sessionid', 'sessionId', 'session', 'ssid']);
            if (uid && sid) {
                writeAuth({ uid, sid, nick: pick(['nickname', 'nick']) });
                likesCache = { at: 0, ids: [] };
                return { state: 'confirmed' };
            }
            return { state: 'error', message: text(data.msg) || `ret=${ret}` };
        },
        getLoginTtlMs: () => 180000,
    },
    library: {
        async getUserPlaylists(_userId, limit, offset) {
            const auth = readAuth();
            if (!auth) return pageOf([], 0, limit, offset);
            const lists = await fetchUserLists(auth);
            const items = lists
                .filter(list => list.id && list.type !== 'ORDER' && list.type !== 'RADIO')
                .map(normalizeCollection);
            return pageOf(items.slice(offset, offset + limit), items.length, limit, offset);
        },
        async getLikedSongIds() {
            const ids = await fetchLikes();
            return { ids, whole: true };
        },
        async getLikedSongCount() {
            return (await fetchLikes()).length;
        },
    },
    catalog: {
        async getPlaylistTracks(id, limit, offset) {
            const pid = String(id);
            try {
                const page = await fetchWebPlaylistPage(pid, offset, limit);
                if (page.songs.length) {
                    return pageOf(page.songs, page.total ?? offset + page.songs.length, limit, offset);
                }
                if (page.total !== undefined) return pageOf([], page.total, limit, offset);
            } catch {
                // 网页接口读不到（自己的歌单常见）就走 pl.svc。
            }
            const auth = readAuth();
            if (!auth) return pageOf([], 0, limit, offset);
            const all = await fetchPlaylistSongs(pid, auth);
            return pageOf(all.slice(offset, offset + limit), all.length, limit, offset);
        },
    },
    recommendations: {
        getDailySongs: fetchDailySongs,
        getRecommendedCollections: limit => fetchRecommendedCollections(limit),
    },
    explore: {
        async getFeed() {
            const [daily, hot, latest] = await Promise.all([
                fetchDailySongs().catch(() => []),
                fetchRecommendedCollections(20, 'hot').catch(() => []),
                fetchRecommendedCollections(20, 'new').catch(() => []),
            ]);
            const sections: ProviderExploreSection[] = [];
            if (daily.length) {
                sections.push({
                    id: 'kuwo-daily-songs',
                    title: '每日推荐',
                    items: daily.map(song => ({ kind: 'song' as const, song })),
                });
            }
            if (hot.length) {
                sections.push({
                    id: 'kuwo-rcm-hot',
                    title: '推荐歌单',
                    items: hot.map(collection => ({ kind: 'collection' as const, collection })),
                });
            }
            if (latest.length) {
                const hotIds = new Set(hot.map(collection => String(collection.id)));
                const items = latest
                    .filter(collection => !hotIds.has(String(collection.id)))
                    .map(collection => ({ kind: 'collection' as const, collection }));
                if (items.length) sections.push({ id: 'kuwo-rcm-new', title: '最新歌单', items });
            }
            return { sections, refreshReadsAnew: true };
        },
    },
});

/** 把酷我注册进宿主（Android 注册表调用）；回注册的音源 id。 */
export const registerKuwoAndroid = (): string[] => {
    registerOnlineMusicProvider(createKuwoAndroidProvider());
    return ['kuwo'];
};
