package app.relaycomb.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.junit.Test;

public class ServerAddressTest {
    private static ServerAddress.Error errorOf(String host, String port) {
        try {
            ServerAddress.parse(host, port);
        } catch (ServerAddress.ParseException e) {
            return e.error;
        }
        fail("expected a parse error for " + host + " / " + port);
        return null;
    }

    @Test
    public void parsesHostWithDefaultPort() throws Exception {
        ServerAddress a = ServerAddress.parse("  Relay.Example.TEST ", "");
        assertEquals("relay.example.test", a.host);
        assertEquals(443, a.port);
        assertEquals("https://relay.example.test", a.origin());
        assertEquals("https://relay.example.test/", a.rootUrl());
    }

    @Test
    public void parsesOptionalPortFromFieldOrInline() throws Exception {
        assertEquals("https://relay.example.test:8443", ServerAddress.parse("relay.example.test", "8443").origin());
        assertEquals("https://relay.example.test:8443", ServerAddress.parse("relay.example.test:8443", null).origin());
        assertEquals("https://relay.example.test:8443", ServerAddress.parse("https://relay.example.test:8443/", "8443").origin());
        assertEquals("https://relay.example.test", ServerAddress.parse("relay.example.test", "443").origin());
        assertEquals("https://192.0.2.10:9000", ServerAddress.parse("192.0.2.10", "9000").origin());
    }

    @Test
    public void rejectsInvalidInput() {
        assertEquals(ServerAddress.Error.EMPTY, errorOf("   ", ""));
        assertEquals(ServerAddress.Error.EMPTY, errorOf(null, null));
        assertEquals(ServerAddress.Error.INSECURE_SCHEME, errorOf("http://relay.example.test", ""));
        assertEquals(ServerAddress.Error.INSECURE_SCHEME, errorOf("file://relay.example.test", ""));
        assertEquals(ServerAddress.Error.INVALID_HOST, errorOf("https://", ""));
        assertEquals(ServerAddress.Error.INVALID_HOST, errorOf("relay.example.test/path", ""));
        assertEquals(ServerAddress.Error.INVALID_HOST, errorOf("user@relay.example.test", ""));
        assertEquals(ServerAddress.Error.INVALID_HOST, errorOf("relay example.test", ""));
        assertEquals(ServerAddress.Error.INVALID_HOST, errorOf("relay..example.test", ""));
        assertEquals(ServerAddress.Error.INVALID_HOST, errorOf("-relay.example.test", ""));
        assertEquals(ServerAddress.Error.INVALID_HOST, errorOf("[2001:db8::1]", ""));
        assertEquals(ServerAddress.Error.INVALID_HOST, errorOf("192.0.2", ""));
        assertEquals(ServerAddress.Error.INVALID_HOST, errorOf("192.0.2.256", ""));
        assertEquals(ServerAddress.Error.INVALID_HOST, errorOf("0x7f.0.0.1", ""));
    }

    @Test
    public void rejectsInvalidPorts() {
        assertEquals(ServerAddress.Error.INVALID_PORT, errorOf("relay.example.test", "0"));
        assertEquals(ServerAddress.Error.INVALID_PORT, errorOf("relay.example.test", "65536"));
        assertEquals(ServerAddress.Error.INVALID_PORT, errorOf("relay.example.test", "84a3"));
        assertEquals(ServerAddress.Error.INVALID_PORT, errorOf("relay.example.test:", ""));
        assertEquals(ServerAddress.Error.PORT_CONFLICT, errorOf("relay.example.test:8443", "9443"));
    }

    @Test
    public void allowsOnlyTheExactHttpsOrigin() throws Exception {
        ServerAddress a = ServerAddress.parse("relay.example.test", "8443");
        assertTrue(a.allows("https://relay.example.test:8443/"));
        assertTrue(a.allows("https://relay.example.test:8443"));
        assertTrue(a.allows("https://RELAY.example.test:8443/login?next=/a|b#top"));
        assertFalse(a.allows(null));
        assertFalse(a.allows("http://relay.example.test:8443/"));
        assertFalse(a.allows("https://relay.example.test/"));
        assertFalse(a.allows("https://relay.example.test:8444/"));
        assertFalse(a.allows("https://relay.example.test.evil.test:8443/"));
        assertFalse(a.allows("https://evil.test/https://relay.example.test:8443/"));
        assertFalse(a.allows("https://relay.example.test:8443@evil.test/"));
        assertFalse(a.allows("https://evil.test\\@relay.example.test:8443/"));
        assertFalse(a.allows("https://relay.example.test.:8443/"));
        assertFalse(a.allows("intent://relay.example.test:8443/#Intent;end"));
        assertFalse(a.allows("file:///android_asset/Demo.html"));
    }

    @Test
    public void defaultPortMatchesExplicit443() throws Exception {
        ServerAddress a = ServerAddress.parse("relay.example.test", "");
        assertTrue(a.allows("https://relay.example.test/"));
        assertTrue(a.allows("https://relay.example.test:443/"));
        assertFalse(a.allows("https://relay.example.test:8443/"));
        assertFalse(a.allows("https://relay.example.test:/"));
    }
}
