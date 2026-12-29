package app.liteflix.mobile.a3pauseqa;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import java.io.*;
import java.net.*;
import java.util.*;
import java.security.cert.Certificate;
import javax.net.ssl.HttpsURLConnection;
public final class ServeIntegration {
 private static final String HOST="appassets.androidplatform.net";
 private static final String URI="https://"+HOST+CuratedProgressiveMedia.PATH;
 private static final byte[] BODY=new byte[]{1,2,3};
 private static int code=206, connections=0, assertions=0;
 private static String type="video/webm", cr="bytes 100-102/1000";
 private static boolean ioFail=false;
 private static Fake last;
 private static void check(boolean c){assertions++;if(!c)throw new AssertionError("case "+assertions);}
 static final class Fake extends HttpsURLConnection {
   boolean disconnected,closed,read;
   Fake(URL u){super(u);}
   @Override public void connect(){}
   @Override public void disconnect(){disconnected=true;}
   @Override public boolean usingProxy(){return false;}
   @Override public int getResponseCode() throws IOException {if(ioFail)throw new IOException("lab");return code;}
   @Override public String getHeaderField(String k) {
    if(k.equals("Content-Range"))return cr;
    if(k.equals("Content-Length"))return "3";
    if(k.equals("Accept-Ranges"))return "bytes";
    if(k.equals("Location"))return "https://example.invalid/not-followed";
    return null;
   }
   @Override public String getContentType(){return type;}
   @Override public String getContentEncoding(){return null;}
   @Override public InputStream getInputStream(){read=true;return new ByteArrayInputStream(BODY){@Override public void close(){closed=true;}};}
   @Override public String getCipherSuite(){return "isolated fake, no TLS validation claim";}
   @Override public Certificate[] getLocalCertificates(){return null;}
   @Override public Certificate[] getServerCertificates(){return null;}
 }
 static WebResourceResponse serve(String uri,String method,boolean frame,boolean enable, Map<String,String> headers){
  return CuratedProgressiveMedia.serve(new WebResourceRequest(){
   public Uri getUrl(){return new Uri(uri);}
   public String getMethod(){return method;}
   public boolean isForMainFrame(){return frame;}
   public Map<String,String> getRequestHeaders(){return headers;}
  },HOST,enable);
 }
 public static void main(String[] args) throws Exception {
  URL.setURLStreamHandlerFactory(protocol->"https".equals(protocol)?new URLStreamHandler(){
    protected URLConnection openConnection(URL u){
      check(CuratedProgressiveMedia.SOURCE.equals(u.toString()));connections++;return last=new Fake(u);
    }
  }:null);
  Map<String,String> req=new LinkedHashMap<>();
  req.put("range","bytes=100-102");req.put("Cookie","synthetic=1");req.put("Authorization","synthetic");req.put("Referer","https://example.invalid/");
  check(serve(URI,"GET",false,false,req).code==404);
  check(serve(URI+"?no=1","GET",false,true,req).code==404);
  check(serve(URI,"POST",false,true,req).code==405);
  check(serve(URI,"GET",true,true,req).code==405);
  Map<String,String> bad=new LinkedHashMap<>(req);bad.put("RANGE","bytes=0-");
  check(serve(URI,"GET",false,true,bad).code==400 && connections==0);
  WebResourceResponse result=serve(URI,"GET",false,true,req);
  check(result.code==206 && result.mime.equals("video/webm"));
  check(result.headers.get("Content-Range").equals(cr));
  check(result.headers.get("Content-Length").equals("3"));
  check(!result.headers.containsKey("Location"));
  check(last.getRequestProperty("Range").equals("bytes=100-102") && !last.getInstanceFollowRedirects());
  check(last.getRequestProperty("Cookie")==null && last.getRequestProperty("Authorization")==null && last.getRequestProperty("Referer")==null);
  check(result.data.read()==1 && result.data.read()==2 && result.data.read()==3 && result.data.read()==-1);
  result.data.close();check(last.disconnected && last.closed);
  code=302;check(serve(URI,"GET",false,true,req).code==502 && connections==2 && last.disconnected && !last.read);
  code=206;type="text/html";check(serve(URI,"GET",false,true,req).code==502 && last.disconnected && !last.read);
  type="video/webm";cr="bytes 200-202/1000";check(serve(URI,"GET",false,true,req).code==502 && last.disconnected && !last.read);
  ioFail=true;check(serve(URI,"GET",false,true,req).code==502 && last.disconnected && !last.read);
  System.out.println("Native route integration assertions: "+assertions+" passed; 5 upstream requests simulated; no network or phone used.");
 }
}
