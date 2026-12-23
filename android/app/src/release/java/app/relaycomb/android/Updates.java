package app.relaycomb.android;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.net.ConnectivityManager;
import android.os.Handler;
import android.os.Looper;
import android.text.format.Formatter;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.Switch;
import android.widget.TextView;

import java.io.File;
import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/** Foreground-only updater. No navigation, installer or permission prompt is started by the network. */
final class Updates {
    // One writer to the private cache even if an activity is replaced during a blocking read.
    private static final ExecutorService WORKER = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Activity activity;
    private final TextView picker, badge;
    private final Runnable badgeChanged;
    private final UpdateInstaller installer;
    private final ConnectivityManager network;
    private final SharedPreferences prefs;
    private final UpdateCache cache;

    private volatile boolean online, resumed;
    private final Runnable poll = () -> foreground(resumed, online);
    private int generation;
    private Future<?> job;
    private UpdateRelease available;
    private File ready;
    private String message;
    private AlertDialog dialog;
    private TextView status;

    Updates(Activity activity, TextView picker, TextView badge, Runnable badgeChanged) {
        this.badgeChanged = badgeChanged;
        this.activity = activity;
        this.picker = picker;
        this.badge = badge;
        installer = new UpdateInstaller(activity);
        network = activity.getSystemService(ConnectivityManager.class);
        prefs = activity.getSharedPreferences("updates", Context.MODE_PRIVATE);
        cache = new UpdateCache(activity.getCacheDir(), installer.version());
        picker.setOnClickListener(v -> show());
        badge.setOnClickListener(v -> show());
        if (!installer.version().equals(prefs.getString("installed", ""))) {
            prefs.edit().putString("installed", installer.version()).remove("attempt")
                    .remove("success").remove("newer").apply();
            UpdateCache old = cache;
            WORKER.execute(() -> {
                try { old.clear(); } catch (IOException ignored) { /* Cache eviction is best-effort. */ }
            });
        }
        render();
    }

    void foreground(boolean active, boolean atServer) {
        main.removeCallbacks(poll);
        resumed = active;
        online = atServer;
        if (!active || !atServer) cancel();
        render();
        if (active && atServer && job == null && dialog == null && automatic()) {
            boolean due = UpdatePolicy.due(System.currentTimeMillis(), prefs.getLong("attempt", 0),
                    prefs.getLong("success", 0));
            if (due || (available == null && prefs.getBoolean("newer", false))) {
                run(due ? Action.CHECK : Action.RESTORE, false);
            } else if (available != null && ready == null && message == null && mayDownload()) {
                run(Action.DOWNLOAD, false);
            }
            schedule();
        }
    }

    // A wall-mounted viewer may stay in the foreground for days. Never wake the app in the background.
    private void schedule() {
        main.removeCallbacks(poll);
        if (resumed && online && job == null && dialog == null && automatic()) {
            long wait = UpdatePolicy.delay(System.currentTimeMillis(), prefs.getLong("attempt", 0),
                    prefs.getLong("success", 0));
            main.postDelayed(poll, Math.max(wait, 1000));
        }
    }

    void close() {
        resumed = false;
        main.removeCallbacks(poll);
        cancel();
        if (dialog != null) dialog.dismiss();
    }

    private void cancel() {
        generation++;
        if (job != null) {
            job.cancel(true);
            job = null;
            message = null;
        }
    }

    private boolean automatic() {
        return prefs.getBoolean("automatic", true);
    }

    private boolean mayDownload() {
        if (!online || !resumed || network == null) return false;
        return UpdatePolicy.mayFetch(automatic() && prefs.getBoolean("download", true),
                !network.isActiveNetworkMetered(), online && resumed);
    }

    private enum Action { CHECK, RESTORE, DOWNLOAD, INSTALL }

    private void run(Action action, boolean manual) {
        if (job != null || !resumed) return;
        int token = ++generation;
        AlertDialog consent = action == Action.INSTALL ? dialog : null;
        UpdateRelease selected = available;
        boolean checking = action == Action.CHECK;
        message = checking ? "正在检查更新…" : "正在验证安装包…";
        job = WORKER.submit(() -> {
            try {
                UpdateRelease next = selected;
                if (checking) {
                    long now = System.currentTimeMillis();
                    SharedPreferences.Editor attempt = prefs.edit().putLong("attempt", now);
                    if (now < prefs.getLong("success", 0)) attempt.remove("success");
                    attempt.apply();
                    String json = UpdateTransport.latest();
                    UpdateTransport.checkInterrupted();
                    next = cache.save(json);
                    prefs.edit().putLong("success", now).putBoolean("newer", next != null).apply();
                } else if (action == Action.RESTORE) {
                    next = cache.read();
                }
                UpdateRelease release = next;
                UpdateTransport.checkInterrupted();
                if (release == null) {
                    post(token, () -> finish(null, null, "已是最新版本。"));
                    return;
                }
                post(token, () -> {
                    available = release;
                    ready = null;
                    message = "正在验证安装包…";
                    render();
                });
                boolean requested = action == Action.DOWNLOAD && manual;
                File file = UpdateTransport.prepare(cache.directory, release,
                        () -> requested || (!manual && mayDownload()), progress -> post(token, () -> {
                            message = progress < 100 ? "正在下载 " + progress + "%" : "正在验证安装包…";
                            render();
                        }));
                UpdateTransport.checkInterrupted();
                if (file != null) installer.verify(file, release);
                post(token, () -> {
                    finish(release, file, null);
                    // Only the user's latest Install tap, with the dialog still open, can reach here.
                    if (file != null && consent != null && dialog == consent && resumed) {
                        launchInstaller(file);
                    }
                });
            } catch (IOException | RuntimeException error) {
                post(token, () -> finish(available, null, available == null
                        ? "暂时无法检查更新，请稍后重试。" : "下载或验证失败，请重新检查更新。"));
            }
        });
        render();
    }

