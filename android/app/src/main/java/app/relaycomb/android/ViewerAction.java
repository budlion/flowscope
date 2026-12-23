package app.relaycomb.android;

/** Dashboard links can open native UI, never trigger an install or leave the app. */
enum ViewerAction {
    NONE, SWITCH, UPDATES, THEME;

    private static final String SWITCH_URL = "relaycomb://viewer/switch";
    private static final String UPDATES_URL = "relaycomb://viewer/updates";
    private static final String THEME_URL = "relaycomb://viewer/theme";

    /**
     * Exact, case-sensitive literal match only; no URI parsing or normalization.
     * Anything else, including null and near-variants, resolves to NONE.
     */
    static ViewerAction resolve(String url, boolean activeDashboard, boolean mainFrame,
            boolean userGesture, boolean redirect, boolean updateAvailable) {
        if (url == null || !activeDashboard || !mainFrame || !userGesture || redirect) {
            return NONE;
        }
        if (SWITCH_URL.equals(url)) {
            return SWITCH;
        }
        if (UPDATES_URL.equals(url)) {
            return updateAvailable ? UPDATES : NONE;
        }
        if (THEME_URL.equals(url)) {
            return THEME;
        }
        return NONE;
    }
}
