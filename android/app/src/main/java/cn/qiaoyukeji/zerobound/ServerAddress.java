package cn.qiaoyukeji.zerobound;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.ConnectException;
import java.net.HttpURLConnection;
import java.net.NoRouteToHostException;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * 服务端地址的规范化与连通性探测。
 *
 * 规则：
 *  - 接受 host、host:port、http(s)://host[:port][/path]；
 *  - 未写协议时先探测 https://，失败再回退 http://；
 *  - 以 /healthz（响应含 zero-trust-web-portal）识别 ZeroBound 服务，反代屏蔽 /healthz 时回退检查 /login 页面特征；
 *  - 探测阶段对 HTTPS 不校验证书：自签证书在内网常见，实际访问时由 WebView 弹出风险确认，避免引导阶段被硬拒。
 */
final class ServerAddress {

    private ServerAddress() {
    }

    static final int CONNECT_TIMEOUT_MS = 4500;
    static final int READ_TIMEOUT_MS = 5000;
    private static final int MAX_BODY_BYTES = 64 * 1024;
    private static final String HEALTH_MARKER = "zero-trust-web-portal";
    private static final String LOGIN_MARKER = "零界零信任";

    static final class Candidates {
        final List<String> urls;
        final String error;

        Candidates(List<String> urls, String error) {
            this.urls = urls;
            this.error = error;
        }
    }

    static final class ProbeResult {
        final boolean ok;
        final String baseUrl;
        final String error;

        private ProbeResult(boolean ok, String baseUrl, String error) {
            this.ok = ok;
            this.baseUrl = baseUrl;
            this.error = error;
        }

        static ProbeResult success(String baseUrl) {
            return new ProbeResult(true, baseUrl, null);
        }

        static ProbeResult failure(String error) {
            return new ProbeResult(false, null, error);
        }
    }

    /** 将用户输入整理为 1~2 个候选基础地址（已去除末尾斜杠）。 */
    static Candidates candidates(String rawInput) {
        String input = rawInput == null ? "" : rawInput.trim();
        if (input.isEmpty()) {
            return new Candidates(null, "请输入服务端地址");
        }
        if (input.matches(".*\\s.*")) {
            return new Candidates(null, "服务端地址不能包含空格");
        }
        String lower = input.toLowerCase(Locale.ROOT);
        boolean hasScheme = lower.startsWith("http://") || lower.startsWith("https://");
        if (!hasScheme && lower.contains("://")) {
            return new Candidates(null, "仅支持 http:// 或 https:// 地址");
        }
        List<String> urls = new ArrayList<>();
        if (hasScheme) {
            String base = trimTrailingSlash(input);
            if (!isValidBase(base)) {
                return new Candidates(null, "服务端地址格式不正确，请检查主机、端口与路径");
            }
            urls.add(base);
        } else {
            String hostPart = trimTrailingSlash(input);
            String httpsBase = "https://" + hostPart;
            String httpBase = "http://" + hostPart;
            if (!isValidBase(httpsBase)) {
                return new Candidates(null, "服务端地址格式不正确，请检查主机与端口");
            }
            urls.add(httpsBase);
            urls.add(httpBase);
        }
        return new Candidates(urls, null);
    }

    private static String trimTrailingSlash(String value) {
        String s = value;
        while (s.endsWith("/")) {
            s = s.substring(0, s.length() - 1);
        }
        return s;
    }

    static boolean isValidBase(String base) {
        try {
            URI uri = new URI(base);
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            if (!"http".equals(scheme) && !"https".equals(scheme)) {
                return false;
            }
            if (uri.getRawQuery() != null || uri.getRawFragment() != null) {
                return false;
            }
            String host = uri.getHost();
            if (host == null || host.isEmpty()) {
                return false;
            }
            int port = uri.getPort();
            return port == -1 || (port > 0 && port <= 65535);
        } catch (Exception e) {
            return false;
        }
    }