    private void post(int token, Runnable action) {
        main.post(() -> { if (generation == token) action.run(); });
    }

    private void finish(UpdateRelease release, File file, String result) {
        job = null;
        available = release;
        ready = file;
        message = result;
        render();
        schedule();
    }

    private void launchInstaller(File file) {
        try {
            if (!installer.permitted()) installer.allow(activity);
            else installer.open(activity, file);
        } catch (ActivityNotFoundException | SecurityException error) {
            message = "系统未允许安装，请检查安装权限或从 GitHub 手动更新。";
            render();
        }
    }

    private void show() {
        if (dialog != null) return;
        main.removeCallbacks(poll);
        boolean night = (activity.getResources().getConfiguration().uiMode
                & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        AlertDialog.Builder builder = new AlertDialog.Builder(activity, night
                ? android.R.style.Theme_DeviceDefault_Dialog_Alert
                : android.R.style.Theme_DeviceDefault_Light_Dialog_Alert);
        Context context = builder.getContext();
        int unit = Math.round(8 * activity.getResources().getDisplayMetrics().density);
        LinearLayout body = new LinearLayout(context);
        body.setOrientation(LinearLayout.VERTICAL);
        body.setPadding(3 * unit, 2 * unit, 3 * unit, 0);
        status = new TextView(context);
        status.setTextSize(15);
        status.setPadding(0, 0, 0, unit);
        body.addView(status);
        Switch auto = new Switch(context);
        auto.setText("自动检查稳定版");
        auto.setMinHeight(6 * unit);
        auto.setChecked(automatic());
        body.addView(auto);
        Switch download = new Switch(context);
        download.setText("非计费网络自动下载");
        download.setMinHeight(6 * unit);
        download.setChecked(prefs.getBoolean("download", true));
        download.setEnabled(auto.isChecked());
        body.addView(download);
        auto.setOnCheckedChangeListener((v, value) -> {
            prefs.edit().putBoolean("automatic", value).apply();
            download.setEnabled(value);
            if (!value) cancel();
            render();
        });
        download.setOnCheckedChangeListener((v, value) -> {
            prefs.edit().putBoolean("download", value).apply();
            if (!value) cancel();
            render();
        });
        android.widget.ScrollView scroll = new android.widget.ScrollView(context);
        scroll.addView(body);
        dialog = builder.setTitle("应用更新").setView(scroll).setPositiveButton("检查更新", null)
                .setNegativeButton("稍后", null).create();
        dialog.setOnDismissListener(d -> {
            dialog = null;
            status = null;
            schedule();
        });
        dialog.show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            if (job != null) return;
            if (ready != null) run(Action.INSTALL, true);
            else if (available == null || message != null) run(Action.CHECK, true);
            else run(Action.DOWNLOAD, true);
        });
        render();
    }

    private void render() {
        String entry = available == null ? "检查更新  ·  " + installer.version() : "更新至 " + available.version;
        if (!entry.contentEquals(picker.getText())) picker.setText(entry);
        int visibility = online && available != null ? View.VISIBLE : View.GONE;
        if (badge.getVisibility() != visibility) {
            badge.setVisibility(visibility);
            badgeChanged.run();
        }
        if (dialog == null) return;
        String title = "当前版本 " + installer.version();
        if (available != null) title += "  →  " + available.version + "  ·  "
                + Formatter.formatShortFileSize(activity, available.size);
        String detail = message;
        if (detail == null) {
            if (ready != null) detail = installer.permitted()
                    ? "已验证签名。安装会中断当前查看，完成后可能需要重新登录。"
                    : "已验证签名。请允许 RelayComb 安装应用，返回后再次点安装。";
            else if (available != null) detail = "发现新版。手动下载将使用当前网络。";
            else detail = "连接服务器后每天检查一次 GitHub 正式版。安装前会请你确认。";
        }
        String summary = title + "\n\n" + detail;
        status.setText(summary);
        Button action = dialog.getButton(AlertDialog.BUTTON_POSITIVE);
        action.setEnabled(job == null);
        action.setText(ready != null ? (installer.permitted() ? "安装更新" : "去授权")
                : available == null || message != null ? "检查更新" : "下载更新");
    }
}
