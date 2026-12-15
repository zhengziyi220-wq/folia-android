// src/services/onlineMusic/web/androidNativeHttp.ts
// 安卓直连音源（酷我、汽水）的 HTTP 通道：WebView 里 fetch 跨域会被 CORS 拦，
// Referer 又是 forbidden header 设不进去，所以直接调原生插件 FoliaNative.httpRequest
// （与 androidModMarket 同一条路），请求头原样带过去。

type NativeHttpResponse = {
    status: number;
    headers?: Array<{ name?: string; value?: string }> | Record<string, string>;
    bodyBase64?: string;
};

type NativePlugin = {
    httpRequest?: (options: Record<string, unknown>) => Promise<NativeHttpResponse>;
};

const nativePlugin = (): NativePlugin | null => {
    if (typeof window === 'undefined') return null;
    const capacitor = (window as unknown as {
        Capacitor?: { Plugins?: { FoliaNative?: NativePlugin } };
    }).Capacitor;
    return capacitor?.Plugins?.FoliaNative ?? null;
};

/** GET 一个 URL 回文本；原生桥不在（桌面/网页构建）或状态非 2xx 时抛错。 */
export const nativeHttpGetText = async (
    url: string,
    headers: Record<string, string>,
    timeoutMs = 15000,
): Promise<string> => {
    const plugin = nativePlugin();
    if (!plugin?.httpRequest) throw new Error('native-http-unavailable');
    const response = await plugin.httpRequest({
        url,
        method: 'GET',
        headers: { 'User-Agent': 'Mozilla/5.0', ...headers },
        redirect: 'follow',
        timeoutMs,
        sendCookies: false,
    });
    const status = Number(response.status || 0);
    if (status < 200 || status >= 300) throw new Error(`HTTP ${status}`);
    const binary = atob(response.bodyBase64 || '');
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return new TextDecoder('utf-8').decode(bytes);
};
