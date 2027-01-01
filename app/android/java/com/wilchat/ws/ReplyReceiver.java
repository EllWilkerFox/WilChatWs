package com.wilchat.ws;

import android.app.RemoteInput;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;

/* Recibe la respuesta escrita desde el panel de notificaciones y la envia como mensaje. */
public class ReplyReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(final Context context, Intent intent) {
        if (intent == null || !NotifHelper.ACTION_REPLY.equals(intent.getAction())) return;
        final String peer = intent.getStringExtra("peer");
        Bundle results = RemoteInput.getResultsFromIntent(intent);
        CharSequence typed = results != null ? results.getCharSequence(NotifHelper.KEY_REPLY) : null;
        final String text = typed != null ? typed.toString() : "";
        if (peer == null || peer.isEmpty() || text.trim().isEmpty()) return;

        final Context app = context.getApplicationContext();
        final BroadcastReceiver.PendingResult pending = goAsync();

        // Quita el aviso del chat y avisa a la app abierta para que muestre el mensaje.
        NotifHelper.cancel(app, peer);
        SharedPreferences sp = NotifHelper.prefs(app);
        String stored = sp.getString("notified_peers", "");
        StringBuilder keep = new StringBuilder();
        for (String p : stored.split(",")) {
            if (p.isEmpty() || p.equals(peer)) continue;
            if (keep.length() > 0) keep.append(',');
            keep.append(p);
        }
        sp.edit().putString("notified_peers", keep.toString()).apply();

        new Thread(new Runnable() {
            @Override public void run() {
                try {
                    boolean ok = NotifHelper.sendReply(app, peer, text);
                    if (ok) {
                        Intent sent = new Intent(NotifHelper.ACTION_REPLY_SENT);
                        sent.setPackage(app.getPackageName());
                        app.sendBroadcast(sent);
                        NotifHelper.poll(app);
                    }
                } catch (Exception e) {}
                try { pending.finish(); } catch (Exception e) {}
            }
        }).start();
    }
}
