package app.relaycomb.android;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;

/** The cached response is public release metadata. Never store viewer data here. */
final class UpdateCache {
    private final File metadata;
    private final String installed;
    final File directory;

    UpdateCache(File cache, String version) {
        installed = version;
        metadata = new File(cache, "latest-release.json");
        directory = new File(cache, "updates");
    }

    UpdateRelease read() throws IOException {
        if (!metadata.isFile()) return null;
        return UpdateRelease.parse(new String(Files.readAllBytes(metadata.toPath()), StandardCharsets.UTF_8),
                installed);
    }

    UpdateRelease save(String json) throws IOException {
        UpdateRelease available = UpdateRelease.parse(json, installed);
        if (available == null) {
            clear();
        } else {
            File temp = new File(metadata.getParentFile(), "latest-release.tmp");
            try {
                Files.write(temp.toPath(), json.getBytes(StandardCharsets.UTF_8));
                Files.move(temp.toPath(), metadata.toPath(), StandardCopyOption.REPLACE_EXISTING);
            } finally {
                Files.deleteIfExists(temp.toPath());
            }
        }
        return available;
    }

    void clear() throws IOException {
        Files.deleteIfExists(metadata.toPath());
        File[] files = directory.listFiles();
        if (files != null) for (File file : files) Files.deleteIfExists(file.toPath());
    }
}
