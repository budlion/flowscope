package app.relaycomb.android;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Validated "newer release" metadata parsed from GitHub releases/latest JSON for RelayComb. */
final class UpdateRelease {
    private static final String DOWNLOAD_BASE = "https://github.com/budlion/relaycomb/releases/download/";
    private static final long MAX_SIZE = 64L * 1024 * 1024;
    // Only canonical numeric components, up to five ASCII digits each.
    private static final String PART = "(0|[1-9][0-9]{0,4})";
    private static final Pattern VERSION = Pattern.compile(PART + "\\." + PART + "\\." + PART);
    private static final Pattern DIGEST = Pattern.compile("sha256:[0-9a-f]{64}");

    final String version, url, sha256;
    final long size;

    private UpdateRelease(String version, String url, String sha256, long size) {
        this.version = version;
        this.url = url;
        this.sha256 = sha256;
        this.size = size;
    }

    /** Returns the release if it is strictly newer than {@code current}, or null if it is the same or older. */
    static UpdateRelease parse(String json, String current) throws IOException {
        if (json == null) throw new IOException("Missing release metadata");
        JSONObject release;
        try {
            release = new JSONObject(json);
        } catch (JSONException e) {
            throw new IOException("Malformed release metadata", e);
        }
        // opt() + exact type checks throughout: org.json's typed getters silently coerce "false", 1, "123".
        if (!Boolean.FALSE.equals(release.opt("draft")) || !Boolean.FALSE.equals(release.opt("prerelease")))
            throw new IOException("Release is not a published stable release");
        String tag = string(release, "tag_name");
        if (!tag.startsWith("v")) throw new IOException("Invalid release tag");
        String version = tag.substring(1);
        int[] latest = parseVersion(version), installed = parseVersion(current);
        for (int i = 0; i < 3; i++) {
            if (latest[i] < installed[i]) return null;
            if (latest[i] > installed[i]) break;
            if (i == 2) return null; // identical
        }
        String name = "RelayComb-" + version + "-android.apk"; // version is canonical after parseVersion
        Object assets = release.opt("assets");
        if (!(assets instanceof JSONArray)) throw new IOException("Invalid release assets");
        JSONObject apk = null;
        for (int i = 0; i < ((JSONArray) assets).length(); i++) {
            Object item = ((JSONArray) assets).opt(i);
            if (!(item instanceof JSONObject)) throw new IOException("Invalid release asset");
            if (!name.equals(string((JSONObject) item, "name"))) continue; // other assets are allowed
            if (apk != null) throw new IOException("Ambiguous release asset");
            apk = (JSONObject) item;
        }
        if (apk == null) throw new IOException("Missing release asset");
        if (!"uploaded".equals(string(apk, "state"))) throw new IOException("Release asset is not uploaded");
        Object size = apk.opt("size");
        if (!(size instanceof Integer || size instanceof Long)) throw new IOException("Invalid asset size");
        long bytes = ((Number) size).longValue();
        if (bytes < 1 || bytes > MAX_SIZE) throw new IOException("Asset size out of range");
        String url = DOWNLOAD_BASE + tag + "/" + name;
        if (!url.equals(string(apk, "browser_download_url"))) throw new IOException("Unexpected asset URL");
        String digest = string(apk, "digest");
        if (!DIGEST.matcher(digest).matches()) throw new IOException("Invalid asset digest");
        return new UpdateRelease(version, url, digest.substring("sha256:".length()), bytes);
    }

    private static String string(JSONObject object, String key) throws IOException {
        Object value = object.opt(key);
        if (!(value instanceof String)) throw new IOException("Invalid release field: " + key);
        return (String) value;
    }

    private static int[] parseVersion(String text) throws IOException {
        Matcher m = text == null ? null : VERSION.matcher(text);
        if (m == null || !m.matches()) throw new IOException("Invalid version");
        return new int[] {Integer.parseInt(m.group(1)), Integer.parseInt(m.group(2)), Integer.parseInt(m.group(3))};
    }
}
