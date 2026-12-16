package top.izuna.foliamajor;

import android.annotation.SuppressLint;
import android.app.Presentation;
import android.content.Context;
import android.content.Intent;
import android.hardware.display.DisplayManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.os.Handler;
import android.os.Looper;
import android.graphics.Color;
import android.view.Display;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

// android/app/src/main/java/top/izuna/foliamajor/FoliaSecondaryDisplayPlugin.java
// 副屏播放页（Android 专属，上游桌面版没有对应物）：检测到副屏（背屏/外接显示器/车机等
// Presentation 显示设备）时，用原生 Presentation 在副屏开第二个 WebView，加载同一 app 的
// ?foliaSecondary=1 模式——只渲染沉浸歌词播放页（可视化 + 底部胶囊），和主屏播放页一致。
// 资产由本插件的 WebViewClient 从 assets/public 拦截供给（Capacitor 本地 server 的拦截绑在
// 主 Bridge 的 WebViewClient 上，第二 WebView 用不了）；同为 https://localhost 源，
// localStorage 与主屏共享，设置/主题缓存读同一份。
// 状态同步：主屏 JS 经 updateState 推 JSON，本插件缓存并 evaluateJavascript 注入副屏
// window.__foliaSecondaryApply；副屏按钮经 FoliaSecondaryBridge.postAction 回来，
// 以 mediaAction 事件交主屏执行，副屏不自己播放、不请求音源。

@CapacitorPlugin(name = "FoliaSecondaryDisplay")
public class FoliaSecondaryDisplayPlugin extends Plugin {
    private DisplayManager displayManager;
    private DisplayManager.DisplayListener displayListener;
    private SecondaryPresentation presentation;
    private int presentationDisplayId = Display.INVALID_DISPLAY;
    /** 当前副屏窗口是否以悬浮窗（最上层）类型建的；权限变化时据此重建。 */
    private boolean presentationOverlay = false;
    private boolean enabled = true;
    private final Handler handler = new Handler(Looper.getMainLooper());
    /** 主屏推的最新状态 JSON；副屏窗口重建（插拔）后照此恢复，页面加载完注入。 */
    private volatile String lastStateJson = "";
    private volatile String lastError = "";

    @Override
    public void load() {
        displayManager = (DisplayManager) getContext().getSystemService(Context.DISPLAY_SERVICE);
        displayListener = new DisplayManager.DisplayListener() {
            @Override public void onDisplayAdded(int displayId) { refreshPresentation(); }
            @Override public void onDisplayRemoved(int displayId) { refreshPresentation(); }
            @Override public void onDisplayChanged(int displayId) { refreshPresentation(); }
        };
        if (displayManager != null) displayManager.registerDisplayListener(displayListener, handler);
        // 模拟辅助屏等副屏可能在应用启动前就已开启：DisplayListener 不会为存量屏补发
        // onDisplayAdded，必须主动刷一次，否则没播放时窗口永远不建。
        handler.post(this::refreshPresentation);
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        handler.post(this::refreshPresentation);
    }

