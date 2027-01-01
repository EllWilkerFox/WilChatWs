package com.wilchat.ws;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/* Vuelve a activar la revision de mensajes despues de reiniciar el telefono o actualizar la app. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (NotifHelper.prefs(context).getString("uid", "").isEmpty()) return;
        MainActivity.scheduleAlarm(context);
        NotifService.start(context);
        NotifHelper.poll(context);
    }
}
