package app.relaycomb.android;

final class UpdatePolicy {
    static final long POLL_MS = 24L * 60L * 60L * 1000L;
    static final long RETRY_MS = 60L * 60L * 1000L;
    private UpdatePolicy() {}
    static long delay(long now, long lastAttempt, long lastSuccess) {
        long last = Math.max(lastAttempt, lastSuccess);
        if (last <= 0L || now < last) return 0;
        long interval = lastAttempt > lastSuccess ? RETRY_MS : POLL_MS;
        return Math.max(0, interval - (now - last));
    }

    static boolean due(long now, long lastAttempt, long lastSuccess) {
        return delay(now, lastAttempt, lastSuccess) == 0;
    }

    static boolean mayFetch(boolean enabled, boolean unmetered, boolean foregroundServer) {
        return enabled && unmetered && foregroundServer;
    }

    static boolean accepts(String appId, String version, long currentBuild, byte[] signer,
                           String archiveId, String archiveVersion, long build, byte[] archiveSigner) {
        return "app.relaycomb".equals(appId) && appId.equals(archiveId)
                && version.equals(archiveVersion) && build > currentBuild
                && signer != null && signer.length > 0 && java.util.Arrays.equals(signer, archiveSigner);
    }
}
