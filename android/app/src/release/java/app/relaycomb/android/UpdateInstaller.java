package app.relaycomb.android;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;

/** Restrict system installer handoff to the release flavor. */
final class UpdateInstaller {
    private final String id;
    private final PackageManager manager;
    private final PackageInfo installed;
    private final int flags;

    @SuppressWarnings("deprecation")
    UpdateInstaller(Activity context) {
        id = context.getPackageName();
        manager = context.getPackageManager();
        flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES
                : PackageManager.GET_SIGNATURES;
        try {
            installed = manager.getPackageInfo(id, flags);
        } catch (PackageManager.NameNotFoundException e) {
            throw new IllegalStateException(e);
        }
    }

    String version() {
        return installed.versionName;
    }

    @SuppressWarnings("deprecation")
    private static long build(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }

    @SuppressWarnings("deprecation")
    private static byte[] signer(PackageInfo info) {
        Signature[] signatures;
        if (Build.VERSION.SDK_INT >= 28) {
            if (info.signingInfo == null) return null;
            signatures = info.signingInfo.getApkContentsSigners();
        } else {
            signatures = info.signatures;
        }
        return signatures != null && signatures.length == 1 ? signatures[0].toByteArray() : null;
    }

    @SuppressWarnings("deprecation")
    void verify(File file, UpdateRelease release) throws IOException {
        PackageInfo archive = manager.getPackageArchiveInfo(file.getAbsolutePath(), flags);
        if (archive == null || !UpdatePolicy.accepts(id, release.version, build(installed), signer(installed),
                archive.packageName, archive.versionName, build(archive), signer(archive))) {
            Files.deleteIfExists(file.toPath());
            throw new IOException("Unexpected package, version or signing certificate");
        }
    }

    boolean permitted() {
        return manager.canRequestPackageInstalls();
    }

    void allow(Activity activity) {
        activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + id)));
    }

    void open(Activity activity, File apk) {
        Uri source = FileProvider.getUriForFile(activity, id + ".updates", apk);
        activity.startActivity(new Intent(Intent.ACTION_VIEW)
                .setDataAndType(source, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
    }
}
