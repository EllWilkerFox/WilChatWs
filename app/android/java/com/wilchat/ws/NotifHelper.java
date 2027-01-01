package com.wilchat.ws;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.RemoteInput;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;

/* Notificaciones de mensajes nuevos con contador de no leidos y respuesta rapida. */
public class NotifHelper {
    public static final String API = "https://wil-chat-ws-l38trv-preview.freebuff.site";
    public static final String PREFS = "wilchat";
    public static final String CHANNEL = "mensajes";
    public static final String ACTION_REPLY = "com.wilchat.ws.REPLY";
    public static final String ACTION_REPLY_SENT = "com.wilchat.ws.REPLY_SENT";
    public static final String KEY_REPLY = "reply_text";
    private static boolean polling = false;
    private static final long CACHE_MS = 60000L;
    private static long hidesAt = 0;
    private static JSONArray hidesCache = null;
    private static long namesAt = 0;
    private static Map<String, String> namesCache = null;

    public static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static String preview(JSONObject m) {
        String kind = m.optString("kind", "");
        String body = m.isNull("body") ? "" : m.optString("body", "");
        if ("text".equals(kind)) return body.isEmpty() ? "Mensaje" : body;
        if ("image".equals(kind)) return "\uD83D\uDCF7 Foto";
        if ("video".equals(kind)) return "\uD83C\uDFA5 Video";
        if ("audio".equals(kind)) return "\uD83C\uDFA4 Audio";
        if ("sticker".equals(kind)) return "\uD83D\uDE00 Sticker";
        return "\uD83D\uDCCE Archivo";
    }

    public static void poll(final Context ctx) {
        new Thread(new Runnable() { @Override public void run() { pollSync(ctx); } }).start();
    }

    public static void pollSync(Context ctx) {
        if (polling) return;
        polling = true;
        try { doPoll(ctx.getApplicationContext()); } catch (Exception e) { /* sin red */ }
        polling = false;
    }

    private static void doPoll(Context ctx) throws Exception {
        SharedPreferences sp = prefs(ctx);
        final String uid = sp.getString("uid", "");
        if (uid.isEmpty()) return;
        boolean foreground = sp.getBoolean("foreground", false);
        String active = sp.getString("active_chat", "");

        String msgsRaw = httpGet(API + "/api/messages");
        if (msgsRaw == null) return;
        JSONArray msgs = new JSONArray(msgsRaw);

        Set<String> hidden = new HashSet<String>();
        try {
            long now = System.currentTimeMillis();
            if (hidesCache == null || now - hidesAt > CACHE_MS) {
                String hraw = httpGet(API + "/api/message_hides");
                if (hraw != null) { hidesCache = new JSONArray(hraw); hidesAt = now; }
            }
            if (hidesCache != null) {
                for (int i = 0; i < hidesCache.length(); i++) {
                    JSONObject o = hidesCache.optJSONObject(i);
                    if (o != null && uid.equals(o.optString("user_id"))) hidden.add(o.optString("message_id"));
                }
            }
        } catch (Exception e) {}

        Map<String, String> names = new HashMap<String, String>();
        try {
            long now = System.currentTimeMillis();
            if (namesCache == null || now - namesAt > CACHE_MS) {
                Map<String, String> nn = new HashMap<String, String>();
                try {
                    String craw = httpGet(API + "/api/contacts");
                    if (craw != null) {
                        JSONArray c = new JSONArray(craw);
                        for (int i = 0; i < c.length(); i++) {
                            JSONObject o = c.optJSONObject(i);
                            if (o != null && uid.equals(o.optString("owner_id"))) {
                                String alias = o.isNull("alias") ? "" : o.optString("alias");
                                if (!alias.isEmpty()) nn.put(o.optString("contact_id"), alias);
                            }
                        }
                    }
                } catch (Exception e) {}
                try {
                    String praw = httpGet(API + "/api/profiles");
                    if (praw != null) {
                        JSONArray p = new JSONArray(praw);
                        for (int i = 0; i < p.length(); i++) {
                            JSONObject o = p.optJSONObject(i);
                            if (o == null) continue;
                            String id = o.optString("id");
                            if (nn.containsKey(id)) continue;
                            String dn = o.isNull("display_name") ? "" : o.optString("display_name");
                            String un = o.isNull("username") ? "" : o.optString("username");
                            nn.put(id, !dn.isEmpty() ? dn : (!un.isEmpty() ? "@" + un : "Contacto"));
                        }
                    }
                } catch (Exception e) {}
                namesCache = nn;
                namesAt = now;
            }
            if (namesCache != null) names.putAll(namesCache);
        } catch (Exception e) {}

        Map<String, Integer> counts = new HashMap<String, Integer>();
        Map<String, JSONObject> last = new HashMap<String, JSONObject>();
        Map<String, String> lastTime = new HashMap<String, String>();
        for (int i = 0; i < msgs.length(); i++) {
            JSONObject m = msgs.optJSONObject(i);
            if (m == null) continue;
            String recv = m.optString("receiver_id");
            String sender = m.optString("sender_id");
            if (!uid.equals(recv) || uid.equals(sender)) continue;
            String id = m.optString("id");
            if (hidden.contains(id)) continue;
            String readAt = m.isNull("read_at") ? "" : m.optString("read_at", "");
            if (!readAt.isEmpty()) continue;
            Integer cur = counts.get(sender);
            counts.put(sender, cur == null ? 1 : cur + 1);
            String ct = m.isNull("created_at") ? "" : m.optString("created_at", "");
            String prev = lastTime.get(sender);
            if (prev == null || ct.compareTo(prev) >= 0) { lastTime.put(sender, ct); last.put(sender, m); }
        }

        Set<String> prevPeers = new HashSet<String>();
        String stored = sp.getString("notified_peers", "");
        if (!stored.isEmpty()) for (String p : stored.split(",")) if (!p.isEmpty()) prevPeers.add(p);

        Set<String> nowPeers = new HashSet<String>();
        for (String peer : counts.keySet()) {
            int n = counts.get(peer) == null ? 0 : counts.get(peer);
            boolean suppress = foreground && peer.equals(active);
            if (n <= 0 || suppress) { cancel(ctx, peer); continue; }
            JSONObject m = last.get(peer);
            String name = names.get(peer);
            if (name == null || name.isEmpty()) name = "Contacto";
            String text = m != null ? preview(m) : "Mensaje";
            show(ctx, peer, name, text, n);
            nowPeers.add(peer);
        }
        // cancela avisos de chats ya leidos
        for (String p : prevPeers) if (!nowPeers.contains(p)) cancel(ctx, p);
        sp.edit().putString("notified_peers", join(nowPeers)).apply();
    }

