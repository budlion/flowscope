package app.relaycomb.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class ServerResumeTest {
    @Test
    public void enforcesRestoreRememberAndStartUrlGates() {
        String origin = "https://example.test:8443";
        ServerAddress server = ServerResume.restore(origin);
        assertNotNull(server);
        assertEquals(origin, server.origin());
        assertNull(ServerResume.restore(null));
        assertNull(ServerResume.restore("http://example.test"));
        assertNull(ServerResume.restore("https://user@example.test"));
        assertNull(ServerResume.restore("https://example.test:443"));
        assertEquals("https://example.test", ServerResume.restore("https://example.test").origin());
        assertNull(ServerResume.restore(origin + "/"));
        assertNull(ServerResume.restore("HTTPS://example.test:8443"));
        assertEquals(origin, ServerResume.remember(server, origin + "/view/", true));
        assertNull(ServerResume.remember(server, origin + "/view/", false));
        assertNull(ServerResume.remember(server, origin + "/", true));
        assertNull(ServerResume.remember(server, "https://example.test:9443/view/", true));
        assertNull(ServerResume.remember(server, origin + "/view/?q=1", true));
        assertEquals(origin + "/view/", ServerResume.startUrl(server, true, false));
        assertEquals(origin + "/", ServerResume.startUrl(server, false, false));
        assertEquals(origin + "/", ServerResume.startUrl(server, true, true));
        assertEquals(origin + "/", ServerResume.startUrl(server, false, true));
    }
}
