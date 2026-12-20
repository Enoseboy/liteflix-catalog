package android.webkit;
import android.net.Uri;
import java.util.Map;
public interface WebResourceRequest {
 Uri getUrl(); String getMethod(); boolean isForMainFrame(); Map<String,String> getRequestHeaders();
}
