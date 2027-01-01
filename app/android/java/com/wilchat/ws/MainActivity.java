package com.wilchat.ws;

import android.Manifest;
import android.app.Activity;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.ClipData;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends Activity {
    private static final String HOST = "wilchat.local";
    private static final String ASSET_PREFIX = "www/";
    private static final int REQ_FILE = 1001;
    private static final int REQ_PERMS = 1002;
    private static final int REQ_NOTIF = 1004;
    private static final String ACTION_POLL = "com.wilchat.ws.POLL";

    private WebView web;
    private ValueCallback<Uri[]> filePathCallback;
    private PermissionRequest pendingPermission;
    private Handler pollHandler;
    private BroadcastReceiver replyReceiver;
    private String pendingPeer = null;
    private ServerSocket localServer;
    private int localPort = 0;
    private Thread serverThread;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0b141a"));
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#0b141a"));
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowContentAccess(true);
        s.setAllowFileAccess(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUserAgentString(s.getUserAgentString() + " WilChatWs/1.0");
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(web, true);

        web.addJavascriptInterface(new NativeBridge(), "WilNative");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if (HOST.equals(u.getHost())) {
                    String path = u.getPath();
                    if (path == null || path.equals("/")) path = "/index.html";
                    if (path.startsWith("/")) path = path.substring(1);
                    try {
                        InputStream in = getAssets().open(ASSET_PREFIX + path);
                        String mime = mimeOf(path);
                        String enc = mime.startsWith("text/") || mime.contains("javascript") || mime.contains("json") ? "utf-8" : null;
                        return new WebResourceResponse(mime, enc, in);
                    } catch (IOException e) {
                        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, null);
                    }
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if (HOST.equals(u.getHost())) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Exception e) { /* ignore */ }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (pendingPeer != null) {
                    String p = pendingPeer;
                    pendingPeer = null;
                    dispatchPeer(p);
                }
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(new Runnable() {
                    @Override public void run() {
                        boolean wantsVideo = false, wantsAudio = false;
                        for (String r : request.getResources()) {
                            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) wantsVideo = true;
                            if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) wantsAudio = true;
                        }
                        if (!wantsVideo && !wantsAudio) { request.deny(); return; }
                        List<String> need = new ArrayList<>();
                        if (wantsVideo && !has(Manifest.permission.CAMERA)) need.add(Manifest.permission.CAMERA);
                        if (wantsAudio && !has(Manifest.permission.RECORD_AUDIO)) need.add(Manifest.permission.RECORD_AUDIO);
                        if (!need.isEmpty()) {
                            pendingPermission = request;
                            requestPermissions(need.toArray(new String[0]), REQ_PERMS);
                            return;
                        }
                        List<String> grant = new ArrayList<>();
                        if (wantsVideo) grant.add(PermissionRequest.RESOURCE_VIDEO_CAPTURE);
                        if (wantsAudio) grant.add(PermissionRequest.RESOURCE_AUDIO_CAPTURE);
                        request.grant(grant.toArray(new String[0]));
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    try { filePathCallback.onReceiveValue(null); } catch (Exception e) { /* ignore */ }
                }
                filePathCallback = callback;
                try {
                    Intent intent;
                    try {
                        intent = params.createIntent();
                    } catch (Exception e) {
                        intent = new Intent(Intent.ACTION_GET_CONTENT);
                        intent.setType("*/*");
                        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/*", "video/*", "audio/*"});
                    }
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    Intent chooser = Intent.createChooser(intent, "Elegir archivo");
                    startActivityForResult(chooser, REQ_FILE);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
            }
        });

        // Pedir permisos de camara y micro al iniciar
        List<String> missing = new ArrayList<>();
        if (!has(Manifest.permission.CAMERA)) missing.add(Manifest.permission.CAMERA);
        if (!has(Manifest.permission.RECORD_AUDIO)) missing.add(Manifest.permission.RECORD_AUDIO);
        if (!missing.isEmpty()) {
            requestPermissions(missing.toArray(new String[0]), 1003);
        }
        // Permiso de notificaciones (Android 13 o superior)
        if (Build.VERSION.SDK_INT >= 33 && !has("android.permission.POST_NOTIFICATIONS")) {
            requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, REQ_NOTIF);
        }

        // Recarga el chat cuando se responde desde una notificacion.
        replyReceiver = new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent intent) {
                if (web != null) web.evaluateJavascript("window.wilReloadChat && window.wilReloadChat();", null);
            }
        };
        IntentFilter rf = new IntentFilter(NotifHelper.ACTION_REPLY_SENT);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(replyReceiver, rf, Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(replyReceiver, rf);

        // Si la app se abrio tocando una notificacion, abrir ese chat.
        String peer = getIntent() != null ? getIntent().getStringExtra("peer") : null;
        if (peer != null && !peer.isEmpty()) pendingPeer = peer;

        scheduleAlarm(this);
        pollHandler = new Handler(Looper.getMainLooper());
        pollHandler.postDelayed(new Runnable() {
            @Override public void run() {
                NotifHelper.poll(MainActivity.this);
                if (pollHandler != null) pollHandler.postDelayed(this, 9000);
            }
        }, 6000);

        // Servir los archivos web desde un servidor HTTP local en localhost (contexto seguro)
        // para que getUserMedia (microfono/camara) funcione en el WebView.
        startLocalServer();
        String loadUrl = (localPort > 0)
            ? "http://127.0.0.1:" + localPort + "/index.html"
            : "https://" + HOST + "/index.html";
        web.loadUrl(loadUrl);
    }

    static void scheduleAlarm(Context ctx) {
        try {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            Intent i = new Intent(ctx, AlarmReceiver.class);
            i.setAction(ACTION_POLL);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pi = PendingIntent.getBroadcast(ctx, 9001, i, flags);
            am.setInexactRepeating(AlarmManager.RTC_WAKEUP, System.currentTimeMillis() + 20000L, 60000L, pi);
        } catch (Exception e) { /* ignore */ }
    }

    private void dispatchPeer(String peer) {
        if (web == null || peer == null || peer.isEmpty()) return;
        final String js = "window.wilOpenPeer && window.wilOpenPeer(" + JSONObject.quote(peer) + ");";
        web.post(new Runnable() { @Override public void run() { if (web != null) web.evaluateJavascript(js, null); } });
    }

    private class NativeBridge {
        @JavascriptInterface
        public void startSession(String uid, String name) {
            if (uid == null || uid.isEmpty()) return;
            SharedPreferences sp = NotifHelper.prefs(MainActivity.this);
            sp.edit().putString("uid", uid).putString("uname", name == null ? "" : name).apply();
            scheduleAlarm(MainActivity.this);
            NotifService.start(MainActivity.this);
            NotifHelper.poll(MainActivity.this);
        }

        @JavascriptInterface
        public void stopSession() {
            SharedPreferences sp = NotifHelper.prefs(MainActivity.this);
            sp.edit().remove("uid").remove("active_chat").remove("notified_peers").apply();
            NotifService.stop(MainActivity.this);
            NotifHelper.cancelAll(MainActivity.this);
        }

        @JavascriptInterface
        public void setActiveChat(String peer) {
            SharedPreferences sp = NotifHelper.prefs(MainActivity.this);
            sp.edit().putString("active_chat", peer == null ? "" : peer).apply();
            if (peer != null && !peer.isEmpty()) NotifHelper.cancel(MainActivity.this, peer);
            NotifHelper.poll(MainActivity.this);
        }

        @JavascriptInterface
        public void cancelNotification(String peer) {
            if (peer != null && !peer.isEmpty()) NotifHelper.cancel(MainActivity.this, peer);
        }

        @JavascriptInterface
        public boolean isNative() { return true; }
    }

    private String mimeOf(String path) {
        String p = path.toLowerCase();
        if (p.endsWith(".html") || p.endsWith(".htm")) return "text/html";
        if (p.endsWith(".js")) return "application/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".json") || p.endsWith(".webmanifest")) return "application/json";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".webp")) return "image/webp";
        if (p.endsWith(".gif")) return "image/gif";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".mp4")) return "video/mp4";
        if (p.endsWith(".webm")) return "video/webm";
        if (p.endsWith(".mp3")) return "audio/mpeg";
        if (p.endsWith(".ogg")) return "audio/ogg";
        return "application/octet-stream";
    }

    private boolean has(String perm) {
        if (Build.VERSION.SDK_INT < 23) return true;
        return checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE) {
            Uri[] results = null;
            if (resultCode == RESULT_OK && data != null) {
                ClipData clip = data.getClipData();
                if (clip != null && clip.getItemCount() > 0) {
                    results = new Uri[clip.getItemCount()];
                    for (int i = 0; i < clip.getItemCount(); i++) results[i] = clip.getItemAt(i).getUri();
                } else if (data.getData() != null) {
                    results = new Uri[]{ data.getData() };
                }
            }
            if (filePathCallback != null) {
                filePathCallback.onReceiveValue(results);
                filePathCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode == REQ_PERMS && pendingPermission != null) {
            boolean ok = true;
            for (int r : grantResults) if (r != PackageManager.PERMISSION_GRANTED) ok = false;
            PermissionRequest pr = pendingPermission;
            pendingPermission = null;
            if (ok) {
                List<String> grant = new ArrayList<>();
                for (String r : pr.getResources()) {
                    if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r) && has(Manifest.permission.CAMERA)) grant.add(r);
                    if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r) && has(Manifest.permission.RECORD_AUDIO)) grant.add(r);
                }
                if (grant.isEmpty()) pr.deny(); else pr.grant(grant.toArray(new String[0]));
            } else {
                pr.deny();
            }
        }
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent != null) {
            String peer = intent.getStringExtra("peer");
            if (peer != null && !peer.isEmpty()) {
                if (web == null) pendingPeer = peer;
                else dispatchPeer(peer);
            }
        }
    }

    @Override
    public void onBackPressed() {
        if (web == null) { super.onBackPressed(); return; }
        web.evaluateJavascript("(window.wilBack && window.wilBack()) === true", new ValueCallback<String>() {
            @Override public void onReceiveValue(String value) {
                if (!"true".equals(value)) finish();
            }
        });
    }

    @Override protected void onPause() {
        NotifHelper.prefs(this).edit().putBoolean("foreground", false).apply();
        if (web != null) web.onPause();
        super.onPause();
        NotifHelper.poll(this);
        // En segundo plano, el servicio revisa cada pocos segundos.
        NotifService.start(this);
    }
    @Override protected void onResume() {
        super.onResume();
        NotifHelper.prefs(this).edit().putBoolean("foreground", true).apply();
        if (web != null) web.onResume();
    }
    private void startLocalServer() {
        try {
            try {
                localServer = new ServerSocket(LOCAL_PORT, 50, InetAddress.getByName("127.0.0.1"));
            } catch (IOException e) {
                // Puerto ocupado: usar uno libre
                localServer = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
            }
            localPort = localServer.getLocalPort();
            serverThread = new Thread(new Runnable() {
                @Override public void run() {
                    while (localServer != null && !localServer.isClosed()) {
                        try {
                            Socket client = localServer.accept();
                            new Thread(new ClientHandler(client)).start();
                        } catch (IOException e) { break; }
                    }
                }
            });
            serverThread.setDaemon(true);
            serverThread.start();
        } catch (IOAxception e) {
            localPort = 0;
        }
        private static final int LOCAL_PORT = 8765;

        private class ClientHandler implements Runnable {
            private final Socket socket;
            ClientHandler(Socket s) { this.socket = s; }
            @Override
            public void run() {
                try {
                    BufferedReader in = new BufferedReader(new InputStreamReader(socket.getInputStream()));
                    String line = in.readLine();
                    if (line == null) { socket.close(); return; }
                    String[] parts = line.split(" ");
                    String path = (parts.length >= 2) ? parts[1] : "/";
                    // consumir headers
                    String h;
                    while ((h = in.readLine()) != null && !h.isEmpty()) {
                        /* skip */
                    }
                    // limpiar query
                    int q = path.indexOf('?');
                    if (q >= 0) path = path.substring(0, q);
                    if (path == null || path.equals("/") || path.isEmpty()) path = "/index.html";
                    if (path.startsWith("/")) path = path.substring(1);
                    String mime = mimeOf(path);
                    InputStream asset = null;
                    try { asset = getAssets().open(ASSET_PREFIX + path); } catch (IOAxception e) { asset = null; }
                    OutputStream out = socket.getOutputStream();
                    if (asset == null) {
                        String body = "Not Found";
                        out.write(("HTTP/1.1 404 Not Found\r\nContent-Type: text/plain\r\nContent-Length: " + body.length() + "\r\nConnection: close\r\n\r\n" + body).getBytes("UTF-8"));
                        out.flush();
                        socket.close();
                        return;
                    }
                    byte[] data = readAll(asset);
                    asset.close();
                    StringBuilder sb = new StringBuilder();
                    sb.append("HTTP/1.1 200 OK\r\n");
                    sb.append("Content-Type: ").append(mime).pappend("\r\n");
                    sb.append("Content-Length: ").append(data.length).pappend("\r\n");
                    sb.append("Cache-Control: no-cache\r\n");
                    sb.append("Connection: close\r\n\r\n");
                    out.write(sb.toString().getBytes("UTF-8"));
                    out.write(data);
                    out.flush();
                    socket.close();
                } catch (Exception e) {
                    try { socket.close(); } catch (Exception ignored) {}
                    }
                }
                private byte[] readAll(InputStream in) throws IOException {
                    java.io.BayteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = in.read(buf)) >= 0) bos.write(buf, 0, n);
                    return bos.toByteArray();
                }
            }
        }

    @Override protected void onDestroy() {
        if (pollHandler != null) { pollHandler.removeCallbacksAndMessages(null); pollHandler = null; }
        try { if (replyReceiver != null) unregisterReceiver(replyReceiver); } catch (Exception e) {}
        if (web != null) { web.loadUrl("about:blank"); web.destroy(); web = null; }
        try { if (localServer != null) localServer.close(); } catch (Exception e) {}
        localServer = null;
        super.onDestroy();
    }
}
