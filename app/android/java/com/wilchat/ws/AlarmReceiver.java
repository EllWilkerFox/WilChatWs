package com.wilchat.ws;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/* Revisa mensajes nuevos cada minuto aunque la app este cerrada. */
public class AlarmReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(final Context context, Intent intent) {
        final Context app = context.getApplicationContext();
        final BroadcastReceiver.PendingResult pending = goAsync();
        new Thread(new Runnable() {
            @Override public void run() {
                try { NotifHelper.pollSync(app); } catch (Exception e) {}
                try { pending.finish(); } catch (Exception e) {}
            }
        }).start();
    }
}
