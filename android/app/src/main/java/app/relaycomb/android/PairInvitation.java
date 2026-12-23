package app.relaycomb.android;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * A scanned pairing link in its one canonical form:
 * relaycomb://pair?host=relay.example.org&port=443&code=00123456
 * Pure Java. Anything else, however close, parses to null.
 */
public final class PairInvitation {
    /** Prefix 22 + host 253 + "&port=" 6 + port 5 + "&code=" 6 + code 8. */
    static final int MAX_LENGTH = 300;

    private static final Pattern FORM = Pattern.compile(
            "relaycomb://pair\\?host=([a-z0-9.-]{1,253})&port=([1-9][0-9]{0,4})&code=([0-9]{8})");

    public final ServerAddress server;
    public final String code;

    private PairInvitation(ServerAddress server, String code) {
        this.server = server;
        this.code = code;
    }

    /** @return the invitation, or null unless the text is exactly the canonical form */
    public static PairInvitation parse(String text) {
        if (text == null || text.length() > MAX_LENGTH) return null;
        Matcher m = FORM.matcher(text);
        if (!m.matches()) return null;
        String host = m.group(1);
        ServerAddress server;
        try {
            server = ServerAddress.parse(host, m.group(2));
        } catch (ServerAddress.ParseException e) {
            return null;
        }
        // The link must already spell the host the way ServerAddress normalizes it.
        if (!server.host.equals(host) || isLocal(host)) return null;
        return new PairInvitation(server, m.group(3));
    }

    // The native callback can race a navigation. Check the exact document
    // again inside the renderer. Only canonical DNS/IP, port and ASCII digits
    // can reach this method. The code never goes into a URL or browser history.
    String submission(String finishedUrl, String currentUrl) {
        String root = server.rootUrl();
        if (!root.equals(finishedUrl) || !root.equals(currentUrl)) return null;
        return "(()=>{if(window.top!==window||location.href!=='" + root + "')return false;"
                + "const form=document.querySelector('form#pair'),pin=form?.querySelector('#pin'),"
                + "button=form?.querySelector('button[type=submit]');"
                + "if(!pin||!button||pin.disabled||button.disabled||typeof form.onsubmit!=='function')return false;"
                + "pin.value='" + code + "';button.click();pin.value='';return true;})()";
    }

    /** Same non-local rules as CloudProfile.canonicalHost on the Apple clients. */
    private static boolean isLocal(String host) {
        String[] labels = host.split("\\.", -1);
        String last = labels[labels.length - 1];
        if (last.matches("[0-9]+")) {
            // ServerAddress has already required a strict dotted quad here.
            int a = Integer.parseInt(labels[0]);
            return a < 1 || a > 223 || a == 127 || (a == 169 && Integer.parseInt(labels[1]) == 254);
        }
        return labels.length < 2 || labels[0].equals("localhost") || last.equals("localhost")
                || host.endsWith(".localdomain");
    }
}
