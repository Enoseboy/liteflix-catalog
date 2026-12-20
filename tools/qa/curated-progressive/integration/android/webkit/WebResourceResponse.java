package android.webkit;
import java.io.InputStream;
import java.util.Map;
public final class WebResourceResponse {
 public final String mime; public final int code; public final Map<String,String> headers; public final InputStream data;
 public WebResourceResponse(String mime,String encoding,int code,String reason,Map<String,String> headers,InputStream data){
 this.mime=mime;this.code=code;this.headers=headers;this.data=data; }
}
