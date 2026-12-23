package app.relaycomb.android;

import java.net.IDN;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * A validated HTTPS server origin. Pure Java so it can be unit tested without Android.
 * Only DNS names and dotted IPv4 literals are accepted; everything else fails closed.
 */
public final class ServerAddress {
    public static final int DEFAULT_PORT = 443;

    public enum Error { EMPTY, INSECURE_SCHEME, INVALID_HOST, INVALID_PORT, PORT_CONFLICT }

    public static final class ParseException extends Exception {
        public final Error error;

        ParseException(Error error) {
            super(error.name());
            this.error = error;
        }
    }

    private static final String SCHEME = "https://";
    private static final Pattern LABEL = Pattern.compile("[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?");
    private static final Pattern DIGITS = Pattern.compile("[0-9]{1,5}");

    public final String host;
    public final int port;

    private ServerAddress(String host, int port) {
        this.host = host;
        this.port = port;
    }

    /**
     * @param hostInput "relay.example.test", "relay.example.test:8443" or "https://relay.example.test/"
     * @param portInput optional port field; empty or null means the inline port or 443
     */
    public static ServerAddress parse(String hostInput, String portInput) throws ParseException {
        String s = hostInput == null ? "" : hostInput.trim();
        if (s.isEmpty()) throw new ParseException(Error.EMPTY);
        if (s.contains("://")) {
            if (!s.regionMatches(true, 0, SCHEME, 0, SCHEME.length())) {
                throw new ParseException(Error.INSECURE_SCHEME);
            }
            s = s.substring(SCHEME.length());
        }
        if (s.endsWith("/")) s = s.substring(0, s.length() - 1);
        if (s.isEmpty()) throw new ParseException(Error.INVALID_HOST);
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c <= ' ' || "/?#@\\%[]".indexOf(c) >= 0) throw new ParseException(Error.INVALID_HOST);
        }

        String hostPart = s;
        Integer inlinePort = null;
        int colon = s.lastIndexOf(':');
        if (colon >= 0) {
            if (s.indexOf(':') != colon) throw new ParseException(Error.INVALID_HOST);
            hostPart = s.substring(0, colon);
            inlinePort = parsePort(s.substring(colon + 1));
        }
        String host = normalizeHost(hostPart);

        int port = inlinePort != null ? inlinePort : DEFAULT_PORT;
        String p = portInput == null ? "" : portInput.trim();
        if (!p.isEmpty()) {
            int field = parsePort(p);
            if (inlinePort != null && inlinePort != field) throw new ParseException(Error.PORT_CONFLICT);
            port = field;
        }
        return new ServerAddress(host, port);
    }

    private static int parsePort(String text) throws ParseException {
        if (!DIGITS.matcher(text).matches()) throw new ParseException(Error.INVALID_PORT);
        int value = Integer.parseInt(text);
        if (value < 1 || value > 65535) throw new ParseException(Error.INVALID_PORT);
        return value;
    }

    private static String normalizeHost(String raw) throws ParseException {
        String host;
        try {
            host = IDN.toASCII(raw, IDN.USE_STD3_ASCII_RULES).toLowerCase(Locale.ROOT);
        } catch (IllegalArgumentException e) {
            throw new ParseException(Error.INVALID_HOST);
        }
        if (host.isEmpty() || host.length() > 253) throw new ParseException(Error.INVALID_HOST);
        String[] labels = host.split("\\.", -1);
        for (String label : labels) {
            if (!LABEL.matcher(label).matches()) throw new ParseException(Error.INVALID_HOST);
        }
        // A numeric-looking last label must be a strict dotted quad, otherwise the browser
        // would canonicalize it to a different host than the one shown to the user.
        String last = labels[labels.length - 1];
        if (last.matches("[0-9]+") || last.startsWith("0x")) {
            if (labels.length != 4) throw new ParseException(Error.INVALID_HOST);
            for (String label : labels) {
                if (!label.matches("0|[1-9][0-9]{0,2}") || Integer.parseInt(label) > 255) {
                    throw new ParseException(Error.INVALID_HOST);
                }
            }
        }
        return host;
    }

    /** Host with the port when it is not 443, e.g. "relay.example.test:8443". */
    public String authority() {
        return port == DEFAULT_PORT ? host : host + ":" + port;
    }

    public String origin() {
        return SCHEME + authority();
    }

    public String rootUrl() {
        return origin() + "/";
    }

    /**
     * True only for an https URL on exactly this host and port. Expects the canonical URL the
     * WebView reports; anything unusual in the authority (user info, backslash, escapes) is rejected.
     */
    public boolean allows(String url) {
        if (url == null || !url.regionMatches(true, 0, SCHEME, 0, SCHEME.length())) return false;
        int start = SCHEME.length();
        int end = url.length();
        for (int i = start; i < url.length(); i++) {
            char c = url.charAt(i);
            if (c == '/' || c == '?' || c == '#') {
                end = i;
                break;
            }
        }
        String authority = url.substring(start, end);
        if (authority.isEmpty()) return false;
        for (int i = 0; i < authority.length(); i++) {
            char c = authority.charAt(i);
            if (c <= ' ' || c == '@' || c == '\\' || c == '%') return false;
        }
        String urlHost = authority;
        int urlPort = DEFAULT_PORT;
        int colon = authority.lastIndexOf(':');
        if (colon >= 0) {
            String portText = authority.substring(colon + 1);
            if (!DIGITS.matcher(portText).matches()) return false;
            urlPort = Integer.parseInt(portText);
            urlHost = authority.substring(0, colon);
        }
        return urlPort == port && urlHost.equalsIgnoreCase(host);
    }
}
