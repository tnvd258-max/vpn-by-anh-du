package com.huskydg.magicv2ray;

import android.app.Activity;
import android.app.AlarmManager;
import android.app.AppOpsManager;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * Giữ VPN chạy khi vuốt app khỏi đa nhiệm. Android gốc không tắt dịch vụ nền khi vuốt, nhưng nhiều máy
 * (nhất là Xiaomi) tắt cả tiến trình. Khi đó MagicVpnService được gọi lại bằng hai đường: START_STICKY và
 * một báo thức đặt lúc vuốt. Xiaomi chặn cả hai cho tới khi người dùng bật "Tự khởi chạy" cho app.
 */
final class KeepAlive {

    private static final long CHECK_MS = 2_000;
    private static final int MIUI_OP_AUTO_START = 10008;
    private static final ComponentName MIUI_AUTOSTART = new ComponentName("com.miui.securitycenter",
            "com.miui.permcenter.autostart.AutoStartManagementActivity");

    private KeepAlive() {
    }

    private static PendingIntent resume(Context c) {
        return PendingIntent.getForegroundService(c, 21,
                new Intent(c, MagicVpnService.class).setAction(MagicVpnService.ACTION_RESUME),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    /** The app was swiped away with the VPN on: look again in a moment, in case the process gets killed. */
    static void schedule(Context c) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        if (am == null) return;
        long at = SystemClock.elapsedRealtime() + CHECK_MS;
        try {
            if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) {
                am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, resume(c));
            } else {
                am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, resume(c));
            }
        } catch (RuntimeException ignored) {       // START_STICKY is still there
        }
    }

    /** The VPN was turned off on purpose: nothing may bring it back. */
    static void cancel(Context c) {
        try {
            AlarmManager am = c.getSystemService(AlarmManager.class);
            if (am != null) am.cancel(resume(c));
        } catch (RuntimeException ignored) {
        }
    }

    private static boolean xiaomi(Context c) {
        return new Intent().setComponent(MIUI_AUTOSTART).resolveActivity(c.getPackageManager()) != null;
    }

    /** 1 on, 0 off, -1 not readable. */
    private static int autostart(Context c) {
        try {
            AppOpsManager ops = (AppOpsManager) c.getSystemService(Context.APP_OPS_SERVICE);
            Object r = AppOpsManager.class.getMethod("checkOpNoThrow", int.class, int.class, String.class)
                    .invoke(ops, MIUI_OP_AUTO_START, android.os.Process.myUid(), c.getPackageName());
            return (Integer) r == AppOpsManager.MODE_ALLOWED ? 1 : 0;
        } catch (Throwable t) {
            return -1;
        }
    }

    /** {"battery":bool,"xiaomi":bool,"autostart":1|0|-1} for the settings row. */
    static String info(Context c) {
        JSONObject o = new JSONObject();
        try {
            boolean x = xiaomi(c);
            o.put("battery", BatteryOpt.isIgnoring(c)).put("xiaomi", x).put("autostart", x ? autostart(c) : 1);
        } catch (JSONException ignored) {
        }
        return o.toString();
    }

    /** Opens the one system screen that is still missing: running in the background first, then Xiaomi's autostart. */
    static void open(Activity a) {
        Intent app = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + a.getPackageName()));
        Intent i = !BatteryOpt.isIgnoring(a)
                ? new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + a.getPackageName()))
                : xiaomi(a) ? new Intent().setComponent(MIUI_AUTOSTART) : app;
        try {
            a.startActivity(i);
        } catch (RuntimeException e) {
            try {
                a.startActivity(app);
            } catch (RuntimeException ignored) {
            }
        }
    }
}
