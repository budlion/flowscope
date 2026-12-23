package app.relaycomb.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import org.junit.Test;
import com.google.zxing.BarcodeFormat;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.RGBLuminanceSource;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import com.google.zxing.qrcode.QRCodeWriter;

public class PairInvitationTest {
    private static final String CANONICAL =
            "relaycomb://pair?host=relay.example.org&port=443&code=00123456";

    private static String link(String host, String port, String code) {
        return "relaycomb://pair?host=" + host + "&port=" + port + "&code=" + code;
    }

    private static String repeat(char c, int n) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < n; i++) b.append(c);
        return b.toString();
    }

    private static void assertRejected(String... texts) {
        for (String text : texts) assertNull(text, PairInvitation.parse(text));
    }

    @Test
    public void acceptsCanonicalLink() {
        PairInvitation p = PairInvitation.parse(CANONICAL);
        assertNotNull(p);
        assertEquals("relay.example.org", p.server.host);
        assertEquals(443, p.server.port);
        assertEquals("https://relay.example.org", p.server.origin());
        assertEquals("00123456", p.code);
    }

    @Test
    public void decodesQrAndSubmitsOnlyOnTheConfirmedRoot() throws Exception {
        BitMatrix image = new QRCodeWriter().encode(CANONICAL, BarcodeFormat.QR_CODE, 320, 320);
        int[] pixels = new int[320 * 320];
        for (int y = 0; y < 320; y++) {
            for (int x = 0; x < 320; x++) pixels[y * 320 + x] = image.get(x, y) ? 0xff000000 : 0xffffffff;
        }
        BinaryBitmap scan = new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(320, 320, pixels)));
        PairInvitation invitation = PairInvitation.parse(new QRCodeReader().decode(scan).getText());
        assertNotNull(invitation);
        assertEquals("00123456", invitation.code);
        String home = "https://relay.example.org/";
        assertNotNull(invitation.submission(home, home));
        for (String url : new String[] {null, "about:blank", home + "view/", home + "?next=1",
                "http://relay.example.org/", "https://relay.example.org:8443/", "https://other.example.org/"}) {
            assertNull(invitation.submission(url, home));
            assertNull(invitation.submission(home, url));
        }
    }

    @Test
    public void acceptsCustomPortAndPublicIpv4() {
        PairInvitation p = PairInvitation.parse(link("203.0.113.7", "8443", "99999999"));
        assertNotNull(p);
        assertEquals("https://203.0.113.7:8443", p.server.origin());
        assertEquals("99999999", p.code);
    }

    @Test
    public void acceptsLongestLinkAndRejectsLonger() {
        String l63 = repeat('a', 63);
        String host253 = l63 + "." + l63 + "." + l63 + "." + repeat('a', 61);
        String longest = link(host253, "65535", "00000000");
        assertEquals(PairInvitation.MAX_LENGTH, longest.length());
        assertNotNull(PairInvitation.parse(longest));
        assertRejected(
                link("a" + host253, "443", "00123456"),
                link(repeat('a', 64) + ".example.org", "443", "00123456"),
                CANONICAL + repeat('0', 4096));
    }

    @Test
    public void rejectsNullEmptyAndOtherSchemes() {
        assertRejected(
                null,
                "",
                "relaycomb://pair",
                "RELAYCOMB://pair?host=relay.example.org&port=443&code=00123456",
                "relaycomb:pair?host=relay.example.org&port=443&code=00123456",
                "relaycomb:///pair?host=relay.example.org&port=443&code=00123456",
                "relaycomb://pair/?host=relay.example.org&port=443&code=00123456",
                "relaycomb://Pair?host=relay.example.org&port=443&code=00123456",
                "https://pair?host=relay.example.org&port=443&code=00123456");
    }

    @Test
    public void rejectsLoopbackAndLocalHosts() {
        for (String host : new String[] {
                "localhost", "relay", "127.0.0.1", "127.1.2.3", "0.0.0.0", "169.254.1.1",
                "224.0.0.1", "255.255.255.255", "localhost.example.org", "relay.localhost",
                "relay.localdomain", "127.1", "2130706433", "0x7f.0.0.1", "[::1]", "::1"}) {
            assertRejected(link(host, "443", "00123456"));
        }
    }

    @Test
    public void rejectsReorderedMissingAndDuplicateFields() {
        assertRejected(
                "relaycomb://pair?port=443&host=relay.example.org&code=00123456",
                "relaycomb://pair?code=00123456&host=relay.example.org&port=443",
                "relaycomb://pair?host=relay.example.org&code=00123456&port=443",
                "relaycomb://pair?host=relay.example.org&code=00123456",
                "relaycomb://pair?host=relay.example.org&port=443",
                CANONICAL + "&code=00123456",
                CANONICAL + "&host=other.example.org",
                "relaycomb://pair?host=other.example.org&host=relay.example.org&port=443&code=00123456",
                CANONICAL + "&",
                CANONICAL + "&next=1",
                CANONICAL + "#x");
    }

    @Test
    public void rejectsAmbiguousHostAndPortSpellings() {
        assertRejected(
                link("Relay.Example.org", "443", "00123456"),
                link("relay.example.org.", "443", "00123456"),
                link("relay.example.org:443", "443", "00123456"),
                link("https://relay.example.org", "443", "00123456"),
                link("http://relay.example.org", "443", "00123456"),
                link("user@relay.example.org", "443", "00123456"),
                link("relay%2eexample.org", "443", "00123456"),
                link("relay.example.org/", "443", "00123456"),
                link("-relay.example.org", "443", "00123456"),
                link("relay..example.org", "443", "00123456"),
                link("r\u00e9lay.example.org", "443", "00123456"),
                link("relay.example.org", "0443", "00123456"),
                link("relay.example.org", "0", "00123456"),
                link("relay.example.org", "65536", "00123456"),
                link("relay.example.org", "", "00123456"),
                link("relay.example.org", "+443", "00123456"),
                " " + CANONICAL,
                CANONICAL + " ",
                CANONICAL + "\n");
    }

    @Test
    public void rejectsCodesThatAreNotEightAsciiDigits() {
        for (String code : new String[] {
                "", "0012345", "001234567", "0012345a", "+0123456", "-0123456", "0012 456",
                "%30012345", "\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667",
                "\uff10\uff11\uff12\uff13\uff14\uff15\uff16\uff17"}) {
            assertRejected(link("relay.example.org", "443", code));
        }
    }
}