    @Override
    protected void handleOnDestroy() {
        if (displayManager != null && displayListener != null) {
            displayManager.unregisterDisplayListener(displayListener);
        }
        dismissPresentation();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void setEnabled(PluginCall call) {
        enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        getActivity().runOnUiThread(this::refreshPresentation);
        JSObject result = new JSObject();
        result.put("enabled", enabled);
        result.put("showing", presentation != null);
        call.resolve(result);
    }

    @PluginMethod
    public void updateState(PluginCall call) {
        String stateJson = call.getString("stateJson");
        if (stateJson != null && !stateJson.isEmpty()) {
            lastStateJson = stateJson;
            getActivity().runOnUiThread(() -> {
                refreshPresentation();
                if (presentation != null) presentation.applyState(stateJson);
            });
        }
        call.resolve();
    }

    @PluginMethod
    public void clearState(PluginCall call) {
        lastStateJson = "";
        call.resolve();
    }

    @PluginMethod
    public void getDiagnostics(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            refreshPresentation();
            JSObject result = new JSObject();
            result.put("enabled", enabled);
            result.put("showing", presentation != null && presentation.isShowing());
            result.put("pageReady", presentation != null && presentation.pageReady);
            result.put("jsReady", presentation != null && presentation.jsReady);
            result.put("placeholderVisible", presentation != null && presentation.placeholderVisible);
            result.put("currentUrl", presentation != null ? presentation.currentUrl : "");
            result.put("consoleError", presentation != null ? presentation.consoleError : "");
            result.put("jsError", presentation != null ? presentation.jsError : "");
            result.put("windowSize", presentation != null ? presentation.windowSize() : "");
            result.put("overlayPermission", canDrawOverlays());
            result.put("overlayActive", presentation != null && presentationOverlay);
            result.put("lastError", presentation != null && !presentation.pageError.isEmpty()
                ? presentation.pageError : lastError);
            JSONArray displays = new JSONArray();
            if (displayManager != null) {
                java.util.Set<Integer> presentationIds = new java.util.HashSet<>();
                for (Display d : displayManager.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION)) {
                    presentationIds.add(d.getDisplayId());
                }
                for (Display d : displayManager.getDisplays()) {
                    JSObject item = new JSObject();
                    item.put("id", d.getDisplayId());
                    item.put("name", d.getName());
                    item.put("category", presentationIds.contains(d.getDisplayId()) ? "presentation" : "");
                    item.put("isValid", d.isValid());
                    displays.put(item);
                }
            }
            result.put("displays", displays);
            call.resolve(result);
        });
    }

    /** 打开系统悬浮窗授权页（本应用那一页）；授权回来 handleOnResume 会重建副屏窗口。 */
    @PluginMethod
    public void requestOverlayPermission(PluginCall call) {
        try {
            Intent intent = new Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
        } catch (Exception error) {
            // 个别厂商 ROM 没有这个设置页：退到应用详情页，用户也能在那里开悬浮窗。
            try {
                Intent fallback = new Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getContext().getPackageName()));
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(fallback);
            } catch (Exception ignored) { }
        }
        JSObject result = new JSObject();
        result.put("overlayPermission", canDrawOverlays());
        call.resolve(result);
    }

    /** 是否已授权悬浮窗（副屏强制最上层的前提）。 */
    private boolean canDrawOverlays() {
        try {
            return Build.VERSION.SDK_INT < Build.VERSION_CODES.M
                || Settings.canDrawOverlays(getContext());
        } catch (Exception ignored) {
            return false;
        }
    }

    void emitAction(String actionJson) {
        try {
            JSONObject parsed = new JSONObject(actionJson);
            JSObject payload = new JSObject();
            payload.put("action", parsed.optString("action", ""));
            if (parsed.has("positionMs") && !parsed.isNull("positionMs")) {
                payload.put("positionMs", parsed.optLong("positionMs", 0));
            }
            notifyListeners("mediaAction", payload);
        } catch (Exception ignored) {
            // 副屏回传的动作解析不了就丢弃，不拖垮主屏。
        }
    }

    void notifySecondaryReady() {
        notifyListeners("secondaryReady", new JSObject());
    }

    /** 找一块能用的副屏：优先系统标记的 Presentation 类，其次任意非主屏的有效显示。 */
    private Display findSecondaryDisplay() {
        if (displayManager == null) return null;
        Display[] presentationDisplays =
            displayManager.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION);
        for (Display display : presentationDisplays) {
            if (display.getDisplayId() != Display.DEFAULT_DISPLAY && display.isValid()) return display;
        }
        for (Display display : displayManager.getDisplays()) {
            if (display.getDisplayId() != Display.DEFAULT_DISPLAY && display.isValid()) return display;
        }
        return null;
    }

    private void refreshPresentation() {
        if (!enabled) {
            dismissPresentation();
            return;
        }
        Display display = findSecondaryDisplay();
        if (display == null) {
            dismissPresentation();
            return;
        }
        boolean overlay = canDrawOverlays();
        if (presentation != null && presentationDisplayId == display.getDisplayId()
                && presentationOverlay == overlay) return;
        dismissPresentation();
        try {
            presentation = new SecondaryPresentation(getActivity(), display, this, overlay);
            presentationDisplayId = display.getDisplayId();
            presentationOverlay = overlay;
            presentation.show();
            lastError = "";
        } catch (Exception error) {
            if (overlay) {
                // 悬浮窗类型在副屏 display 上被拒（厂商策略等）：回退普通 Presentation，
                // 至少能显示，不能因为要最上层反而整页没了。
                try {
                    presentation = new SecondaryPresentation(getActivity(), display, this, false);
                    presentationDisplayId = display.getDisplayId();
                    presentationOverlay = false;
                    presentation.show();
                    lastError = "";
                    return;
                } catch (Exception ignored) { }
            }
            // 副屏窗口建不起来（厂商背屏策略等）不能拖垮主屏，记一笔就放弃这一块屏。
            CrashDiagnostics.recordText(
                getContext(), "secondary-display", "presentation", "show-failed",
                error.getClass().getSimpleName() + ": " + error.getMessage(),
                "副屏播放页未能显示");
            lastError = error.getClass().getSimpleName() + ": " + error.getMessage();
            presentation = null;
            presentationDisplayId = Display.INVALID_DISPLAY;
        }
    }

    private void dismissPresentation() {
        if (presentation != null) {
            try { presentation.dismiss(); } catch (Exception ignored) { }
            presentation = null;
        }
        presentationDisplayId = Display.INVALID_DISPLAY;
        presentationOverlay = false;
    }

    /** 副屏窗口本体：全屏 WebView 加载 app 的副屏播放页模式。 */
    static class SecondaryPresentation extends Presentation {
        private final FoliaSecondaryDisplayPlugin plugin;
        /** true=悬浮窗类型强制最上层（已授权时）；false=普通 Presentation。 */
        private final boolean overlayTopmost;
        private WebView webView;
        private TextView placeholder;
        volatile boolean pageReady = false;
        volatile boolean jsReady = false;
        volatile boolean placeholderVisible = true;
        volatile String pageError = "";
        volatile String consoleError = "";
        volatile String jsError = "";
        volatile String currentUrl = "";

        String windowSize() {
            if (webView != null && webView.getWidth() > 0) {
                return webView.getWidth() + "x" + webView.getHeight();
            }
            android.graphics.Point size = new android.graphics.Point();
            getDisplay().getRealSize(size);
            return size.x + "x" + size.y + "(display)";
        }

        void hidePlaceholder() {
            placeholderVisible = false;
            if (placeholder != null) placeholder.setVisibility(View.GONE);
        }

        void showPlaceholderError(String message) {
            if (placeholder != null && placeholderVisible) {
                placeholder.setText("副屏播放页加载失败\n" + message);
            }
        }

        SecondaryPresentation(Context context, Display display,
                              FoliaSecondaryDisplayPlugin plugin, boolean overlayTopmost) {
            super(context, display);
            this.plugin = plugin;
            this.overlayTopmost = overlayTopmost;
        }

        @SuppressLint("SetJavaScriptEnabled")
        @Override
        protected void onCreate(Bundle savedInstanceState) {
            super.onCreate(savedInstanceState);
            if (getWindow() != null) {
                // Presentation 窗口默认不带硬件加速：WebView 的 canvas/WebGL 歌词动画
                // 在软件渲染下整片空白（窗口在、内容不画）。必须显式开 HW 加速并
                // 给窗口不透明深色底，避免透明主题下什么都看不见。
                getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                    | WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED);
                if (overlayTopmost) {
                    // 强制最上层：悬浮窗窗口类型压在其他应用之上。NOT_FOCUSABLE
                    // 不抢主屏焦点/输入法，触摸仍可达（副屏按钮照常可点）。
                    try {
                        getWindow().setType(Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                            ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                            : WindowManager.LayoutParams.TYPE_PHONE);
                        getWindow().addFlags(WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE);
                    } catch (Exception ignored) {
                        // 类型设不上就按普通 Presentation 显示，不崩。
                    }
                }
                getWindow().setBackgroundDrawable(
                    new android.graphics.drawable.ColorDrawable(Color.rgb(9, 9, 11)));
                getWindow().setLayout(WindowManager.LayoutParams.MATCH_PARENT,
                    WindowManager.LayoutParams.MATCH_PARENT);
            }
            webView = new WebView(getContext());
            webView.setBackgroundColor(Color.rgb(9, 9, 11));
            webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
            WebSettings settings = webView.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setMediaPlaybackRequiresUserGesture(true);
            settings.setLoadWithOverviewMode(true);
            settings.setUseWideViewPort(true);
            webView.addJavascriptInterface(new SecondaryBridge(), "FoliaSecondaryBridge");
            webView.setWebViewClient(new SecondaryWebViewClient());
            webView.setWebChromeClient(new WebChromeClient() {
                @Override
                public boolean onConsoleMessage(ConsoleMessage message) {
                    if (message.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                        consoleError = message.message()
                            + " (" + message.sourceId() + ":" + message.lineNumber() + ")";
                        showPlaceholderError(consoleError);
                    }
                    return true;
                }
            });
            // 原生占位层：页面 JS 就绪（reportReady）前一直显示。用户看到它说明窗口
            // 出现了、只是页面没渲染；连它都看不到才是窗口本身没上屏。
            FrameLayout root = new FrameLayout(getContext());
            root.setBackgroundColor(Color.rgb(9, 9, 11));
            root.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
            placeholder = new TextView(getContext());
            placeholder.setText("副屏播放页加载中…");
            placeholder.setTextColor(Color.WHITE);
            placeholder.setTextSize(20);
            placeholder.setGravity(Gravity.CENTER);
            placeholder.setBackgroundColor(Color.rgb(9, 9, 11));
            root.addView(placeholder, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
            setContentView(root);
            currentUrl = "https://localhost/?foliaSecondary=1";
            webView.loadUrl(currentUrl);
        }

        @Override
        public void dismiss() {
            if (webView != null) {
                webView.stopLoading();
                webView.removeJavascriptInterface("FoliaSecondaryBridge");
                webView.setWebViewClient(null);
                webView.destroy();
                webView = null;
            }
            pageReady = false;
            super.dismiss();
        }

        void applyState(String stateJson) {
            if (webView == null || !pageReady) return;
            // stateJson 是主屏序列化好的 JSON，作为 JS 字符串字面量注入时转义引号与反斜杠。
            String escaped = stateJson
                .replace("\\", "\\\\")
                .replace("'", "\\'")
                .replace("\n", "\\n")
                .replace("\r", "\\r");
            webView.evaluateJavascript(
                "window.__foliaSecondaryApply && window.__foliaSecondaryApply('" + escaped + "')",
                null);
        }

        /** 副屏 JS 回主屏的通道：按钮动作 + 取初始状态。 */
        class SecondaryBridge {
            @JavascriptInterface
            public void postAction(String actionJson) {
                plugin.emitAction(actionJson);
            }

            @JavascriptInterface
            public String getInitialState() {
                return plugin.lastStateJson;
            }

            @JavascriptInterface
            public void reportReady() {
                jsReady = true;
                if (webView != null) webView.post(SecondaryPresentation.this::hidePlaceholder);
                // 通知主屏副屏页面已就绪：主屏据此强制推送含全量歌词的一帧，
                // 否则副屏晚打开只能拿到不带歌词的心跳帧，歌词区空白。
                plugin.notifySecondaryReady();
            }

            @JavascriptInterface
            public void reportError(String message) {
                jsError = message == null ? "" : message;
                if (webView != null) webView.post(() -> showPlaceholderError(jsError));
            }
        }

        /**
         * 资产供给：https://localhost/* 从 assets/public 读（cap sync 把 dist 拷到那里），
         * 无扩展名路径回退 index.html（SPA）；其余主机放行（封面图等外链），
         * 音源桥伪主机直接 404——副屏不请求音源。
         */
        class SecondaryWebViewClient extends WebViewClient {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String host = request.getUrl().getHost();
                if ("folia-bridge.invalid".equals(host)) {
                    return new WebResourceResponse(
                        "text/plain", "utf-8", 404, "Not Found", null,
                        new ByteArrayInputStream(new byte[0]));
                }
                if (!"localhost".equals(host)) return null;
                String path = request.getUrl().getPath();
                if (path == null || path.equals("/")) path = "/index.html";
                InputStream stream = openAsset(path);
                if (stream == null && !path.contains(".")) {
                    path = "/index.html";
                    stream = openAsset(path);
                }
                if (stream == null) {
                    return new WebResourceResponse(
                        "text/plain", "utf-8", 404, "Not Found", null,
                        new ByteArrayInputStream("not found".getBytes(StandardCharsets.UTF_8)));
                }
                String mime = mimeTypeOf(path);
                boolean textual = mime.startsWith("text/") || mime.equals("application/json")
                    || mime.equals("image/svg+xml");
                // 二进制资源（wasm/字体/图片）带 utf-8 编码会被 WebView 当文本转码损坏。
                return new WebResourceResponse(mime, textual ? "utf-8" : null, stream);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request,
                                        android.webkit.WebResourceError error) {
                if (request.isForMainFrame()) {
                    pageError = "page: " + error.getErrorCode() + " " + error.getDescription();
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                pageReady = true;
                currentUrl = url == null ? "" : url;
                if (!plugin.lastStateJson.isEmpty()) applyState(plugin.lastStateJson);
                // JS 就绪信号（reportReady）为主；若页面加载完 4 秒仍没信号但也没报错，
                // 兜底撤占位，避免占位层盖住已渲染的页面。
                view.postDelayed(() -> {
                    if (!jsReady && jsError.isEmpty() && consoleError.isEmpty()) hidePlaceholder();
                }, 4000);
            }

            private InputStream openAsset(String path) {
                try {
                    return getContext().getAssets().open("public" + path);
                } catch (IOException error) {
                    return null;
                }
            }

            private String mimeTypeOf(String path) {
                String lower = path.toLowerCase();
                if (lower.endsWith(".html")) return "text/html";
                if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "text/javascript";
                if (lower.endsWith(".css")) return "text/css";
                if (lower.endsWith(".json")) return "application/json";
                if (lower.endsWith(".svg")) return "image/svg+xml";
                if (lower.endsWith(".png")) return "image/png";
                if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
                if (lower.endsWith(".webp")) return "image/webp";
                if (lower.endsWith(".gif")) return "image/gif";
                if (lower.endsWith(".woff2")) return "font/woff2";
                if (lower.endsWith(".woff")) return "font/woff";
                if (lower.endsWith(".ttf")) return "font/ttf";
                if (lower.endsWith(".wasm")) return "application/wasm";
                if (lower.endsWith(".mp3")) return "audio/mpeg";
                if (lower.endsWith(".ico")) return "image/x-icon";
                return "application/octet-stream";
            }
        }
    }
}