    /** 探测指定候选地址是否为可达的 ZeroBound 服务。 */
    static ProbeResult probe(String baseUrl) {
        ProbeResult health = request(baseUrl, "/healthz", false);
        if (health.ok) {
            return health;
        }
        ProbeResult login = request(baseUrl, "/login", true);
        if (login.ok) {
            return login;
        }
        String error = login.error != null && !login.error.isEmpty() ? login.error : health.error;
        return ProbeResult.failure(error == null || error.isEmpty() ? "无法连接到服务端" : error);
    }

    private static ProbeResult request(String baseUrl, String path, boolean htmlProbe) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(baseUrl + path);
            conn = (HttpURLConnection) url.openConnection();
            if (conn instanceof HttpsURLConnection) {
                HttpsURLConnection sconn = (HttpsURLConnection) conn;
                sconn.setSSLSocketFactory(trustAllSocketFactory());
                sconn.setHostnameVerifier((hostname, session) -> true);
            }
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestMethod("GET");
            conn.setUseCaches(false);
            conn.setRequestProperty("Accept", htmlProbe ? "text/html,application/xhtml+xml" : "application/json,text/plain,*/*");
            conn.setRequestProperty("Cache-Control", "no-cache");
            conn.setRequestProperty("User-Agent", "ZeroBoundAndroidProbe/1.0");
            int code = conn.getResponseCode();
            if (code >= 200 && code < 400) {
                String body = readBody(conn.getInputStream());
                if (htmlProbe) {
                    if (body.contains(LOGIN_MARKER) || body.toLowerCase(Locale.ROOT).contains("zerobound")) {
                        return ProbeResult.success(baseUrl);
                    }
                    return ProbeResult.failure("该地址不是零界零信任WebVPN 服务");
                }
                if (body.contains(HEALTH_MARKER)) {
                    return ProbeResult.success(baseUrl);
                }
                return ProbeResult.failure("服务端响应异常，未识别到 ZeroBound 服务");
            }
            return ProbeResult.failure("服务端返回 HTTP " + code);
        } catch (Exception e) {
            return ProbeResult.failure(describe(e));
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private static String readBody(InputStream in) throws Exception {
        if (in == null) {
            return "";
        }
        try (InputStream stream = in; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int total = 0;
            int read;
            while ((read = stream.read(buffer)) != -1) {
                int remain = MAX_BODY_BYTES - total;
                if (remain <= 0) {
                    break;
                }
                out.write(buffer, 0, Math.min(read, remain));
                total += Math.min(read, remain);
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static String describe(Exception e) {
        if (e instanceof UnknownHostException) {
            return "无法解析服务器地址，请检查地址或域名";
        }
        if (e instanceof ConnectException) {
            return "连接被拒绝，请确认服务端已启动且端口可访问";
        }
        if (e instanceof SocketTimeoutException) {
            return "连接超时，请检查网络或防火墙";
        }
        if (e instanceof NoRouteToHostException) {
            return "无法到达服务器，请检查网络连接";
        }
        String msg = e.getMessage();
        return "连接失败（" + e.getClass().getSimpleName() + (msg == null || msg.isEmpty() ? "" : "：" + msg) + "）";
    }

    private static SSLSocketFactory trustAllSocketFactory() throws Exception {
        TrustManager[] trustAll = new TrustManager[]{
                new X509TrustManager() {
                    @Override
                    public void checkClientTrusted(X509Certificate[] chain, String authType) {
                    }

                    @Override
                    public void checkServerTrusted(X509Certificate[] chain, String authType) {
                    }

                    @Override
                    public X509Certificate[] getAcceptedIssuers() {
                        return new X509Certificate[0];
                    }
                }
        };
        SSLContext context = SSLContext.getInstance("TLS");
        context.init(null, trustAll, new SecureRandom());
        return context.getSocketFactory();
    }
}
