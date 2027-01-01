package com.wilchat.ws;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.IBinder;

/* Servicio en primer plano: revisa mensajes cada pocos segundos aunque la app este cerrada. */
public class NotifService extends Service {
    public static final String CHANNEL = "servicio";
    public static final int NOTIF_ID = 900001;
    private static final long INTERVAL_MS = 4000L;

    private volatile boolean running = false;
    private Thread worker;

    public static void start(Context ctx) {
        try {
            SharedPreferences sp = NotifHelper.prefs(ctx);
            if (sp.getString("uid", "").isEmpty()) return;
            Intent i = new Intent(ctx, NotifService.class);
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i);
            else ctx.startService(i);
        } catch (Exception e) { /* no permitido en segundo plano */ }
    }

    public static void stop(Context ctx) {
        try { ctx.stopService(new Intent(ctx, NotifService.class)); } catch (Exception e) {}
    }

    @Override
    public void onCreate() {
        super.onCreate();
        ensureChannel();
        try {
            startForeground(NOTIF_ID, buildNotif());
        } catch (Exception e) { /* sin permiso de notificaciones */ }
        running = true;
        worker = new Thread(new Runnable() {
            @Override public void run() {
                while (running) {
                    try { NotifHelper.pollSync(NotifService.this); } catch (Exception e) {}
                    try { Thread.sleep(INTERVAL_MS); } catch (InterruptedException e) { break; }
                }
            }
        });
        worker.setDaemon(true);
        worker.start();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        if (worker != null) { worker.interrupt(); worker = null; }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm.getNotificationChannel(CHANNEL) == null) {
                NotificationChannel ch = new NotificationChannel(CHANNEL, "Conexion", NotificationManager.IMPORTANCE_MIN);
                ch.setDescription("Mantiene la app conectada para recibir mensajes");
                ch.setShowBadge(false);
                nm.createNotificationChannel(ch);
            }
        }
    }

    @SuppressWarnings("deprecation")
    private Notification buildNotif() {
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pi = PendingIntent.getActivity(this, 9002, open, piFlags);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        b.setSmallIcon(R.drawable.ic_notif)
         .setContentTitle("Wil Chat Ws")
         .setContentText("Recibiendo mensajes")
         .setContentIntent(pi)
         .setOngoing(true)
         .setShowWhen(false);
        if (Build.VERSION.SDK_INT < 26) b.setPriority(Notification.PRIORITY_MIN);
        return b.build();
    }
}
