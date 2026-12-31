package app.liteflix.mobile;

import android.app.Activity;
import android.os.Bundle;
import android.net.Uri;
import android.content.Context;
import android.net.ConnectivityManager;
import android.net.NetworkRequest;
import android.graphics.Color;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebChromeClient;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import java.io.InputStream;
import java.util.Arrays;
import java.util.List;

public class MainActivity extends Activity {
    private WebView web;
    private android.app.Dialog officialDialog;
    private ConnectivityManager.NetworkCallback netCallback;
    private View fullScreenView;
    private boolean qa;
    private byte[] qaClip;
    private static final String LOG = "LiteFlixQA";
    private static WebResourceResponse localError(int code, String reason) {
        return new WebResourceResponse("text/plain", "UTF-8", code, reason,
                java.util.Collections.emptyMap(), new java.io.ByteArrayInputStream(new byte[0]));
    }
    private WebResourceResponse qaMedia(WebResourceRequest request) {
        try {
            byte[] bytes = qaClip;
            int first = 0, last = bytes.length - 1;
            String range = request.getRequestHeaders().get("Range");
            int status = 200;
            if(range != null) {
                java.util.regex.Matcher m = java.util.regex.Pattern.compile("bytes=(\\d+)-(\\d*)").matcher(range);
                if(!m.matches()) return localError(416, "Range Not Satisfiable");
                first = Integer.parseInt(m.group(1));
                if (!m.group(2).isEmpty()) last = Math.min(last, Integer.parseInt(m.group(2)));
                if (first >= bytes.length || first > last) return localError(416, "Range Not Satisfiable");
                status = 206;
            }
            java.util.Map<String,String> h = new java.util.HashMap<>();
            h.put("Accept-Ranges", "bytes"); h.put("Content-Length", Integer.toString(last-first+1)); h.put("Cache-Control","no-store");
            if(status==206)h.put("Content-Range","bytes "+first+"-"+last+"/"+bytes.length);
            return new WebResourceResponse("video/mp4", null, status, status==206?"Partial Content":"OK",
                    h, new java.io.ByteArrayInputStream(bytes,first,last-first+1));
        } catch (RuntimeException e) { return localError(500, "Test media error"); }
    }

    // 把网页里的数据落盘到 /sdcard/Android/data/<pkg>/files/export/，方便 adb 取回
    public class Bridge {
        private static final int MAX_BYTES = 262144;
        @android.webkit.JavascriptInterface
        public void saveText(String name, String text) {
            try {
                if (text == null || text.length() * 3 > MAX_BYTES) return;
                String safe = String.valueOf(name).replaceAll("[^a-zA-Z0-9._-]", "_");
                if (!safe.startsWith("lf-")) safe = "lf-" + safe;
                java.io.File dir = new java.io.File(getExternalFilesDir(null), "export");
                if (!dir.exists() && !dir.mkdirs()) return;
                java.io.FileOutputStream out = new java.io.FileOutputStream(new java.io.File(dir, safe));
                try { out.write(text.getBytes("UTF-8")); } finally { out.close(); }
                android.util.Log.i("LiteFlixBridge", "saved " + safe + " bytes=" + text.length());
            } catch (Exception e) {
                android.util.Log.e("LiteFlixBridge", "save failed", e);
            }
        }
        @android.webkit.JavascriptInterface
        public String appVersion() {
            // read from the installed package so a CI-built APK never reports a stale number
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            } catch (Exception e) {
                return "0";
            }
        }

        // 页面把 sources.json 解析成 [{id,name,api}] 传进来，之后代发就按这里的域名走
        @android.webkit.JavascriptInterface
        public void setSources(String json) {
            try {
                org.json.JSONArray arr = new org.json.JSONArray(json);
                java.util.Map<String, String> next = new java.util.HashMap<>();
                for (int i = 0; i < arr.length(); i++) {
                    org.json.JSONObject o = arr.optJSONObject(i);
                    if (o == null) continue;
                    String id = o.optString("id", "").replaceAll("[^a-zA-Z0-9._-]", "");
                    String api = o.optString("api", "").trim();
                    if (id.isEmpty() || !api.startsWith("https://") || api.length() > 200) continue;
                    next.put(id, api.replaceAll("/+$", ""));
                }
                if (next.isEmpty()) return;
                SRC.clear();
                SRC.putAll(next);
                android.util.Log.i("LiteFlixSrc", "sources=" + SRC.keySet());
            } catch (Exception e) {
                // 页面传错东西就当没传，继续用内置四家
            }
        }

