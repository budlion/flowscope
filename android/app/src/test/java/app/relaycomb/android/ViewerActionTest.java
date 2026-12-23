package app.relaycomb.android;

import static org.junit.Assert.assertEquals;
import org.junit.Test;

public final class ViewerActionTest {
    private static final String[] VALID_URLS = {"relaycomb://viewer/switch", "relaycomb://viewer/updates", "relaycomb://viewer/theme"};

    @Test
    public void resolvesExactUrlsAndUpdateGate() {
        ViewerAction[] withUpdate = {ViewerAction.SWITCH, ViewerAction.UPDATES, ViewerAction.THEME};
        ViewerAction[] noUpdate = {ViewerAction.SWITCH, ViewerAction.NONE, ViewerAction.THEME};
        for (int i = 0; i < VALID_URLS.length; i++) {
            assertEquals(VALID_URLS[i], withUpdate[i], ViewerAction.resolve(VALID_URLS[i], true, true, true, false, true));
            assertEquals(VALID_URLS[i], noUpdate[i], ViewerAction.resolve(VALID_URLS[i], true, true, true, false, false));
        }
    }

    @Test
    public void returnsNoneWhenAnyCommonGateFails() {
        boolean[][] blocked = {
            {false, true, true, false}, {true, false, true, false},
            {true, true, false, false}, {true, true, true, true}, {false, false, false, true}
        };
        for (String url : VALID_URLS) {
            for (boolean[] g : blocked) {
                assertEquals(url, ViewerAction.NONE, ViewerAction.resolve(url, g[0], g[1], g[2], g[3], true));
                assertEquals(url, ViewerAction.NONE, ViewerAction.resolve(url, g[0], g[1], g[2], g[3], false));
            }
        }
    }

    @Test
    public void returnsNoneForNullAndVariants() {
        String[] invalid = {
            null, "", " ", "relaycomb://viewer", "relaycomb://viewer/", "relaycomb://viewer/other",
            "relaycomb://viewer/switch/", "relaycomb://viewer/switch?a=1", "relaycomb://viewer/switch#h",
            "relaycomb://viewer/SWITCH", "relaycomb://VIEWER/updates", "RELAYCOMB://viewer/theme",
            " relaycomb://viewer/updates", "relaycomb://viewer/theme ", "https://viewer/switch", "relaycomb://other/switch"
        };
        for (String url : invalid) {
            assertEquals(String.valueOf(url), ViewerAction.NONE, ViewerAction.resolve(url, true, true, true, false, true));
            assertEquals(String.valueOf(url), ViewerAction.NONE, ViewerAction.resolve(url, true, true, true, false, false));
        }
    }
}
