package app.relaycomb.android;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.function.BooleanSupplier;
import java.util.function.IntConsumer;
import javax.net.ssl.HttpsURLConnection;

/** Native requests only. No WebView, viewer URL, cookies or authorization headers. */
final class UpdateTransport {
    private static final String LATEST = "https://api.github.com/repos/budlion/relaycomb/releases/latest";
    private static final int MAX_JSON = 512 * 1024;

    static String latest() throws IOException {
        HttpsURLConnection connection = open(new URL(LATEST), false);
        try (InputStream input = connection.getInputStream()) {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int length;
            while ((length = input.read(buffer)) != -1) {
                checkInterrupted();
                if (bytes.size() + length > MAX_JSON) throw new IOException("Oversized response");
                bytes.write(buffer, 0, length);
            }
            return bytes.toString(StandardCharsets.UTF_8.name());
        } finally {
            connection.disconnect();
        }
    }

    static boolean trustedRedirect(URL url) {
        return "https".equals(url.getProtocol()) && url.getUserInfo() == null
                && (url.getPort() == -1 || url.getPort() == 443)
                && "release-assets.githubusercontent.com".equalsIgnoreCase(url.getHost());
    }

    private static HttpsURLConnection open(URL url, boolean asset) throws IOException {
        // Initial URL is either LATEST or the exact asset URL checked by UpdateRelease.
        for (int hop = 0; hop < 3; hop++) {
            checkInterrupted();
            HttpsURLConnection c = (HttpsURLConnection) url.openConnection();
            try {
                c.setConnectTimeout(10_000);
                c.setReadTimeout(15_000);
                c.setInstanceFollowRedirects(false);
                c.setUseCaches(false);
                c.setRequestProperty("User-Agent", "RelayComb-Android");
                c.setRequestProperty("Accept-Encoding", "identity");
                int status = c.getResponseCode();
                if (status == 200) return c;
                String next = c.getHeaderField("Location");
                if (!asset || next == null || !(status == 301 || status == 302 || status == 303
                        || status == 307 || status == 308)) {
                    throw new IOException("Unexpected update response");
                }
                url = new URL(next);
                if (!trustedRedirect(url)) throw new IOException("Unexpected download host");
            } catch (IOException | RuntimeException e) {
                c.disconnect();
                throw e;
            }
            c.disconnect();
        }
        throw new IOException("Too many redirects");
    }

    static void checkInterrupted() throws InterruptedIOException {
        if (Thread.currentThread().isInterrupted()) throw new InterruptedIOException();
    }

    /** Return null when network policy allows only reuse of an already verified file. */
    static File prepare(File directory, UpdateRelease release, BooleanSupplier allowed,
                        IntConsumer progress) throws IOException {
        Files.createDirectories(directory.toPath());
        File apk = new File(directory, release.sha256 + ".apk");
        File[] files = directory.listFiles();
        if (files != null) {
            for (File old : files) if (!old.equals(apk)) Files.deleteIfExists(old.toPath());
        }
        if (apk.exists()) {
            try (InputStream cached = new FileInputStream(apk)) {
                verify(cached, null, release, () -> true, ignored -> {});
                return apk;
            } catch (InterruptedIOException e) {
                throw e;
            } catch (IOException invalid) {
                Files.deleteIfExists(apk.toPath());
            }
        }
        if (!allowed.getAsBoolean()) return null;
        File partial = File.createTempFile("download-", ".part", directory);
        try {
            HttpsURLConnection c = open(new URL(release.url), true);
            try (InputStream input = c.getInputStream();
                 OutputStream output = Files.newOutputStream(partial.toPath())) {
                verify(input, output, release, allowed, progress);
            } finally {
                c.disconnect();
            }
            Files.move(partial.toPath(), apk.toPath());
            return apk;
        } finally {
            Files.deleteIfExists(partial.toPath());
        }
    }

    static void verify(InputStream in, OutputStream out, UpdateRelease release,
                       BooleanSupplier allowed, IntConsumer progress) throws IOException {
        MessageDigest hash;
        try {
            hash = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException impossible) {
            throw new AssertionError(impossible);
        }
        byte[] buffer = new byte[32 * 1024];
        int count, percent = -1;
        long total = 0;
        while ((count = in.read(buffer)) != -1) {
            checkInterrupted();
            if (!allowed.getAsBoolean()) throw new InterruptedIOException("Network changed");
            total += count;
            if (total > release.size) throw new IOException("Oversized APK");
            hash.update(buffer, 0, count);
            if (out != null) out.write(buffer, 0, count);
            int next = (int) (total * 100 / release.size);
            if (percent != next) {
                percent = next;
                progress.accept(next);
            }
        }
        if (total != release.size) throw new IOException("Incomplete APK");
        byte[] digest = hash.digest();
        for (int i = 0; i < digest.length; ++i) {
            if ((digest[i] & 255) != Integer.parseInt(release.sha256.substring(i * 2, i * 2 + 2), 16)) {
                throw new IOException("Invalid APK digest");
            }
        }
    }
}
