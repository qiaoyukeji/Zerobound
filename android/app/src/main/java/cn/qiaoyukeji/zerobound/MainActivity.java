package cn.qiaoyukeji.zerobound;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.SslErrorHandler;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ProgressBar;
import android.widget.Toast;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * 零界零信任WebVPN · Android 客户端主界面。
 *
 * 形态：系统 WebView 壳 + 本地引导页/错误页（assets）。
 * 流程：首次启动进入引导页 → 填写服务端对外地址 → 校验后保存 → 加载 ${server}/portal（未登录跳 /login）；
 *      所有 http(s) 页面在壳内打开并共享 Cookie 会话，非 http(s) 协议交系统处理。
 */
public class MainActivity extends Activity {

    private static final String ACTION_SETUP = "cn.qiaoyukeji.zerobound.action.SETUP";
    private static final String PREFS_NAME = "zerobound";
    private static final String PREF_SERVER = "server_url";
    private static final String ASSET_BASE = "file:///android_asset/";
    private static final String SETUP_PAGE = ASSET_BASE + "setup.html";
    private static final String ERROR_PAGE = ASSET_BASE + "error.html";
    private static final int REQ_FILE_CHOOSER = 1001;
    private static final int REQ_STORAGE_PERMISSION = 1002;

    private WebView webView;
    private ProgressBar progressBar;
    private SharedPreferences prefs;
    private String serverUrl = "";
    private String lastFailedUrl = "";
    private boolean probing = false;
    private boolean sslPromptShowing = false;
    private ValueCallback<Uri[]> filePathCallback;
    private PendingDownload pendingDownload;
    private final Set<String> sslAllowedHosts = new HashSet<>();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private static final class PendingDownload {
        final String url;
        final String userAgent;
        final String contentDisposition;
        final String mimeType;

        PendingDownload(String url, String userAgent, String contentDisposition, String mimeType) {
            this.url = url;
            this.userAgent = userAgent;
            this.contentDisposition = contentDisposition;
            this.mimeType = mimeType;
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        serverUrl = prefs.getString(PREF_SERVER, "");
        if (serverUrl == null) {
            serverUrl = "";
        }
        buildContentView();
        configureWebView();
        handleIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent != null && ACTION_SETUP.equals(intent.getAction())) {
            showSetupPage(serverUrl.isEmpty() ? null : serverUrl, null);
        }
    }

