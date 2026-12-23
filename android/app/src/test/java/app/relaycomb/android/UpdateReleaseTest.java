package app.relaycomb.android;

import static org.junit.Assert.*;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.net.URL;
import java.nio.file.Files;

public class UpdateReleaseTest {
    @Rule public TemporaryFolder temp = new TemporaryFolder();
    private static final String HASH = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    private static final String NAME = "RelayComb-5.10.0-android.apk";
    private static final String LINK = "https://github.com/budlion/relaycomb/releases/download/v5.10.0/" + NAME;
    private static final String OLD = "5.9.9";

    private JSONObject asset() throws Exception {
        return new JSONObject().put("name", NAME).put("browser_download_url", LINK)
                .put("size", 3).put("digest", "sha256:" + HASH).put("state", "uploaded");
    }

    private JSONObject release(JSONObject apk) throws Exception {
        return new JSONObject().put("draft", false).put("prerelease", false)
                .put("tag_name", "v5.10.0").put("assets", new JSONArray()
                        .put(new JSONObject().put("name", "Demo.html")).put(apk));
    }

    @Test public void comparesNumericStableVersionsOnly() throws Exception {
        String input = release(asset()).toString();
        UpdateRelease update = UpdateRelease.parse(input, OLD);
        assertEquals("5.10.0", update.version);
        assertEquals(3L, update.size);
        assertEquals(HASH, update.sha256);
        assertEquals(LINK, update.url);
        assertNull(UpdateRelease.parse(input, "5.10.0"));
        assertNull(UpdateRelease.parse(input, "6.0.0"));
        for (String invalid : new String[]{"5.10.0", "v5.10", "v5.10.0-rc.1", "v05.10.0",
                "v5.10.0/../", "v5.10.0\n", "v999999.0.0"}) {
            reject(release(asset()).put("tag_name", invalid));
        }
        reject(release(asset()).put("prerelease", true));
        reject(release(asset()).put("draft", true));
        reject(release(asset()).put("draft", "false"));
        reject(release(asset()).put("draft", JSONObject.NULL));
        assertThrows(IOException.class, () -> UpdateRelease.parse("not JSON", OLD));
    }

    private void reject(JSONObject metadata) {
        assertThrows(IOException.class, () -> UpdateRelease.parse(metadata.toString(), OLD));
    }

    @Test public void rejectsUntrustedOrIncompleteAssets() throws Exception {
        reject(release(asset().put("name", "release-debug.apk")));
        reject(release(asset().put("browser_download_url", LINK + "?other=true")));
        reject(release(asset().put("browser_download_url", LINK.replace("budlion", "other"))));
        reject(release(asset().put("state", "open")));
        reject(release(asset().put("digest", "sha256:abc")));
        reject(release(asset().put("digest", JSONObject.NULL)));
        reject(release(asset()).put("assets", new JSONArray().put(asset()).put(asset())));
        for (Object size : new Object[]{0, -1, "3", 1.1, 67108865L}) {
            reject(release(asset().put("size", size)));
        }
    }

    @Test public void redirectsStayOnGithubAssetHostOverHttps() throws Exception {
        String host = "release-assets.githubusercontent.com";
        assertTrue(UpdateTransport.trustedRedirect(new URL("https://" + host + "/asset?token=x")));
        for (String invalid : new String[]{"http://" + host, "https://" + host + ".example.com",
                "https://x@" + host, "https://" + host + ":9000", "https://127.0.0.1/"}) {
            assertFalse(UpdateTransport.trustedRedirect(new URL(invalid)));
        }
    }

    @Test public void incompleteTamperedAndOverlongResponsesCannotBeInstalled() throws Exception {
        UpdateRelease update = UpdateRelease.parse(release(asset()).toString(), OLD);
        for (String data : new String[]{"", "a", "ab", "abcx", "abd"}) {
            assertThrows(IOException.class, () -> UpdateTransport.verify(
                    new ByteArrayInputStream(data.getBytes()), null, update, () -> true, p -> {}));
        }
        assertThrows(IOException.class, () -> UpdateTransport.verify(
                new ByteArrayInputStream("abc".getBytes()), null, update, () -> false, p -> {}));
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        UpdateTransport.verify(new ByteArrayInputStream("abc".getBytes()), out, update, () -> true,
                p -> assertEquals(100, p));
        assertArrayEquals("abc".getBytes(), out.toByteArray());
    }

    @Test public void cacheSurvivesReopeningAndIsRevalidatedWithoutNetwork() throws Exception {
        UpdateCache cache = new UpdateCache(temp.getRoot(), OLD);
        assertNull(cache.read());
        String json = release(asset()).toString();
        cache.save(json);
        UpdateRelease update = new UpdateCache(temp.getRoot(), OLD).read();
        assertNull(UpdateTransport.prepare(cache.directory, update, () -> false, p -> fail()));
        File apk = new File(cache.directory, HASH + ".apk");
        File partial = new File(cache.directory, "unfinished.part");
        Files.write(partial.toPath(), "ab".getBytes());
        Files.write(apk.toPath(), "abc".getBytes());
        assertEquals(apk, UpdateTransport.prepare(cache.directory, update, () -> false, p -> fail()));
        assertFalse(partial.exists());
        Files.write(apk.toPath(), "xyz".getBytes());
        assertNull(UpdateTransport.prepare(cache.directory, update, () -> false, p -> fail()));
        assertFalse(apk.exists());
        Files.write(apk.toPath(), "abc".getBytes());
        assertNull(new UpdateCache(temp.getRoot(), "5.10.0").save(json));
        assertFalse(apk.exists());
        assertNull(cache.read());
    }

    @Test public void requiresSameSignerIdentityAndStrictlyNewerBuild() {
        String id = "app.relaycomb", v = "5.10.0";
        byte[] key = {1, 2};
        assertTrue(UpdatePolicy.accepts(id, v, 35, key, id, v, 36, key.clone()));
        assertFalse(UpdatePolicy.accepts(id, v, 35, key, id, v, 36, new byte[]{1, 3}));
        assertFalse(UpdatePolicy.accepts(id, v, 35, key, id, v, 36, null));
        assertFalse(UpdatePolicy.accepts(id, v, 35, null, id, v, 36, null));
        assertFalse(UpdatePolicy.accepts(id, v, 35, key, id + ".preview", v, 36, key));
        assertFalse(UpdatePolicy.accepts(id, v, 35, key, id, "5.9.0", 36, key));
        assertFalse(UpdatePolicy.accepts(id, v, 35, key, id, v, 35, key));
        assertFalse(UpdatePolicy.accepts(id, v, 35, key, id, v, 34, key));
    }
}
