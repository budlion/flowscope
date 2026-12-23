package app.relaycomb.android;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.webkit.CookieManager;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

/** Opt-in alert poll. Manifest: service permission BIND_JOB_SERVICE, plus INTERNET, ACCESS_NETWORK_STATE,
 *  RECEIVE_BOOT_COMPLETED and POST_NOTIFICATIONS. The session cookie is held in memory only. */
public final class AlertJob extends JobService {
    private static final int ID = 5901;
    private static final String CHANNEL = "relaycomb_alerts", COOKIE = "__Host-RelayComb=";
    private static final String K_ORIGIN = "alertOrigin", K_STAMP = "alertStamp";
    private static final String[] KEYS = {"wait", "fail", "done"}, LABELS = {" 项待确认", " 项异常", " 项完成"};
    private static final ExecutorService WORKER = Executors.newSingleThreadExecutor();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private JobParameters active; // main thread only: the one run still allowed to finish
    private Future<?> task;

    static void enable(Context c, boolean enabled) {
        JobScheduler js = c.getSystemService(JobScheduler.class);
        if (!enabled) {
            js.cancel(ID);
            c.getSystemService(NotificationManager.class).cancel(ID);
            forget(c);
        } else if (js.getPendingJob(ID) == null) { // already scheduled: never stack or reset it
            js.schedule(new JobInfo.Builder(ID, new ComponentName(c, AlertJob.class)).setPersisted(true)
                    .setPeriodic(15 * 60_000L).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).build());
        }
    }

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences("relaycomb", MODE_PRIVATE); }
    private static void forget(Context c) { prefs(c).edit().remove(K_ORIGIN).remove(K_STAMP).apply(); }

    /** Validated HTTPS origin while alerts are opted in, else null. */
    private static String origin(Context c) {
        SharedPreferences p = prefs(c);
        String raw = p.getBoolean("alerts", false) ? p.getString("lastDashboardOrigin", null) : null;
        ServerAddress a = raw == null ? null : ServerResume.restore(raw);
        String o = a == null ? null : a.origin();
        return o != null && o.startsWith("https://") ? o : null;
    }

    /** Main thread only. Exact session cookie value, or null when logged out or ambiguous. */
    private static String cookie(String origin) {
        String found = null;
        try {
            String all = CookieManager.getInstance().getCookie(origin);
            for (String part : all == null ? new String[0] : all.split(";")) {
                if (!part.trim().startsWith(COOKIE)) continue;
                if (found != null) return null;
                found = part.trim().substring(COOKIE.length());
            }
        } catch (RuntimeException e) { return null; } // WebView provider unavailable
        return found != null && found.matches("[A-Za-z0-9_-]{43}") ? found : null;
    }

    private boolean canNotify() {
        return getSystemService(NotificationManager.class).areNotificationsEnabled() && (Build.VERSION.SDK_INT < 33
                || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED);
    }

    @Override public boolean onStartJob(JobParameters params) {
        String origin = origin(this), cookie = origin == null ? null : cookie(origin);
        if (cookie == null) enable(this, false); // opted out, no server or logged out: re-baseline next time
        if (cookie == null || !canNotify()) return false;
        active = params;
        task = WORKER.submit(() -> {
            JSONObject sample = fetch(origin, cookie);
            MAIN.post(() -> finish(params, origin, cookie, sample));
        });
        return true;
    }

    @Override public boolean onStopJob(JobParameters params) {
        active = null; // any completion still in flight is now stale
        if (task != null) task.cancel(true);
        return false;
    }

    private void finish(JobParameters params, String origin, String cookie, JSONObject sample) {
        if (active != params) return; // cancelled or stopped: the system already ended this run
        active = null; // below: opt-out, origin change or logout during the fetch makes the sample stale
        boolean fresh = sample != null && origin.equals(origin(this)) && cookie.equals(cookie(origin));
        try { if (fresh) evaluate(origin, sample); } finally { jobFinished(params, false); }
    }

    /** Worker thread. Returns a validated sample or null; nothing is logged or stored. */
    private static JSONObject fetch(String origin, String cookie) {
        HttpsURLConnection h = null;
        try {
            long deadline = SystemClock.elapsedRealtime() + 20_000;
            h = (HttpsURLConnection) new URL(origin + "/view/alerts").openConnection();
            h.setInstanceFollowRedirects(false); h.setUseCaches(false);
            h.setConnectTimeout(8_000); h.setReadTimeout(8_000);
            h.setRequestProperty("Cookie", COOKIE + cookie);
            if (h.getResponseCode() != 200) return null;
            byte[] b = new byte[513];
            int n = 0, r;
            try (InputStream in = h.getInputStream()) {
                while (n < b.length && (r = in.read(b, n, b.length - n)) != -1)
                    if ((n += r) > 512 || SystemClock.elapsedRealtime() > deadline) return null;
            }
            JSONObject o = new JSONObject(new String(b, 0, n, StandardCharsets.UTF_8));
            for (String k : KEYS) if (!(o.get(k) instanceof Integer) || o.getInt(k) < 0) return null;
            return o.optString("stamp").matches("[0-9a-fA-F]{32}") ? o : null;
        } catch (Exception e) { // any I/O, TLS or parse failure is simply "no sample"
            return null;
        } finally {
            if (h != null) h.disconnect();
        }
    }

    @android.annotation.SuppressLint("MissingPermission") // Rechecked by canNotify immediately before use.
    private void evaluate(String origin, JSONObject o) {
        SharedPreferences p = prefs(this);
        String stamp = o.optString("stamp");
        boolean first = !origin.equals(p.getString(K_ORIGIN, null));
        if (!first && stamp.equals(p.getString(K_STAMP, null))) return; // unchanged, or stamp already handled
        // Record before notifying so a stamp is announced at most once; the first sample is only a baseline.
        p.edit().putString(K_ORIGIN, origin).putString(K_STAMP, stamp).apply();
        if (first || !canNotify()) return;
        StringBuilder text = new StringBuilder();
        for (int i = 0, shown = 0, v; i < KEYS.length; i++)
            if ((v = o.optInt(KEYS[i])) > 0) text.append(shown++ == 0 ? "" : " · ").append(v).append(LABELS[i]);
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (text.length() == 0) { nm.cancel(ID); return; }
        nm.createNotificationChannel(new NotificationChannel(CHANNEL, "任务状态", NotificationManager.IMPORTANCE_DEFAULT));
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        try {
            nm.notify(ID, new Notification.Builder(this, CHANNEL).setSmallIcon(android.R.drawable.stat_notify_sync_noanim)
                .setContentTitle("RelayComb").setContentText(text.toString()).setAutoCancel(true)
                .setVisibility(Notification.VISIBILITY_PRIVATE).setCategory(Notification.CATEGORY_STATUS)
                .setContentIntent(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE)).build());
        } catch (SecurityException revoked) { enable(this, false); }
    }
}
