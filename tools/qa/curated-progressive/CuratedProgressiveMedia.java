package app.liteflix.mobile.a3pauseqa;

import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import java.io.ByteArrayInputStream;
import java.io.FilterInputStream;
import java.io.InputStream;
import java.io.IOException;
import java.net.URL;
import java.util.LinkedHashMap;
import java.util.Map;
import javax.net.ssl.HttpsURLConnection;

/** QA-only (not copied into the app source tree), fixed licensed file, no external URL input. */
final class CuratedProgressiveMedia {
    static final String PATH = "/qa-curated-file.webm";
    static final String SOURCE = "https://upload.wikimedia.org/wikipedia/commons/7/79/Morevna_Project_-_Pepper%26Carrot_%28animated_comic%29_-_Episode_6_-_The_Potion_Contest.webm";
    private CuratedProgressiveMedia() {}

    static boolean routeMatches(String uri, String appHost) {
        return ("https://" + appHost + PATH).equals(uri);
    }

    static boolean rangeAllowed(String range) {
        if (range == null) return true;
        if (!range.matches("bytes=[0-9]{1,12}-[0-9]{0,12}")) return false;
        int dash=range.indexOf('-');
        return dash == range.length()-1 || Long.parseLong(range.substring(6,dash)) <= Long.parseLong(range.substring(dash+1));
    }

    static boolean responseAllowed(int code, String type, String encoding, String range, String contentRange) {
        if (!rangeAllowed(range) || code != (range == null ? 200 : 206)) return false;
        if (!"video/webm".equalsIgnoreCase(type)) return false;
        if (encoding != null && !"identity".equalsIgnoreCase(encoding)) return false;
        if (range == null) return contentRange == null;
        if (contentRange == null || !contentRange.matches("bytes [0-9]{1,12}-[0-9]{1,12}/[0-9]{1,12}")) return false;
        long start=Long.parseLong(range.substring(6,range.indexOf('-')));
        int dash=contentRange.indexOf('-'), slash=contentRange.indexOf('/');
        long a=Long.parseLong(contentRange.substring(6,dash));
        long b=Long.parseLong(contentRange.substring(dash+1,slash));
        long total=Long.parseLong(contentRange.substring(slash+1));
        String end=range.substring(range.indexOf('-')+1);
        return a == start && a <= b && b < total && (end.isEmpty() || b <= Long.parseLong(end));
    }

    private static WebResourceResponse denial(int code, String reason) {
        Map<String,String> headers=new LinkedHashMap<>();
        headers.put("Cache-Control","no-store");
        return new WebResourceResponse("text/plain","UTF-8",code,reason,headers,new ByteArrayInputStream(new byte[0]));
    }

    static WebResourceResponse serve(WebResourceRequest req, String appHost, boolean enabled) {
        if (!enabled || !routeMatches(req.getUrl().toString(),appHost)) return denial(404,"Not Found");
        if (!"GET".equals(req.getMethod()) || req.isForMainFrame()) return denial(405,"Method Not Allowed");
        String range=null;
        boolean hasRange=false;
        for (Map.Entry<String,String> e : req.getRequestHeaders().entrySet()) {
            if ("Range".equalsIgnoreCase(e.getKey())) {
                if (hasRange) return denial(400,"Bad Request");
                hasRange=true;
                range=e.getValue();
            }
        }
        if (!rangeAllowed(range)) return denial(400,"Bad Request");
        HttpsURLConnection conn=null;
        try {
            conn=(HttpsURLConnection)new URL(SOURCE).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(18000);
            conn.setUseCaches(false);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("Accept","video/webm");
            conn.setRequestProperty("Accept-Encoding","identity");
            conn.setRequestProperty("User-Agent","LiteFlix-QA/2.7 (Curated progressive validation)");
            if (range != null) conn.setRequestProperty("Range",range);
            int code=conn.getResponseCode();
            String cr=conn.getHeaderField("Content-Range");
            if (!responseAllowed(code,conn.getContentType(),conn.getContentEncoding(),range,cr)) {
                conn.disconnect();
                return denial(502,"Unavailable");
            }
            Map<String,String> headers=new LinkedHashMap<>();
            headers.put("Cache-Control","no-store");
            headers.put("Content-Type","video/webm");
            if (cr != null) headers.put("Content-Range",cr);
            String length=conn.getHeaderField("Content-Length");
            if (length != null && length.matches("[0-9]{1,12}")) headers.put("Content-Length",length);
            if ("bytes".equalsIgnoreCase(conn.getHeaderField("Accept-Ranges"))) headers.put("Accept-Ranges","bytes");
            final HttpsURLConnection live=conn;
            InputStream stream=new FilterInputStream(live.getInputStream()) {
                @Override public void close() throws IOException {
                    try { super.close(); } finally { live.disconnect(); }
                }
            };
            return new WebResourceResponse("video/webm",null,code,code==206?"Partial Content":"OK",headers,stream);
        } catch (Exception ex) {
            if (conn != null) conn.disconnect();
            return denial(502,"Unavailable");
        }
    }
}