    private static String join(Set<String> s) {
        StringBuilder b = new StringBuilder();
        for (String x : s) {
            if (b.length() > 0) b.append(',');
            b.append(x);
        }
        return b.toString();
    }

    public static int notifId(String peer) {
        return (peer == null ? 0 : peer.hashCode()) & 0x7fffffff;
    }

    private static void ensureChannel(Context ctx) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm.getNotificationChannel(CHANNEL) == null) {
                NotificationChannel ch = new NotificationChannel(CHANNEL, "Mensajes", NotificationManager.IMPORTANCE_HIGH);
                ch.setDescription("Mensajes nuevos de Wil Chat Ws");
                ch.enableVibration(true);
                nm.createNotificationChannel(ch);
            }
        }
    }

    @SuppressWarnings("deprecation")
    private static void show(Context ctx, String peer, String name, String text, int n) {
        ensureChannel(ctx);
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        int id = notifId(peer);

        Intent open = new Intent(ctx, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        open.putExtra("peer", peer);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent contentPI = PendingIntent.getActivity(ctx, id, open, piFlags);

        Intent replyIntent = new Intent(ctx, ReplyReceiver.class);
        replyIntent.setAction(ACTION_REPLY);
        replyIntent.putExtra("peer", peer);
        int replyFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
        PendingIntent replyPI = PendingIntent.getBroadcast(ctx, id + 100000, replyIntent, replyFlags);
        RemoteInput ri = new RemoteInput.Builder(KEY_REPLY).setLabel("Responder").build();
        Notification.Action action = new Notification.Action.Builder(android.R.drawable.ic_menu_send, "Responder", replyPI)
                .addRemoteInput(ri).build();

        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(ctx, CHANNEL) : new Notification.Builder(ctx);
        b.setSmallIcon(R.drawable.ic_notif)
         .setContentTitle(name)
         .setContentText(text)
         .setStyle(new Notification.BigTextStyle().bigText(text))
         .setNumber(n)
         .setContentIntent(contentPI)
         .setAutoCancel(true)
         .addAction(action)
         .setCategory(Notification.CATEGORY_MESSAGE)
         .setShowWhen(true);
        if (Build.VERSION.SDK_INT < 26) b.setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_SOUND | Notification.DEFAULT_VIBRATE);
        Notification notif = b.build();
        try { nm.notify(id, notif); } catch (SecurityException e) { /* permiso de notificaciones denegado */ }
    }

    public static void cancel(Context ctx, String peer) {
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            nm.cancel(notifId(peer));
        } catch (Exception e) {}
    }

    public static void cancelAll(Context ctx) {
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            nm.cancelAll();
        } catch (Exception e) {}
    }

    public static String httpGet(String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(8000);
        c.setReadTimeout(12000);
        c.setRequestMethod("GET");
        int code = c.getResponseCode();
        if (code < 200 || code >= 300) { c.disconnect(); return null; }
        InputStream in = c.getInputStream();
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
        in.close();
        c.disconnect();
        return bo.toString("UTF-8");
    }

    // Envia una respuesta rapida escrita desde la notificacion.
    public static boolean sendReply(Context ctx, String peer, String text) {
        SharedPreferences sp = prefs(ctx);
        String uid = sp.getString("uid", "");
        if (uid.isEmpty() || peer == null || peer.isEmpty() || text == null || text.trim().isEmpty()) return false;
        HttpURLConnection c = null;
        try {
            JSONObject body = new JSONObject();
            String id = "id_" + Long.toString(System.currentTimeMillis(), 36) + "_" + Integer.toString((int) (Math.random() * 100000));
            body.put("id", id);
            body.put("created_at", isoNow());
            body.put("sender_id", uid);
            body.put("receiver_id", peer);
            body.put("kind", "text");
            body.put("body", text.trim());
            body.put("media_url", "");
            body.put("meta", "{}");
            c = (HttpURLConnection) new URL(API + "/api/messages").openConnection();
            c.setConnectTimeout(10000);
            c.setReadTimeout(12000);
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            OutputStream os = c.getOutputStream();
            os.write(body.toString().getBytes("UTF-8"));
            os.flush();
            os.close();
            int code = c.getResponseCode();
            c.disconnect();
            return code >= 200 && code < 300;
        } catch (Exception e) {
            try { if (c != null) c.disconnect(); } catch (Exception e2) {}
            return false;
        }
    }

    private static String isoNow() {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date());
    }
}
