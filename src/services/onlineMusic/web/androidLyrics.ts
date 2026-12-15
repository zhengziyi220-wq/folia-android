import type { ProviderLyricsResult } from '../../../types/onlineMusic';
import { resolveFoliumSourceLyricsResult } from '../../../mods/folium/lyricsSource';

// src/services/onlineMusic/web/androidLyrics.ts
// 直连 provider（网易云/酷我/汽水）的歌词解析：宿主播放链路直接用
// ProviderLyricsResult.lyrics（已解析的 LyricData），只给 mainText 原文
// 播放页就是空白（原文只供自动匹配/副歌检测）。这里借 Folium 音源的
// 解析管线把 LRC/YRC 原文解析成 LyricData，与 QQ/酷狗等模组源一致。

export interface AndroidLyricsInput {
    mainText?: string | null;
    wordByWordText?: string | null;
    /** 逐字原文的格式：网易云 yrc（字时间为绝对毫秒）/ 汽水 krc 形（字时间为行内偏移）。默认 yrc。 */
    wordByWordFormat?: 'yrc' | 'krc';
    translationText?: string | null;
}

export const parsedAndroidLyrics = async (
    input: AndroidLyricsInput,
    label: string,
): Promise<ProviderLyricsResult> => {
    const mainText = input.mainText?.trim() ? input.mainText : null;
    const wordByWordText = input.wordByWordText?.trim() ? input.wordByWordText : null;
    if (!mainText && !wordByWordText) {
        return { lyrics: null, mainText: null, wordByWordText: null, isPureMusic: true };
    }
    const result = await resolveFoliumSourceLyricsResult({
        ...(mainText
            ? {
                main: {
                    format: 'lrc',
                    text: mainText,
                    ...(input.translationText?.trim() ? { translationText: input.translationText } : {}),
                },
            }
            : {}),
        ...(wordByWordText ? { wordByWord: { format: input.wordByWordFormat ?? 'yrc', text: wordByWordText } } : {}),
        isPureMusic: false,
    }, label);
    // 解析不出行时保留原文供自动匹配，isPureMusic 按无歌词处理。
    if (!result.lyrics) {
        return { ...result, mainText, wordByWordText, isPureMusic: true };
    }
    return result;
};