        // 播放器上下滑调音量：WebView 里改 video.volume 经常没声音，直接动系统媒体音量
        @android.webkit.JavascriptInterface
        public void setVolume(int percent) {
            try {
                android.media.AudioManager am = (android.media.AudioManager) getSystemService(MainActivity.this.AUDIO_SERVICE);
                if (am == null) return;
                int max = am.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC);
                int v = Math.max(0, Math.min(100, percent));
                am.setStreamVolume(android.media.AudioManager.STREAM_MUSIC, Math.round(v * max / 100f), 0);
            } catch (Exception e) {
                // 有的系统不允许改，忽略
            }
        }

        @android.webkit.JavascriptInterface
        public int getVolume() {
            try {
                android.media.AudioManager am = (android.media.AudioManager) getSystemService(MainActivity.this.AUDIO_SERVICE);
                if (am == null) return -1;
                int max = am.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC);
                int cur = am.getStreamVolume(android.media.AudioManager.STREAM_MUSIC);
                return max > 0 ? Math.round(cur * 100f / max) : -1;
            } catch (Exception e) {
                return -1;
            }
        }

        // 播放器左侧上下滑调亮度。只改本 App 窗口的亮度（不需要任何权限，也不动系统设置），
        // 退出播放时页面传 -1 复位，否则整个 App 界面会一直这么暗/这么亮。
        @android.webkit.JavascriptInterface
        public int getBrightness() {
            if (brightPct >= 0) return brightPct;
            try {
                int sys = android.provider.Settings.System.getInt(getContentResolver(),
                        android.provider.Settings.System.SCREEN_BRIGHTNESS, 128);
                return Math.max(0, Math.min(100, Math.round(sys * 100f / 255f)));
            } catch (Exception e) {
                return -1;
            }
        }

        @android.webkit.JavascriptInterface
        public void setBrightness(int percent) {
            final int p = percent;
            brightPct = (p < 0) ? -1 : Math.max(0, Math.min(100, p));
            runOnUiThread(() -> {
                try {
                    android.view.WindowManager.LayoutParams lp = getWindow().getAttributes();
                    lp.screenBrightness = (p < 0)
                            ? android.view.WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
                            : Math.max(0.03f, Math.min(1f, p / 100f));
                    getWindow().setAttributes(lp);
                } catch (Exception e) {
                    android.util.Log.w("LiteFlixBridge", "brightness failed", e);
                }
            });
        }


        // 反馈：直接拉起系统分享，用户选微信发过来，不用导出文件
        // 应用内更新：下载仓库里的 base64 文本，解码后交给系统安装器（不需要文件共享权限）
        @android.webkit.JavascriptInterface
        public void installUpdate(final String url) {
            setUpdateState("正在下载更新…");
            Thread th = new Thread(() -> {
                try {
                    java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
                    c.setConnectTimeout(20000);
                    c.setReadTimeout(90000);
                    c.setRequestProperty("User-Agent", UA);
                    java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
                    try (java.io.InputStream in = c.getInputStream()) {
                        byte[] buf = new byte[32768];
                        int n;
                        while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
                    }
                    byte[] raw = bo.toByteArray();
                    // 仓库里放的是真 APK 就直接用；放的是 base64 文本就解码
                    byte[] apk = (raw.length > 2 && raw[0] == 'P' && raw[1] == 'K')
                            ? raw : android.util.Base64.decode(raw, android.util.Base64.DEFAULT);
                    setUpdateState("下载完成（" + (apk.length / 1024) + " KB），正在安装…");
                    startInstall(apk);
                } catch (Exception e) {
                    android.util.Log.e("LiteFlixUpdate", "install failed", e);
                    setUpdateState("更新失败：" + (e.getMessage() == null ? "网络或文件问题" : e.getMessage()));
                }
            });
            th.setDaemon(true);
            th.start();
        }

        @android.webkit.JavascriptInterface
        public void openUrl(String url) {
            try {
                android.content.Intent i = new android.content.Intent(android.content.Intent.ACTION_VIEW,
                        android.net.Uri.parse(String.valueOf(url)));
                i.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            } catch (Exception e) {
                android.util.Log.w("LiteFlixBridge", "openUrl failed", e);
            }
        }

        @android.webkit.JavascriptInterface
        public void shareText(String text) {
            try {
                android.content.Intent i = new android.content.Intent(android.content.Intent.ACTION_SEND);
                i.setType("text/plain");
                i.putExtra(android.content.Intent.EXTRA_TEXT, text == null ? "" : text);
                startActivity(android.content.Intent.createChooser(i, "发给作者"));
            } catch (Exception e) {
                android.util.Log.w("LiteFlixBridge", "share failed", e);
            }
        }

        // 播放器的全屏键：让壳子锁横屏/竖屏，省得页面里改不动系统方向
        @android.webkit.JavascriptInterface
        public void setOrientation(String mode) {
            final String m = String.valueOf(mode);
            runOnUiThread(() -> {
                try {
                    if ("landscape".equals(m)) {
                        setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                    } else if ("portrait".equals(m)) {
                        setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT);
                    } else {
                        setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                    }
                } catch (Exception e) {
                    android.util.Log.w("LiteFlixBridge", "orientation failed", e);
                }
            });
        }

        // 直播全屏：隐藏状态栏 + 导航栏，退出时还回去（Android 的沉浸模式）
        @android.webkit.JavascriptInterface
        public void setImmersive(String mode) {
            final boolean on = "on".equals(String.valueOf(mode));
            runOnUiThread(() -> {
                try {
                    android.view.View decor = getWindow().getDecorView();
                    if (on) {
                        // LAYOUT_* 两个标记必需：否则栏隐藏了但内容仍按“栏占位”排版，
                        // 顶上会留一条白色背景（2026-12-13 实测）
                        decor.setSystemUiVisibility(android.view.View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                                | android.view.View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                                | android.view.View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                                | android.view.View.SYSTEM_UI_FLAG_FULLSCREEN
                                | android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                                | android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
                    } else {
                        decor.setSystemUiVisibility(android.view.View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
                        getWindow().setStatusBarColor(Color.BLACK);
                        getWindow().setNavigationBarColor(Color.BLACK);
                    }
                } catch (Exception e) {
                    android.util.Log.w("LiteFlixBridge", "immersive failed", e);
                }
            });
        }

        @android.webkit.JavascriptInterface
        public void playOfficialCctv(String id) {
            if (id == null || !id.matches("[1-4]")) return;
            final String channel = "3".equals(id) ? "https://tv.cctv.com/live/cctv3/" : "https://tv.cctv.com/live/cctv" + id + "/m/";
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed() || officialDialog != null) return;
                MainActivity activity = MainActivity.this;
                android.app.Dialog dialog = new android.app.Dialog(activity,
                        android.R.style.Theme_Material_NoActionBar_Fullscreen);
                FrameLayout root = new FrameLayout(activity);
                // 官网只在独立 WebView 加载，不注入应用桥。
                WebView player = new WebView(activity);
                // CCTV-3's mobile page navigates away from the selected channel.
                // Use desktop layout for its public player, retaining the WebView engine version.
                if ("3".equals(id)) {
                    android.webkit.WebSettings settings = player.getSettings();
                    settings.setUseWideViewPort(true);
                    settings.setLoadWithOverviewMode(true);
                    settings.setSupportZoom(true);
                    settings.setBuiltInZoomControls(true);
                    settings.setDisplayZoomControls(false);
                    settings.setUserAgentString(settings.getUserAgentString()
                            .replaceFirst("\\([^)]*\\)", "(X11; Linux aarch64)").replace(" Mobile ", " "));
                }
                player.getSettings().setAllowFileAccess(false);
                player.getSettings().setAllowContentAccess(false);
                player.getSettings().setJavaScriptEnabled(true);
                player.getSettings().setDomStorageEnabled(true);
                player.getSettings().setMediaPlaybackRequiresUserGesture(false);
                player.setWebViewClient(new WebViewClient() {
                    private boolean allowed(String url) {
                        return channel.equals(url) || url.startsWith(channel + "?")
                                || url.startsWith(channel + "#");
                    }
                    @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                        return req.isForMainFrame() && !allowed(req.getUrl().toString());
                    }
                    @Override public boolean shouldOverrideUrlLoading(WebView view, String url) {
                        return !allowed(url);
                    }
                    @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                        return req.isForMainFrame() && !allowed(req.getUrl().toString())
                                ? localError(403, "Forbidden") : null;
                    }
                });
                root.addView(player);
                android.widget.Button close = new android.widget.Button(activity);
                close.setText("关闭");
                close.setOnClickListener(v -> dialog.dismiss());
                root.addView(close, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT, android.view.Gravity.TOP | android.view.Gravity.END));
                android.widget.Button direct = new android.widget.Button(activity);
                direct.setText("换线");
                direct.setOnClickListener(v -> {
                    dialog.dismiss();
                    web.evaluateJavascript("window.dispatchEvent(new CustomEvent('liteflix-cctv-direct',{detail:'" + id + "'}))", null);
                });
                root.addView(direct, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT, android.view.Gravity.TOP | android.view.Gravity.START));
                dialog.setContentView(root);
                dialog.setOnDismissListener(d -> {
                    officialDialog = null;
                    player.stopLoading();
                    root.removeView(player);
                    player.destroy();
                });
                officialDialog = dialog;
                dialog.show();
                player.loadUrl(channel);
            });
        }

        // 直播官网兜底：央视 / 大卫视官网用动态签名直链，几分钟就过期，
        // 只能整页丢给系统浏览器（实测 Chrome 里 CCTV-1 直播页能正常播 1080P）
        private final java.util.List<String> EXT_HOSTS = java.util.Arrays.asList(
                "cctv.com", "cctv.cn", "mgtv.com", "cztv.com", "jstv.com", "kankanews.com",
                "ifeng.com", "szmg.com.cn", "brtn.cn", "gdtv.cn", "cgtn.com", "yangshipin.cn", "hnntv.cn");

        @android.webkit.JavascriptInterface
        public void openLivePage(String url) {
            final Uri u = Uri.parse(String.valueOf(url));
            if (!"https".equalsIgnoreCase(u.getScheme())) return;
            if (!matchesHost(u.getHost(), EXT_HOSTS)) return;
            try {
                android.content.Intent i = new android.content.Intent(android.content.Intent.ACTION_VIEW, u);
                i.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            } catch (Exception e) {
                android.util.Log.w("LiteFlixBridge", "openUrl failed", e);
            }
        }

        // 字幕用：抓一个 https 地址的文本（自动识别 gzip、UTF-8/GBK）。
        // 浏览器直接 fetch 字幕站会被 CORS 拦，走壳子就没有这个限制。
        @android.webkit.JavascriptInterface
        public String httpGetText(String url) {
            java.net.HttpURLConnection c = null;
            try {
                java.net.URL u = new java.net.URL(String.valueOf(url));
                if (!"https".equalsIgnoreCase(u.getProtocol())) return "!只支持 https";
                c = (java.net.HttpURLConnection) u.openConnection();
                c.setConnectTimeout(8000);
                c.setReadTimeout(12000);
                c.setInstanceFollowRedirects(true);
                c.setRequestProperty("User-Agent", UA);
                c.setRequestProperty("Accept", "*/*");
                c.setRequestProperty("Accept-Encoding", "gzip");
                int code = c.getResponseCode();
                if (code < 200 || code >= 300) return "!HTTP " + code;
                InputStream in = c.getInputStream();
                java.io.BufferedInputStream bis = new java.io.BufferedInputStream(in);
                bis.mark(2);
                int b1 = bis.read(), b2 = bis.read();
                bis.reset();
                if (b1 == 0x1f && b2 == 0x8b) in = new java.util.zip.GZIPInputStream(bis);
                else in = bis;
                java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n, total = 0;
                while ((n = in.read(buf)) > 0) {
                    bos.write(buf, 0, n);
                    total += n;
                    if (total > 4 * 1024 * 1024) break;      // 4MB 封顶，字幕用不了这么大
                }
                in.close();
                byte[] all = bos.toByteArray();
                String text = new String(all, "UTF-8");
                if (text.indexOf('\uFFFD') >= 0) {           // 中文老字幕多为 GBK
                    try { text = new String(all, "GBK"); } catch (Exception ignore) { /* 保持 UTF-8 */ }
                }
                return text;
            } catch (Exception e) {
                return "!" + (e.getClass().getSimpleName() + " " + e.getMessage());
            } finally {
                if (c != null) try { c.disconnect(); } catch (Exception ignore) { /* */ }
            }
        }

        // 采集接口不带 CORS 头，浏览器里 fetch 会被拦。给页面一个「同源」的假地址，
        // 由壳子代发请求（shouldInterceptRequest 里走 serveMac）。
        @android.webkit.JavascriptInterface
        public String macProxy() { return "https://" + MAC_HOST + "/"; }

        // ---- 真下载：把 m3u8 的全部分片存成手机本地文件 ----
        @android.webkit.JavascriptInterface
        public void download(String id, String name, String m3u8) {
            String safe = String.valueOf(id).replaceAll("[^a-zA-Z0-9._-]", "_");
            if (safe.length() > 80) safe = safe.substring(0, 80);
            DownloadTask task = new DownloadTask();
            tasks.put(safe, task);
            final String fid = safe, fname = name, fsrc = m3u8;
            Thread th = new Thread(() -> runDownload(fid, fname, fsrc, task));
            th.setDaemon(true);
            th.start();
        }
        @android.webkit.JavascriptInterface
        public String dlStatus(String id) {
            String safe = String.valueOf(id).replaceAll("[^a-zA-Z0-9._-]", "_");
            DownloadTask t = tasks.get(safe);
            if (t == null) return "{\"state\":\"none\"}";
            return t.toJson();
        }
        @android.webkit.JavascriptInterface
        public void dlCancel(String id) {
            String safe = String.valueOf(id).replaceAll("[^a-zA-Z0-9._-]", "_");
            DownloadTask t = tasks.get(safe);
            if (t != null) t.cancel = true;
        }
        @android.webkit.JavascriptInterface
        public String offlineList() { return listOffline(); }
        @android.webkit.JavascriptInterface
        public void deleteOffline(String id) {
            String safe = String.valueOf(id).replaceAll("[^a-zA-Z0-9._-]", "_");
            deleteTree(new java.io.File(offlineRoot(), safe));
        }
    }

    // ---- 离线缓存基础设施 ----
    private static final String OFFLINE_HOST = "offline.liteflix.local";
    private static final String MAC_HOST = "mac-api.liteflix.local";
    private static final java.util.Map<String, String> MAC_BASES = new java.util.HashMap<>();
    // 页面拉到的 sources.json 写进这里：<site> -> api 根地址（只收 https）
    private static final java.util.Map<String, String> SRC = new java.util.concurrent.ConcurrentHashMap<>();
    static {
        MAC_BASES.put("ffzy", "https://api.ffzyapi.com");
        MAC_BASES.put("bdzy", "https://api.apibdzy.com");
        MAC_BASES.put("hhzy", "https://hhzyapi.com");
        MAC_BASES.put("guangsu", "https://api.guangsuapi.com");
    }
    private static final String UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36";
    private static final java.util.concurrent.ConcurrentHashMap<String, DownloadTask> tasks = new java.util.concurrent.ConcurrentHashMap<>();
    // 播放器亮度（窗口级，0-100；-1 = 没接管，跟随系统）
    private volatile int brightPct = -1;
    private static final java.util.regex.Pattern URI_ATTR = java.util.regex.Pattern.compile("URI=\"([^\"]+)\"");

    private static class DownloadTask {
        volatile String state = "run";
        volatile int done = 0, total = 0;
        volatile long bytes = 0;
        volatile String err = "";
        volatile boolean cancel = false;
        String toJson() {
            org.json.JSONObject o = new org.json.JSONObject();
            try {
                o.put("state", state); o.put("done", done); o.put("total", total);
                o.put("bytes", bytes); o.put("err", err);
            } catch (Exception e) { /* */ }
            return o.toString();
        }
    }

    private java.io.File offlineRoot() {
        return new java.io.File(getExternalFilesDir(null), "offline");
    }

    private static void deleteTree(java.io.File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            java.io.File[] kids = f.listFiles();
            if (kids != null) for (java.io.File k : kids) deleteTree(k);
        }
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    // ---- 应用内更新 ----
    private static final String INSTALL_ACTION = "app.liteflix.mobile.INSTALL_RESULT";

    private void setUpdateState(final String msg) {
        runOnUiThread(() -> {
            android.util.Log.i("LiteFlixUpdate", msg);
            if (web != null) {
                try {
                    web.evaluateJavascript("window.LFUpdateStatus && LFUpdateStatus("
                            + org.json.JSONObject.quote(msg) + ");", null);
                } catch (Exception e) { /* */ }
            }
        });
    }

    private void startInstall(byte[] apk) throws Exception {
        android.content.pm.PackageInstaller pi = getPackageManager().getPackageInstaller();
        android.content.pm.PackageInstaller.SessionParams p =
                new android.content.pm.PackageInstaller.SessionParams(
                        android.content.pm.PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        int id = pi.createSession(p);
        android.content.pm.PackageInstaller.Session session = pi.openSession(id);
        try {
            try (java.io.OutputStream out = session.openWrite("base.apk", 0, apk.length)) {
                out.write(apk);
                out.flush();
            }
            android.content.Intent cb = new android.content.Intent(INSTALL_ACTION).setPackage(getPackageName());
            android.app.PendingIntent pit = android.app.PendingIntent.getBroadcast(this, id, cb,
                    android.app.PendingIntent.FLAG_UPDATE_CURRENT
                            | (android.os.Build.VERSION.SDK_INT >= 31
                               ? android.app.PendingIntent.FLAG_MUTABLE : 0));
            session.commit(pit.getIntentSender());
        } finally {
            session.close();
        }
    }

    private static byte[] httpGet(String url, int timeout) throws java.io.IOException {
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        httpStream(url, timeout, in -> {
            byte[] buf = new byte[32768];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
        });
        return out.toByteArray();
    }

    private interface Sink { void read(java.io.InputStream in) throws java.io.IOException; }

    private static void httpStream(String url, int timeout, Sink sink) throws java.io.IOException {
        String cur = url;
        for (int hop = 0; hop < 6; hop++) {
            java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(cur).openConnection();
            c.setConnectTimeout(timeout);
            c.setReadTimeout(timeout);
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty("User-Agent", UA);
            c.setRequestProperty("Accept", "*/*");
            int code = c.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null) throw new java.io.IOException("redirect without location");
                cur = new java.net.URL(new java.net.URL(cur), loc).toString();
                continue;
            }
            if (code != 200) { c.disconnect(); throw new java.io.IOException("HTTP " + code); }
            try (java.io.InputStream in = c.getInputStream()) { sink.read(in); }
            finally { c.disconnect(); }
            return;
        }
        throw new java.io.IOException("too many redirects");
    }

    private static String resolveUrl(String base, String ref) {
        try { return new java.net.URL(new java.net.URL(base), ref).toString(); }
        catch (Exception e) { return ref; }
    }

    private static void writeFile(java.io.File f, String text) throws java.io.IOException {
        java.io.FileOutputStream out = new java.io.FileOutputStream(f);
        try { out.write(text.getBytes("UTF-8")); } finally { out.close(); }
    }

    private void runDownload(String id, String name, String src, DownloadTask t) {
        java.io.File dir = new java.io.File(offlineRoot(), id);
        try {
            deleteTree(dir);
            if (!dir.mkdirs()) throw new java.io.IOException("建目录失败");
            String playlistUrl = src;
            String text = new String(httpGet(src, 20000), "UTF-8");
            if (text.contains("#EXT-X-STREAM-INF")) {
                String variant = null;
                for (String raw : text.split("\r?\n")) {
                    String s = raw.trim();
                    if (!s.isEmpty() && !s.startsWith("#")) { variant = s; break; }
                }
                if (variant != null) {
                    playlistUrl = resolveUrl(src, variant);
                    text = new String(httpGet(playlistUrl, 20000), "UTF-8");
                }
            }
            java.util.List<String[]> media = new java.util.ArrayList<>();
            StringBuilder sb = new StringBuilder();
            int resIdx = 0;
            for (String raw : text.split("\r?\n")) {
                String l = raw.trim();
                if (l.isEmpty()) continue;
                if (l.startsWith("#")) {
                    if (l.contains("URI=\"")) {
                        java.util.regex.Matcher m = URI_ATTR.matcher(l);
                        StringBuffer buf = new StringBuffer();
                        while (m.find()) {
                            String local = "res" + (resIdx++) + ".bin";
                            media.add(new String[]{ resolveUrl(playlistUrl, m.group(1)), local });
                            m.appendReplacement(buf, "URI=\"" + local + "\"");
                        }
                        m.appendTail(buf);
                        sb.append(buf).append('\n');
                    } else sb.append(l).append('\n');
                } else {
                    String local = String.format("seg%05d.ts", media.size());
                    media.add(new String[]{ resolveUrl(playlistUrl, l), local });
                    sb.append(local).append('\n');
                }
            }
            t.total = media.size();
            if (t.total == 0) throw new java.io.IOException("清单里没有分片");
            final java.util.concurrent.atomic.AtomicInteger cursor = new java.util.concurrent.atomic.AtomicInteger(0);
            final java.util.concurrent.atomic.AtomicLong counter = new java.util.concurrent.atomic.AtomicLong(0);
            final java.util.concurrent.atomic.AtomicReference<String> failure = new java.util.concurrent.atomic.AtomicReference<>();
            final java.util.List<String[]> queue = media;
            final java.io.File outDir = dir;
            // 4 条并发：单连接只有一百多 KB/s，串行下一部电影要好几小时
            Thread[] workers = new Thread[3];
            for (int w = 0; w < workers.length; w++) {
                workers[w] = new Thread(() -> {
                    while (true) {
                        if (t.cancel || failure.get() != null) return;
                        int i = cursor.getAndIncrement();
                        if (i >= queue.size()) return;
                        String[] m = queue.get(i);
                        java.io.File target = new java.io.File(outDir, m[1]);
                        java.io.File tmp = new java.io.File(outDir, m[1] + ".part");
                        Exception last = null;
                        for (int attempt = 0; attempt < 4; attempt++) {
                            if (t.cancel) return;
                            try {
                                final java.io.FileOutputStream out = new java.io.FileOutputStream(tmp);
                                try {
                                    httpStream(m[0], 25000, in -> {
                                        byte[] buf = new byte[65536];
                                        int n;
                                        while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
                                    });
                                } finally { out.close(); }
                                if (!tmp.renameTo(target)) throw new java.io.IOException("写盘失败");
                                t.bytes = counter.addAndGet(target.length());
                                t.done = t.done + 1;
                                last = null;
                                break;
                            } catch (Exception e) {
                                last = e;
                                android.util.Log.w("LiteFlixDL", "seg " + m[1] + " try " + (attempt + 1) + " failed: " + e);
                                try { Thread.sleep(300L + 500L * attempt); } catch (InterruptedException ie) { return; }
                            }
                        }
                        if (last != null) {
                            failure.compareAndSet(null, String.valueOf(last.getMessage() == null ? last : last.getMessage()));
                            return;
                        }
                    }
                });
                workers[w].setDaemon(true);
                workers[w].start();
            }
            for (Thread w : workers) w.join();
            if (failure.get() != null) throw new java.io.IOException(failure.get());
            if (t.cancel) throw new java.io.IOException("已取消");
            long total = counter.get();
            writeFile(new java.io.File(dir, "index.m3u8"), sb.toString());
            org.json.JSONObject meta = new org.json.JSONObject();
            meta.put("id", id);
            meta.put("name", name == null ? id : name);
            meta.put("bytes", total);
            meta.put("files", t.total);
            meta.put("at", System.currentTimeMillis());
            writeFile(new java.io.File(dir, "meta.json"), meta.toString());
            t.state = "done";
        } catch (Exception e) {
            t.state = t.cancel ? "cancel" : "fail";
            t.err = String.valueOf(e.getMessage() == null ? e : e.getMessage());
            // 没有断点续传，取消/失败都把半成品删掉，别占着几百 MB
            deleteTree(dir);
        }
    }

    private String listOffline() {
        org.json.JSONArray arr = new org.json.JSONArray();
        java.io.File root = offlineRoot();
        java.io.File[] kids = root.listFiles();
        if (kids != null) {
            for (java.io.File d : kids) {
                if (!d.isDirectory()) continue;
                java.io.File meta = new java.io.File(d, "meta.json");
                java.io.File pl = new java.io.File(d, "index.m3u8");
                if (!meta.exists() || !pl.exists()) continue;
                try {
                    byte[] raw = new byte[(int) meta.length()];
                    java.io.FileInputStream in = new java.io.FileInputStream(meta);
                    try { //noinspection ResultOfMethodCallIgnored
                        in.read(raw); } finally { in.close(); }
                    org.json.JSONObject o = new org.json.JSONObject(new String(raw, "UTF-8"));
                    arr.put(o);
                } catch (Exception e) { /* 跳过损坏的缓存 */ }
            }
        }
        return arr.toString();
    }

    // 苹果CMS 采集接口代发：页面请求 https://mac-api.liteflix.local/<site>/api.php?...，
    // 这里换成真接口取数据，并补上 Access-Control-Allow-Origin，页面就当同源用。
    private WebResourceResponse serveMac(Uri uri) {
        try {
            String path = uri.getPath();
            if (path == null || path.length() < 2) return localError(404, "Not Found");
            String rest = path.substring(1);
            int cut = rest.indexOf('/');
            if (cut <= 0) return localError(404, "Not Found");
            String site = rest.substring(0, cut);
            String base = SRC.containsKey(site) ? SRC.get(site) : MAC_BASES.get(site);
            if (base == null) return localError(404, "Unknown site");
            String tail = rest.substring(cut);
            if (!tail.startsWith("/api.php/")) return localError(403, "Forbidden");
            String target = base + tail;
            String query = uri.getEncodedQuery();
            if (query != null && !query.isEmpty()) target = target + "?" + query;
            byte[] body = httpGet(target, 20000);
            java.util.Map<String, String> h = new java.util.HashMap<>();
            h.put("Access-Control-Allow-Origin", "*");
            h.put("Cache-Control", "no-store");
            return new WebResourceResponse("application/json", "UTF-8", 200, "OK", h,
                    new java.io.ByteArrayInputStream(body));
        } catch (Exception e) {
            return localError(502, "Upstream error");
        }
    }

    // App 内本地代理：页面请求 https://appassets.androidplatform.net/__proxy?u=<上游地址>，
    // 壳子用原生 HTTP 去取，m3u8 里的子清单/分片/密钥 URI 改写成同样的代理地址，
    // 页面仍是 https 同源，不需要放开明文流量。
    // 注意：usesCleartextTraffic=false 也会拦掉原生 HttpURLConnection 的 http 请求，
    // 所以 http 上游用原始 Socket 自己发 HTTP/1.1 GET（https 仍走 HttpURLConnection）。
    private static final String PROXY_PATH = "/__proxy";
    private static final int MAX_UPSTREAM = 32 * 1024 * 1024;
    private static final java.util.regex.Pattern M3U8_URI = java.util.regex.Pattern.compile("URI=\"([^\"]+)\"");

    private static final class Upstream {
        int code; String location; String contentType; String contentRange; byte[] body;
    }

    private static String proxied(String url) {
        return "https://" + HOST + PROXY_PATH + "?u=" + Uri.encode(url, "");
    }

    private static String rewriteM3u8(String text, String baseUrl) {
        StringBuilder sb = new StringBuilder(text.length() + 256);
        String[] lines = text.split("\r?\n", -1);
        for (int i = 0; i < lines.length; i++) {
            String ln = lines[i], t = ln.trim();
            if (!t.isEmpty()) {
                if (t.startsWith("#")) {
                    java.util.regex.Matcher m = M3U8_URI.matcher(ln);
                    StringBuffer out = new StringBuffer();
                    while (m.find()) {
                        String abs = resolveUrl(baseUrl, m.group(1));
                        m.appendReplacement(out, java.util.regex.Matcher.quoteReplacement("URI=\"" + proxied(abs) + "\""));
                    }
                    m.appendTail(out);
                    sb.append(out);
                } else {
                    sb.append(proxied(resolveUrl(baseUrl, t)));
                }
            }
            if (i < lines.length - 1) sb.append('\n');
        }
        return sb.toString();
    }

    private static byte[] readLimited(java.io.InputStream in, int max) throws java.io.IOException {
        try (java.io.InputStream src = in; java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream()) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = src.read(buf)) != -1) {
                out.write(buf, 0, n);
                if (out.size() >= max) break;
            }
            return out.toByteArray();
        }
    }

    private static String readHttpLine(java.io.InputStream in) throws java.io.IOException {
        java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream();
        int c, n = 0;
        while ((c = in.read()) != -1) {
            if (c == '\n') break;
            if (c != '\r') b.write(c);
            if (++n > 8192) break;
        }
        if (c == -1 && b.size() == 0) return null;
        return new String(b.toByteArray(), "ISO-8859-1");
    }

    private static byte[] readHttpBody(java.io.InputStream in, long contentLength, boolean chunked, int max) throws java.io.IOException {
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        if (chunked) {
            for (;;) {
                String line = readHttpLine(in);
                if (line == null) break;
                int semi = line.indexOf(';');
                String hex = (semi >= 0 ? line.substring(0, semi) : line).trim();
                if (hex.isEmpty()) continue;
                long size;
                try { size = Long.parseLong(hex, 16); } catch (Exception e) { break; }
                if (size <= 0) break;
                long left = size;
                while (left > 0) {
                    int n = in.read(buf, 0, (int) Math.min(buf.length, left));
                    if (n < 0) break;
                    out.write(buf, 0, n); left -= n;
                    if (out.size() >= max) return out.toByteArray();
                }
                readHttpLine(in);
            }
        } else if (contentLength >= 0) {
            long left = contentLength;
            while (left > 0) {
                int n = in.read(buf, 0, (int) Math.min(buf.length, left));
                if (n < 0) break;
                out.write(buf, 0, n); left -= n;
                if (out.size() >= max) break;
            }
        } else {
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
                if (out.size() >= max) break;
            }
        }
        return out.toByteArray();
    }

    private static Upstream fetchRawHttp(java.net.URL u, String range) throws java.io.IOException {
        String host = u.getHost();
        int port = u.getPort() > 0 ? u.getPort() : 80;
        String path = u.getFile();
        if (path == null || path.isEmpty()) path = "/";
        java.net.Socket s = new java.net.Socket();
        try {
            s.connect(new java.net.InetSocketAddress(host, port), 8000);
            s.setSoTimeout(15000);
            String hostHeader = (host.contains(":") ? "[" + host + "]" : host) + (port == 80 ? "" : ":" + port);
            StringBuilder req = new StringBuilder();
            req.append("GET ").append(path).append(" HTTP/1.1\r\n");
            req.append("Host: ").append(hostHeader).append("\r\n");
            req.append("User-Agent: ").append(UA).append("\r\n");
            req.append("Accept: */*\r\n");
            if (range != null && !range.isEmpty()) req.append("Range: ").append(range).append("\r\n");
            req.append("Connection: close\r\n\r\n");
            java.io.OutputStream os = s.getOutputStream();
            os.write(req.toString().getBytes("ISO-8859-1"));
            os.flush();
            java.io.InputStream in = new java.io.BufferedInputStream(s.getInputStream(), 16384);
            String status = readHttpLine(in);
            if (status == null || !status.startsWith("HTTP/")) throw new java.io.IOException("bad response");
            String[] parts = status.split(" ");
            if (parts.length < 2) throw new java.io.IOException("bad status");
            Upstream up = new Upstream();
            up.code = Integer.parseInt(parts[1].trim());
            long clen = -1; boolean chunked = false;
            String line;
            while ((line = readHttpLine(in)) != null && !line.isEmpty()) {
                int c = line.indexOf(':');
                if (c <= 0) continue;
                String k = line.substring(0, c).trim().toLowerCase(java.util.Locale.ROOT);
                String v = line.substring(c + 1).trim();
                if ("location".equals(k)) up.location = v;
                else if ("content-type".equals(k)) up.contentType = v;
                else if ("content-range".equals(k)) up.contentRange = v;
                else if ("content-length".equals(k)) { try { clen = Long.parseLong(v); } catch (Exception e) { /* */ } }
                else if ("transfer-encoding".equals(k) && v.toLowerCase(java.util.Locale.ROOT).contains("chunked")) chunked = true;
            }
            if (up.code == 200 || up.code == 206) up.body = readHttpBody(in, clen, chunked, MAX_UPSTREAM);
            return up;
        } finally {
            try { s.close(); } catch (Exception e) { /* */ }
        }
    }

    private static Upstream fetchHttps(java.net.URL u, String range) throws java.io.IOException {
        java.net.HttpURLConnection c = (java.net.HttpURLConnection) u.openConnection();
        try {
            c.setConnectTimeout(8000);
            c.setReadTimeout(15000);
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty("User-Agent", UA);
            c.setRequestProperty("Accept", "*/*");
            if (range != null && !range.isEmpty()) c.setRequestProperty("Range", range);
            int code = c.getResponseCode();
            Upstream up = new Upstream();
            up.code = code;
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                up.location = c.getHeaderField("Location");
                return up;
            }
            if (code != 200 && code != 206) return up;
            up.contentType = c.getContentType();
            up.contentRange = c.getHeaderField("Content-Range");
            up.body = readLimited(c.getInputStream(), MAX_UPSTREAM);
            return up;
        } finally {
            try { c.disconnect(); } catch (Exception e) { /* */ }
        }
    }

    private static Upstream fetchUpstream(java.net.URL u, String range) throws java.io.IOException {
        String proto = u.getProtocol();
        if ("http".equals(proto)) return fetchRawHttp(u, range);
        if ("https".equals(proto)) return fetchHttps(u, range);
        throw new java.io.IOException("bad scheme");
    }

    private WebResourceResponse serveProxy(Uri uri, WebResourceRequest request) {
        String cur = uri.getQueryParameter("u");
        if (cur == null || cur.isEmpty()) return localError(400, "Bad Request");
        try {
            java.util.Map<String, String> rh = request.getRequestHeaders();
            String range = rh == null ? null : rh.get("Range");
            for (int hop = 0; hop < 6; hop++) {
                java.net.URL u = new java.net.URL(cur);
                String proto = u.getProtocol();
                if (!"http".equals(proto) && !"https".equals(proto)) return localError(400, "Bad Scheme");
                Upstream up = fetchUpstream(u, range);
                if (up.code == 301 || up.code == 302 || up.code == 303 || up.code == 307 || up.code == 308) {
                    if (up.location == null) return localError(502, "Redirect without location");
                    cur = resolveUrl(cur, up.location);
                    continue;
                }
                if (up.code != 200 && up.code != 206) return localError(502, "Upstream " + up.code);
                byte[] body = up.body == null ? new byte[0] : up.body;
                java.util.Map<String, String> h = new java.util.HashMap<>();
                h.put("Access-Control-Allow-Origin", "*");
                h.put("Cache-Control", "no-store");
                if (up.code == 206 && up.contentRange != null) h.put("Content-Range", up.contentRange);
                String ctype = up.contentType;
                boolean maybeList = (ctype != null && ctype.toLowerCase(java.util.Locale.ROOT).contains("mpegurl"))
                        || cur.toLowerCase(java.util.Locale.ROOT).contains("m3u8");
                if (maybeList) {
                    String text = new String(body, "UTF-8");
                    if (text.contains("#EXTM3U")) {
                        String out = rewriteM3u8(text, cur);
                        return new WebResourceResponse("application/vnd.apple.mpegurl", "UTF-8", 200, "OK", h,
                                new java.io.ByteArrayInputStream(out.getBytes("UTF-8")));
                    }
                }
                String mime = ctype == null ? "application/octet-stream" : ctype.split(";")[0].trim();
                return new WebResourceResponse(mime, null, up.code, up.code == 206 ? "Partial Content" : "OK", h,
                        new java.io.ByteArrayInputStream(body));
            }
            return localError(502, "Too many redirects");
        } catch (Exception e) {
            return localError(502, "Proxy error");
        }
    }

    // 把本地缓存当成一个 https 站点回应给页面（hls.js 直接当普通 URL 拉）
    private WebResourceResponse serveOffline(Uri uri) {
        try {
            String path = uri.getPath();
            if (path == null) return localError(404, "Not Found");
            if (path.startsWith("/")) path = path.substring(1);
            path = Uri.decode(path);
            if (path.contains("..")) return localError(403, "Forbidden");
            java.io.File f = new java.io.File(offlineRoot(), path);
            if (!f.isFile()) return localError(404, "Not Found");
            String n = f.getName().toLowerCase(java.util.Locale.ROOT);
            String mime = n.endsWith(".m3u8") ? "application/vnd.apple.mpegurl"
                    : n.endsWith(".ts") ? "video/mp2t"
                    : n.endsWith(".m4s") ? "video/iso.segment" : "application/octet-stream";
            java.util.Map<String, String> h = new java.util.HashMap<>();
            h.put("Access-Control-Allow-Origin", "*");
            h.put("Cache-Control", "no-store");
            return new WebResourceResponse(mime, null, 200, "OK", h, new java.io.FileInputStream(f));
        } catch (Exception e) {
            return localError(500, "Offline error");
        }
    }

    private WebChromeClient.CustomViewCallback fullScreenCallback;
    private static final String HOST = "appassets.androidplatform.net";
    private static final List<String> AD_HOSTS = Arrays.asList(
        "holtsfingian.shop", "bancadeltempoidea.org", "fentpsyllid.com", "effirst.com",
        "doubleclick.net", "googleadservices.com", "google-analytics.com",
        "googlesyndication.com", "popads.net", "popcash.net"
    );
    private static final List<String> PAGE_HOSTS = Arrays.asList(
        "jtgflix.xyz", "cinezo.net", "cinezo.live", "vidlink.pro", "vidsrc.to",
        "vidsrc.vip", "vidsrc.cc", "vidsrc.me", "vidsrc.xyz", "vidfast.pro",
        "vidfast.in", "embed.su", "2embed.cc", "autoembed.cc",
        "superembed.stream", "multiembed.mov", "smashy.stream"
    );
    private static boolean matchesHost(String host, List<String> domains) {
        if (host == null) return false;
        String name = host.toLowerCase(java.util.Locale.ROOT);
        for (String domain : domains) if (name.equals(domain) || name.endsWith("." + domain)) return true;
        return false;
    }
    private static boolean isAd(Uri uri) {
        String host = uri.getHost();
        if (matchesHost(host, AD_HOSTS)) return true;
        if (host == null) return false;
        String name = host.toLowerCase(java.util.Locale.ROOT);
        return name.contains("popads") || name.contains("popcash") || name.contains("adserver");
    }
    private static WebResourceResponse blocked() {
        return new WebResourceResponse("text/plain", "UTF-8", new java.io.ByteArrayInputStream(new byte[0]));
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(Color.BLACK);
        getWindow().setNavigationBarColor(Color.BLACK);
        // 窗口底色也给黑：转屏/全屏切换那一瞬间不会闪白
        getWindow().setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(Color.BLACK));
        getWindow().getDecorView().setSystemUiVisibility(0);
        boolean debugBuild = (getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        qa = debugBuild && getIntent().getBooleanExtra("liteflix_qa", false);
        if (qa) try (InputStream in = getAssets().open("qa.mp4"); java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream()) {
            byte[] chunk=new byte[32768]; int count; while((count=in.read(chunk))!=-1)out.write(chunk,0,count); qaClip=out.toByteArray();
        } catch (java.io.IOException e) { android.util.Log.e(LOG,"QA_FAILED missing clip"); qa=false; }
        try { WebView.setWebContentsDebuggingEnabled(debugBuild); } catch (Throwable t) { /* 仅测试用 */ }
        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        // 播放器在 iframe 里自动起播时，Chrome 的自动播放策略会把声音静音。
        // 这里关掉「必须有用户手势」，线路自动起播才有声音。
        web.getSettings().setMediaPlaybackRequiresUserGesture(false);
        web.getSettings().setSupportMultipleWindows(true);
        web.getSettings().setJavaScriptCanOpenWindowsAutomatically(false);
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(android.webkit.ConsoleMessage m) {
                if (qa && ("https://" + HOST + "/qa.html").equals(m.sourceId()) && m.message().startsWith("QA_"))
                    android.util.Log.i(LOG,m.message());
                return true;
            }
            @Override public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, android.os.Message resultMsg) {
                return false;
            }
            @Override public void onShowCustomView(View view, CustomViewCallback callback) {
                if (fullScreenView != null) { callback.onCustomViewHidden(); return; }
                fullScreenView = view;
                fullScreenCallback = callback;
                FrameLayout decor = (FrameLayout) getWindow().getDecorView();
                decor.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                web.setVisibility(View.GONE);
                decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
            }
            @Override public void onHideCustomView() { hideFullScreen(); }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView view, String url) {
                if (HOST.equals(Uri.parse(url).getHost()))
                    view.evaluateJavascript("document.querySelectorAll('a[target=_blank]').forEach(a=>a.target='_self')", null);
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (OFFLINE_HOST.equals(uri.getHost())) return serveOffline(uri);
                if (MAC_HOST.equals(uri.getHost())) return serveMac(uri);
                if (isAd(uri)) return blocked();
                if (!HOST.equals(uri.getHost())) return null;
                String path = uri.getPath();
                if (PROXY_PATH.equals(path)) return serveProxy(uri, request);
                if ("/qa-a.mp4".equals(path) || "/qa-b.mp4".equals(path)) return qa ? qaMedia(request) : localError(404, "Not Found");
                if ("/qa-error.mp4".equals(path)) return localError(qa ? 503 : 404, qa ? "Service Unavailable" : "Not Found");
                if (("/qa.html".equals(path) && !qa) || "/qa.mp4".equals(path)) return localError(404, "Not Found");
                if (path == null || path.equals("/")) path = "/index.html";
                if (!path.matches("/[a-zA-Z0-9._-]+")) return new WebResourceResponse("text/plain", "UTF-8", null);
                try {
                    InputStream stream = getAssets().open(path.substring(1));
                    String mime = path.endsWith(".svg") ? "image/svg+xml" : path.endsWith(".js") ? "text/javascript" : path.endsWith(".webmanifest") ? "application/manifest+json" : "text/html";
                    return new WebResourceResponse(mime, "UTF-8", stream);
                } catch (Exception e) { return new WebResourceResponse("text/plain", "UTF-8", null); }
            }
            private void reportRouteFailure(WebResourceRequest request, String kind, int code) {
                Uri u = request.getUrl();
                String host=u.getHost(), path=u.getPath();
                if (host==null || path==null || !path.startsWith("/embed/")) return;
                if (!Arrays.asList("vidsrc.to","vidsrc.ir","vidsrc.mov").contains(host)) return;
                android.util.Log.i("LiteFlixRoute",kind+" "+host+" status="+code);
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, android.webkit.WebResourceError e) {
                reportRouteFailure(request,"TRANSPORT",e.getErrorCode()); super.onReceivedError(view,request,e);
            }
            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                reportRouteFailure(request,"HTTP",response.getStatusCode()); super.onReceivedHttpError(view,request,response);
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (HOST.equals(uri.getHost())) return false;
                if (isAd(uri)) return true;
                if (!"https".equalsIgnoreCase(uri.getScheme())) return true;
                if (!request.isForMainFrame()) return false;
                return !matchesHost(uri.getHost(), PAGE_HOSTS);
            }
        });
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            final int startBottom = web.getPaddingBottom();
            web.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets nav = insets.getInsets(android.view.WindowInsets.Type.navigationBars());
                v.setPadding(v.getPaddingLeft(), v.getPaddingTop(), v.getPaddingRight(), startBottom + nav.bottom);
                return insets;
            });
        }
        web.addJavascriptInterface(new Bridge(), "LiteFlixNative");

        // WebView 不会收到系统的 online/offline 事件（navigator.onLine 恒为 true），
        // 这里用系统网络回调代替：只要有网络可用就向页面派发一次 online，
        // 播放器的恢复逻辑只把它当作「重试当前线路/当前台」的信号，不区分网络类型。
        try {
            final ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null) {
                ConnectivityManager.NetworkCallback cb = new ConnectivityManager.NetworkCallback() {
                    @Override public void onAvailable(android.net.Network network) {
                        runOnUiThread(() -> {
                            try { if (web != null) web.evaluateJavascript("window.dispatchEvent(new Event('online'))", null); }
                            catch (Throwable t) { /* 页面已销毁时忽略 */ }
                        });
                    }
                };
                if (android.os.Build.VERSION.SDK_INT >= 24) cm.registerDefaultNetworkCallback(cb);
                else cm.registerNetworkCallback(new NetworkRequest.Builder().build(), cb);
                netCallback = cb;
            }
        } catch (Throwable t) { /* 网络回调只用于加快重试，注册失败不影响播放 */ }

        // 安装结果：系统需要用户点「安装」时把那个界面拉起来
        android.content.BroadcastReceiver installRx = new android.content.BroadcastReceiver() {
            @Override public void onReceive(android.content.Context ctx, android.content.Intent i) {
                int st = i.getIntExtra(android.content.pm.PackageInstaller.EXTRA_STATUS, -1);
                android.content.Intent user = i.getParcelableExtra(android.content.Intent.EXTRA_INTENT);
                if (st == android.content.pm.PackageInstaller.STATUS_PENDING_USER_ACTION && user != null) {
                    user.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
                    try { startActivity(user); } catch (Exception e) { /* */ }
                    return;
                }
                if (st == android.content.pm.PackageInstaller.STATUS_SUCCESS) setUpdateState("装好了，重新打开就是新版");
                else setUpdateState("没有装成（状态 " + st + "），可以从浏览器手动下载");
            }
        };
        android.content.IntentFilter uf = new android.content.IntentFilter(INSTALL_ACTION);
        if (android.os.Build.VERSION.SDK_INT >= 33) registerReceiver(installRx, uf, android.content.Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(installRx, uf);
        setContentView(web);
        web.loadUrl("https://" + HOST + (qa ? "/qa.html" : "/index.html"));
    }
    private void hideFullScreen() {
        if (fullScreenView == null) return;
        FrameLayout decor = (FrameLayout) getWindow().getDecorView();
        decor.removeView(fullScreenView);
        fullScreenView = null;
        web.setVisibility(View.VISIBLE);
        decor.setSystemUiVisibility(0);
        if (fullScreenCallback != null) fullScreenCallback.onCustomViewHidden();
        fullScreenCallback = null;
    }
    @Override public void onBackPressed() {
        if (fullScreenView != null) { hideFullScreen(); return; }
        String current = web.getUrl();
        if (current == null) return;
        if (!HOST.equals(Uri.parse(current).getHost())) {
            if (web.canGoBack()) web.goBack(); else web.loadUrl("https://" + HOST + "/index.html");
            return;
        }
        web.evaluateJavascript("(function(){try{return window.LFBack?LFBack()===true:false}catch(e){return false}})()", value -> {
            if (!"true".equals(value)) runOnUiThread(() -> { if (web.canGoBack()) web.goBack(); else MainActivity.super.onBackPressed(); });
        });
    }
    @Override protected void onStop() {
        if (officialDialog != null) officialDialog.dismiss();
        super.onStop();
    }

    @Override protected void onDestroy() {
        if (officialDialog != null) officialDialog.dismiss();
        try {
            if (netCallback != null) {
                ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
                if (cm != null) cm.unregisterNetworkCallback(netCallback);
            }
        } catch (Throwable t) { /* 退出时忽略 */ }
        web.destroy(); super.onDestroy();
    }
}
