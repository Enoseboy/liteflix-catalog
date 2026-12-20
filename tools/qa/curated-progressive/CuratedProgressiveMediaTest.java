package app.liteflix.mobile.a3pauseqa;

public final class CuratedProgressiveMediaTest {
    private static int seen;
    private static void check(boolean ok) { seen++; if (!ok) throw new AssertionError("check " + seen); }
    public static void main(String[] args) {
        String trusted="appassets.androidplatform.net";
        String path="https://"+trusted+CuratedProgressiveMedia.PATH;
        check(CuratedProgressiveMedia.routeMatches(path,trusted));
        check(!CuratedProgressiveMedia.routeMatches(path+"?url=https://example.invalid",trusted));
        check(!CuratedProgressiveMedia.routeMatches(path+"#x",trusted));
        check(!CuratedProgressiveMedia.routeMatches(path.replace("https:", "http:"),trusted));
        check(!CuratedProgressiveMedia.routeMatches(path.replace(trusted, trusted+".example.invalid"),trusted));
        check(!CuratedProgressiveMedia.routeMatches(path.replace(trusted, "abcdef@"+trusted),trusted));
        check(CuratedProgressiveMedia.rangeAllowed(null));
        check(CuratedProgressiveMedia.rangeAllowed("bytes=0-"));
        check(CuratedProgressiveMedia.rangeAllowed("bytes=600102-651102"));
        check(!CuratedProgressiveMedia.rangeAllowed("bytes=9-2"));
        check(!CuratedProgressiveMedia.rangeAllowed("bytes=0-1,5-9"));
        check(!CuratedProgressiveMedia.rangeAllowed("bytes=0-\nX-Injection: 1"));
        check(!CuratedProgressiveMedia.rangeAllowed("bytes=9999999999999-"));
        check(!CuratedProgressiveMedia.rangeAllowed("bytes=-200"));
        check(CuratedProgressiveMedia.responseAllowed(200,"video/webm",null,null,null));
        check(CuratedProgressiveMedia.responseAllowed(206,"video/webm",null,"bytes=200-","bytes 200-900/901"));
        check(CuratedProgressiveMedia.responseAllowed(206,"video/webm","identity","bytes=33-34","bytes 33-34/900"));
        check(!CuratedProgressiveMedia.responseAllowed(206,"video/webm",null,"bytes=33-34","bytes 34-34/900"));
        check(!CuratedProgressiveMedia.responseAllowed(206,"video/webm",null,"bytes=33-34","bytes 33-35/900"));
        check(!CuratedProgressiveMedia.responseAllowed(206,"video/webm",null,"bytes=33-34","bytes 33-34/34"));
        check(!CuratedProgressiveMedia.responseAllowed(206,"video/webm",null,"bytes=33-34","bytes 35-33/900"));
        check(!CuratedProgressiveMedia.responseAllowed(206,"text/html",null,"bytes=0-","bytes 0-100/900"));
        check(!CuratedProgressiveMedia.responseAllowed(206,"video/webm","gzip","bytes=0-","bytes 0-100/900"));
        check(!CuratedProgressiveMedia.responseAllowed(206,"video/webm",null,"bytes=0-","bytes 0-100/*"));
        check(!CuratedProgressiveMedia.responseAllowed(200,"video/webm",null,"bytes=0-",null));
        check(!CuratedProgressiveMedia.responseAllowed(206,"video/webm",null,null,"bytes 0-100/900"));
        check(!CuratedProgressiveMedia.responseAllowed(404,"video/webm",null,null,null));
        for (int code : new int[]{301,302,303,307,308,429}) {
            check(!CuratedProgressiveMedia.responseAllowed(code,"video/webm",null,null,null));
        }
        System.out.println(seen+" policy fixtures passed");
    }
}