    private void handleIntent(Intent intent) {
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_SETUP.equals(action)) {
            showSetupPage(serverUrl.isEmpty() ? null : serverUrl, null);
        } else if (serverUrl.isEmpty()) {
            showSetupPage(null, null);
        } else {
            loadApp();
        }
    }

    private void buildContentView() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(243, 245, 249));
        webView = new WebView(this);
        webView.setBackgroundColor(Color.rgb(243, 245, 249));
        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progressBar.setMax(100);
        progressBar.setVisibility(View.GONE);
        int barHeight = Math.max(3, Math.round(getResources().getDisplayMetrics().density * 3));
        FrameLayout.LayoutParams progressParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, barHeight);
        progressParams.gravity = Gravity.TOP;
        root.addView(progressBar, progressParams);

        setContentView(root);
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        // 不启用多窗口：target=_blank（含门户「打开应用」）在当前 WebView 内同窗口打开
        settings.setSupportMultipleWindows(false);
        settings.setLoadsImagesAutomatically(true);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(false);
        // 忽略系统字体缩放倍率：页面按 CSS 像素排版，避免大字体设置导致管理后台表格 / 按钮错位裁切
        settings.setTextZoom(100);
        settings.setSupportZoom(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        // 本地页面走 file:///android_asset（不受 allowFileAccess 影响），禁止访问设备文件
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setUserAgentString(settings.getUserAgentString() + " ZeroBoundAndroid/" + versionName());

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, true);

        webView.setWebViewClient(new ShellWebViewClient());
        webView.setWebChromeClient(new ShellChromeClient());
        webView.setDownloadListener(new ShellDownloadListener());
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
    }

    // ==================== 地址探测与加载 ====================

    private void probeAndConnect(final String input) {
        ServerAddress.Candidates candidates = ServerAddress.candidates(input);
        if (candidates.error != null) {
            showSetupPage(input, candidates.error);
            return;
        }
        probing = true;
        new Thread(() -> {
            ServerAddress.ProbeResult result = null;
            for (String candidate : candidates.urls) {
                ServerAddress.ProbeResult attempt = ServerAddress.probe(candidate);
                result = attempt;
                if (attempt.ok) {
                    break;
                }
            }
            final ServerAddress.ProbeResult finalResult = result != null
                    ? result : ServerAddress.ProbeResult.failure("无法连接到服务端");
            mainHandler.post(() -> {
                probing = false;
                if (isFinishing() || isDestroyed()) {
                    return;
                }
                if (finalResult.ok) {
                    onServerConnected(finalResult.baseUrl);
                } else {
                    showSetupPage(input, finalResult.error);
                }
            });
        }, "zerobound-probe").start();
    }

    private void onServerConnected(String baseUrl) {
        boolean changed = !serverUrl.isEmpty() && !serverUrl.equals(baseUrl);
        if (changed) {
            clearSessionData();
        }
        serverUrl = baseUrl;
        prefs.edit().putString(PREF_SERVER, serverUrl).apply();
        lastFailedUrl = "";
        loadApp();
    }

    private void clearSessionData() {
        try {
            CookieManager cookieManager = CookieManager.getInstance();
            cookieManager.removeAllCookies(null);
            cookieManager.flush();
            webView.clearCache(true);
            webView.clearHistory();
            WebStorage.getInstance().deleteAllData();
        } catch (Exception ignored) {
            // 清理失败不阻塞切换服务端
        }
    }

    private void loadApp() {
        if (serverUrl.isEmpty()) {
            showSetupPage(null, null);
            return;
        }
        lastFailedUrl = "";
        progressBar.setVisibility(View.VISIBLE);
        webView.loadUrl(serverUrl + "/portal");
    }

    private void showSetupPage(String prefill, String error) {
        StringBuilder sb = new StringBuilder(SETUP_PAGE).append("?version=").append(Uri.encode(versionName()));
        if (prefill != null && !prefill.isEmpty()) {
            sb.append("&url=").append(Uri.encode(prefill));
        }
        if (error != null && !error.isEmpty()) {
            sb.append("&error=").append(Uri.encode(error));
        }
        webView.loadUrl(sb.toString());
    }

    private void showErrorPage(String failedUrl, String title, String desc, String code) {
        if (failedUrl != null && !failedUrl.isEmpty() && !isLocalUrl(failedUrl)) {
            lastFailedUrl = failedUrl;
        }
        StringBuilder sb = new StringBuilder(ERROR_PAGE).append("?version=").append(Uri.encode(versionName()));
        sb.append("&title=").append(Uri.encode(title == null ? getString(R.string.error_title_default) : title));
        sb.append("&desc=").append(Uri.encode(desc == null ? getString(R.string.error_desc_default) : desc));
        if (failedUrl != null && !failedUrl.isEmpty()) {
            sb.append("&url=").append(Uri.encode(failedUrl));
        }
        if (!serverUrl.isEmpty()) {
            sb.append("&server=").append(Uri.encode(serverUrl));
        }
        if (code != null && !code.isEmpty()) {
            sb.append("&code=").append(Uri.encode(code));
        }
        webView.loadUrl(sb.toString());
    }

    private String versionName() {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            return info.versionName == null ? "" : info.versionName;
        } catch (Exception e) {
            return "";
        }
    }

    // ==================== 链接与本地动作拦截 ====================

    private boolean handleUri(Uri uri) {
        if (uri == null) {
            return false;
        }
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if ("zb".equals(scheme)) {
            handleLocalAction(uri);
            return true;
        }
        if ("http".equals(scheme) || "https".equals(scheme)) {
            return false; // 所有 http(s) 导航留在壳内
        }
        if ("file".equals(scheme)) {
            return false;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            startActivity(intent);
        } catch (Exception e) {
            Toast.makeText(this, R.string.toast_open_link_failed, Toast.LENGTH_SHORT).show();
        }
        return true;
    }

    private void handleLocalAction(Uri uri) {
        String action = uri.getHost() == null ? "" : uri.getHost();
        if ("save".equals(action)) {
            if (probing) {
                return;
            }
            String raw = uri.getQueryParameter("url");
            if (raw == null || raw.trim().isEmpty()) {
                showSetupPage(null, "请输入服务端地址");
                return;
            }
            probeAndConnect(raw.trim());
        } else if ("retry".equals(action)) {
            if (lastFailedUrl != null && !lastFailedUrl.isEmpty() && !isLocalUrl(lastFailedUrl)) {
                progressBar.setVisibility(View.VISIBLE);
                webView.loadUrl(lastFailedUrl);
            } else if (!serverUrl.isEmpty()) {
                loadApp();
            } else {
                showSetupPage(null, null);
            }
        } else if ("setup".equals(action)) {
            showSetupPage(serverUrl.isEmpty() ? lastFailedUrl : serverUrl, null);
        }
    }

    private static boolean isLocalUrl(String url) {
        return url == null || url.startsWith(ASSET_BASE) || url.startsWith("about:") || url.startsWith("zb:");
    }

    /** 应用首页（门户 / 登录 / 根路径）：在这些页面按返回键弹出退出/换服对话框，避免 SPA 历史来回弹。 */
    private static boolean isAppHome(String url) {
        try {
            Uri uri = Uri.parse(url);
            String path = uri.getPath();
            if (path == null || path.isEmpty() || "/".equals(path)) {
                return true;
            }
            String normalized = path.endsWith("/") ? path.substring(0, path.length() - 1) : path;
            return "/login".equals(normalized) || "/portal".equals(normalized);
        } catch (Exception e) {
            return false;
        }
    }

    private String describeWebError(int errorCode, String description) {
        switch (errorCode) {
            case WebViewClient.ERROR_HOST_LOOKUP:
                return "无法解析服务器地址，请检查地址或网络连接";
            case WebViewClient.ERROR_CONNECT:
                return "无法连接到服务器（连接被拒绝），请确认服务端已启动且端口可访问";
            case WebViewClient.ERROR_TIMEOUT:
                return "连接超时，请检查网络或防火墙设置";
            case WebViewClient.ERROR_FAILED_SSL_HANDSHAKE:
                return "HTTPS 安全连接失败，请检查服务器证书";
            case WebViewClient.ERROR_PROXY_AUTHENTICATION:
                return "代理服务器需要身份验证";
            case WebViewClient.ERROR_REDIRECT_LOOP:
                return "页面重定向次数过多";
            case WebViewClient.ERROR_UNSUPPORTED_SCHEME:
                return "不支持的地址协议";
            case WebViewClient.ERROR_BAD_URL:
                return "地址格式不正确";
            case WebViewClient.ERROR_FILE:
            case WebViewClient.ERROR_FILE_NOT_FOUND:
                return "请求的资源不存在";
            case WebViewClient.ERROR_TOO_MANY_REQUESTS:
                return "请求过于频繁，请稍后重试";
            default:
                return description == null || description.isEmpty() ? "网络异常，请稍后重试" : description;
        }
    }

    private void handleSslError(final SslErrorHandler handler, SslError error) {
        String url = error != null ? error.getUrl() : webView.getUrl();
        if (url == null) {
            url = "";
        }
        String host = "";
        try {
            host = Uri.parse(url).getHost();
        } catch (Exception ignored) {
        }
        final String finalHost = host == null ? "" : host;
        final String finalUrl = url;
        if (!finalHost.isEmpty() && sslAllowedHosts.contains(finalHost)) {
            handler.proceed();
            return;
        }
        if (sslPromptShowing) {
            handler.cancel();
            return;
        }
        sslPromptShowing = true;
        final SslErrorHandler sslHandler = handler;
        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle(R.string.ssl_dialog_title)
                .setMessage(getString(R.string.ssl_dialog_message, finalHost.isEmpty() ? "当前服务器" : finalHost))
                .setPositiveButton(R.string.ssl_dialog_continue, (d, w) -> {
                    sslPromptShowing = false;
                    if (!finalHost.isEmpty()) {
                        sslAllowedHosts.add(finalHost);
                    }
                    sslHandler.proceed();
                })
                .setNegativeButton(R.string.ssl_dialog_cancel, (d, w) -> {
                    sslPromptShowing = false;
                    sslHandler.cancel();
                    showErrorPage(finalUrl, getString(R.string.ssl_error_title), getString(R.string.ssl_error_desc), "SSL");
                })
                .setOnCancelListener(d -> {
                    sslPromptShowing = false;
                    sslHandler.cancel();
                    showErrorPage(finalUrl, getString(R.string.ssl_error_title), getString(R.string.ssl_error_desc), "SSL");
                })
                .create();
        dialog.setCanceledOnTouchOutside(false);
        dialog.show();
    }

    // ==================== WebViewClient ====================

    private class ShellWebViewClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return handleUri(request.getUrl());
        }

        @Override
        @SuppressWarnings("deprecation")
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            return handleUri(Uri.parse(url));
        }

        @Override
        public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
            super.onPageStarted(view, url, favicon);
            if (url != null && (url.startsWith("http://") || url.startsWith("https://"))) {
                progressBar.setVisibility(View.VISIBLE);
            }
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            progressBar.setVisibility(View.GONE);
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (!request.isForMainFrame()) {
                return;
            }
            String failedUrl = request.getUrl() != null ? request.getUrl().toString() : "";
            if (isLocalUrl(failedUrl)) {
                return;
            }
            int code = error != null ? error.getErrorCode() : WebViewClient.ERROR_UNKNOWN;
            String description = error != null && error.getDescription() != null
                    ? error.getDescription().toString() : "";
            showErrorPage(failedUrl, getString(R.string.error_title_default),
                    describeWebError(code, description), String.valueOf(code));
        }

        @Override
        @SuppressWarnings("deprecation")
        public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                return; // API 23+ 由新回调处理
            }
            if (failingUrl == null || isLocalUrl(failingUrl)) {
                return;
            }
            showErrorPage(failingUrl, getString(R.string.error_title_default),
                    describeWebError(errorCode, description), String.valueOf(errorCode));
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
            if (!request.isForMainFrame() || errorResponse == null) {
                return;
            }
            String url = request.getUrl() != null ? request.getUrl().toString() : "";
            if (isLocalUrl(url)) {
                return;
            }
            if (errorResponse.getStatusCode() >= 500) {
                showErrorPage(url, "服务端暂时不可用",
                        "服务器返回错误（HTTP " + errorResponse.getStatusCode() + "），请稍后重试。",
                        "HTTP " + errorResponse.getStatusCode());
            }
        }

        @Override
        public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            handleSslError(handler, error);
        }
    }

    // ==================== WebChromeClient（进度 / JS 对话框 / 文件选择） ====================

    private class ShellChromeClient extends WebChromeClient {
        @Override
        public void onProgressChanged(WebView view, int newProgress) {
            progressBar.setProgress(newProgress);
            if (newProgress >= 100) {
                progressBar.setVisibility(View.GONE);
            } else if (progressBar.getVisibility() != View.VISIBLE) {
                progressBar.setVisibility(View.VISIBLE);
            }
        }

        @Override
        public boolean onJsAlert(WebView view, String url, String message, final JsResult result) {
            if (isFinishing()) {
                result.cancel();
                return true;
            }
            AlertDialog dialog = new AlertDialog.Builder(MainActivity.this)
                    .setTitle(R.string.app_name)
                    .setMessage(message == null ? "" : message)
                    .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm())
                    .setOnCancelListener(d -> result.cancel())
                    .create();
            dialog.setCanceledOnTouchOutside(false);
            dialog.show();
            return true;
        }

        @Override
        public boolean onJsConfirm(WebView view, String url, String message, final JsResult result) {
            if (isFinishing()) {
                result.cancel();
                return true;
            }
            AlertDialog dialog = new AlertDialog.Builder(MainActivity.this)
                    .setTitle(R.string.app_name)
                    .setMessage(message == null ? "" : message)
                    .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm())
                    .setNegativeButton(android.R.string.cancel, (d, w) -> result.cancel())
                    .setOnCancelListener(d -> result.cancel())
                    .create();
            dialog.setCanceledOnTouchOutside(false);
            dialog.show();
            return true;
        }

        @Override
        public boolean onJsPrompt(WebView view, String url, String message, String defaultValue,
                                  final JsPromptResult result) {
            if (isFinishing()) {
                result.cancel();
                return true;
            }
            final EditText input = new EditText(MainActivity.this);
            input.setSingleLine(true);
            input.setText(defaultValue == null ? "" : defaultValue);
            input.setSelection(input.getText().length());
            int padding = Math.round(getResources().getDisplayMetrics().density * 18);
            FrameLayout container = new FrameLayout(MainActivity.this);
            container.setPadding(padding, padding / 2, padding, 0);
            container.addView(input, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            AlertDialog dialog = new AlertDialog.Builder(MainActivity.this)
                    .setTitle(message == null || message.isEmpty() ? getString(R.string.app_name) : message)
                    .setView(container)
                    .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm(input.getText().toString()))
                    .setNegativeButton(android.R.string.cancel, (d, w) -> result.cancel())
                    .setOnCancelListener(d -> result.cancel())
                    .create();
            dialog.setCanceledOnTouchOutside(false);
            dialog.show();
            return true;
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                         FileChooserParams params) {
            if (filePathCallback != null) {
                filePathCallback.onReceiveValue(null);
            }
            filePathCallback = callback;
            Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("*/*");
            if (params != null && params.getAcceptTypes() != null) {
                List<String> types = new ArrayList<>();
                for (String type : params.getAcceptTypes()) {
                    if (type != null && !type.trim().isEmpty()) {
                        types.add(type.trim());
                    }
                }
                if (!types.isEmpty()) {
                    String first = types.get(0);
                    if (!first.startsWith(".") && !first.contains(",")) {
                        intent.setType(first);
                    }
                    if (types.size() > 1) {
                        intent.putExtra(Intent.EXTRA_MIME_TYPES, types.toArray(new String[0]));
                    }
                }
            }
            if (params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            }
            try {
                startActivityForResult(Intent.createChooser(intent, getString(R.string.choose_file)), REQ_FILE_CHOOSER);
            } catch (Exception e) {
                filePathCallback = null;
                if (callback != null) {
                    callback.onReceiveValue(null);
                }
                return false;
            }
            return true;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_FILE_CHOOSER) {
            return;
        }
        if (filePathCallback == null) {
            return;
        }
        Uri[] results = null;
        if (resultCode == RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            if (clip != null && clip.getItemCount() > 0) {
                List<Uri> uris = new ArrayList<>();
                for (int i = 0; i < clip.getItemCount(); i++) {
                    Uri uri = clip.getItemAt(i).getUri();
                    if (uri != null) {
                        uris.add(uri);
                    }
                }
                if (!uris.isEmpty()) {
                    results = uris.toArray(new Uri[0]);
                }
            } else if (data.getData() != null) {
                results = new Uri[]{data.getData()};
            }
        }
        filePathCallback.onReceiveValue(results);
        filePathCallback = null;
    }

    // ==================== 下载 ====================

    private class ShellDownloadListener implements android.webkit.DownloadListener {
        @Override
        public void onDownloadStart(String url, String userAgent, String contentDisposition,
                                    String mimeType, long contentLength) {
            if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) {
                Toast.makeText(MainActivity.this, R.string.toast_download_unsupported, Toast.LENGTH_SHORT).show();
                return;
            }
            PendingDownload download = new PendingDownload(url, userAgent, contentDisposition, mimeType);
            if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P
                    && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                pendingDownload = download;
                requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, REQ_STORAGE_PERMISSION);
                return;
            }
            startDownload(download);
        }
    }

    private void startDownload(PendingDownload download) {
        try {
            String fileName = URLUtil.guessFileName(download.url, download.contentDisposition, download.mimeType);
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(download.url));
            String cookies = CookieManager.getInstance().getCookie(download.url);
            if (cookies != null && !cookies.isEmpty()) {
                request.addRequestHeader("Cookie", cookies);
            }
            if (download.userAgent != null && !download.userAgent.isEmpty()) {
                request.addRequestHeader("User-Agent", download.userAgent);
            }
            if (download.mimeType != null && !download.mimeType.isEmpty()) {
                request.setMimeType(download.mimeType);
            }
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName);
            DownloadManager manager = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
            if (manager == null) {
                throw new IllegalStateException("下载服务不可用");
            }
            manager.enqueue(request);
            Toast.makeText(this, getString(R.string.toast_download_started, fileName), Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
            String message = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
            Toast.makeText(this, getString(R.string.toast_download_failed, message), Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQ_STORAGE_PERMISSION) {
            return;
        }
        PendingDownload download = pendingDownload;
        pendingDownload = null;
        if (download == null) {
            return;
        }
        if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            startDownload(download);
        } else {
            Toast.makeText(this, R.string.toast_storage_needed, Toast.LENGTH_SHORT).show();
        }
    }

    // ==================== 返回键与退出对话框 ====================

    @Override
    public void onBackPressed() {
        String current = webView != null ? webView.getUrl() : null;
        if (current == null) {
            showExitDialog();
            return;
        }
        boolean local = isLocalUrl(current);
        // 引导页且已有服务端：返回直接回到应用，避免误退出
        if (local && current.startsWith(SETUP_PAGE) && !serverUrl.isEmpty()) {
            loadApp();
            return;
        }
        if (!local && !isAppHome(current) && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        showExitDialog();
    }

    private void showExitDialog() {
        if (isFinishing() || isDestroyed()) {
            return;
        }
        String message = serverUrl.isEmpty()
                ? getString(R.string.exit_dialog_message_none)
                : getString(R.string.exit_dialog_message_current, serverUrl);
        new AlertDialog.Builder(this)
                .setTitle(R.string.exit_dialog_title)
                .setMessage(message)
                .setPositiveButton(R.string.exit_dialog_change,
                        (d, w) -> showSetupPage(serverUrl.isEmpty() ? null : serverUrl, null))
                .setNeutralButton(R.string.exit_dialog_exit, (d, w) -> finish())
                .setNegativeButton(R.string.exit_dialog_cancel, null)
                .show();
    }

    // ==================== 生命周期 ====================

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.onResume();
        }
    }

    @Override
    protected void onPause() {
        if (webView != null) {
            webView.onPause();
        }
        try {
            CookieManager.getInstance().flush();
        } catch (Exception ignored) {
        }
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            if (webView.getParent() instanceof ViewGroup) {
                ((ViewGroup) webView.getParent()).removeView(webView);
            }
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
