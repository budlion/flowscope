package app.relaycomb.android;

/** Resume state for the paired server. Only the canonical origin is ever persisted. */
final class ServerResume {
    private static final String VIEW = "/view/";

    private ServerResume() {}

    /** Returns the server for a stored origin, or null if absent, invalid or noncanonical. */
    static ServerAddress restore(String origin) {
        if (origin == null || origin.isEmpty()) return null;
        try {
            ServerAddress server = ServerAddress.parse(origin, null);
            return origin.equals(server.origin()) ? server : null;
        } catch (ServerAddress.ParseException e) {
            return null;
        }
    }

    /** Returns the origin to persist, or null unless the dashboard is showing exactly origin + /view/. */
    static String remember(ServerAddress server, String url, boolean dashboard) {
        if (!dashboard || server == null || url == null) return null;
        String origin = server.origin();
        return url.equals(origin + VIEW) ? origin : null;
    }

    /** Opens /view/ only when resuming without pairing; otherwise the root. */
    static String startUrl(ServerAddress server, boolean resume, boolean pairing) {
        if (server == null) return null;
        return server.origin() + (resume && !pairing ? VIEW : "/");
    }
}
