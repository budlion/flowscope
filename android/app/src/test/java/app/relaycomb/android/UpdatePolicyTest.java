package app.relaycomb.android;

import static org.junit.Assert.*;
import org.junit.Test;

public final class UpdatePolicyTest {
    private static final long T0 = 1_700_000_000_000L;
    private static final long H1 = UpdatePolicy.RETRY_MS, H24 = UpdatePolicy.POLL_MS;

    @Test public void dueFirstCheckSuccessAndBackwardsClock() {
        assertTrue(UpdatePolicy.due(T0, 0L, 0L));
        assertFalse(UpdatePolicy.due(T0 + H24 - 1L, T0, T0));
        assertTrue(UpdatePolicy.due(T0 + H24, T0, T0));
        assertTrue(UpdatePolicy.due(T0 - 1L, T0, T0));
    }

    @Test public void dueRetriesAfterOfflineFailure() {
        assertFalse(UpdatePolicy.due(T0 + H1 - 1L, T0, 0L));
        assertTrue(UpdatePolicy.due(T0 + H1, T0, 0L));
        assertFalse(UpdatePolicy.due(T0 + H24 + H1 - 1L, T0 + H24, T0));
        assertTrue(UpdatePolicy.due(T0 + H24 + H1, T0 + H24, T0));
        assertTrue(UpdatePolicy.due(T0 - 1L, T0, 0L));
    }

    @Test public void foregroundTimerHonorsRemainingDelay() {
        assertEquals(H24 - H1, UpdatePolicy.delay(T0 + H1, T0, T0));
        assertEquals(1000L, UpdatePolicy.delay(T0 + H1 - 1000, T0, 0));
        assertEquals(0L, UpdatePolicy.delay(T0 + H24, T0, T0));
    }

    @Test public void mayFetchAutoApkDownloadGates() {
        assertTrue(UpdatePolicy.mayFetch(true, true, true));
        assertFalse(UpdatePolicy.mayFetch(false, true, true));
        assertFalse(UpdatePolicy.mayFetch(true, false, true)); // offline or metered
        assertFalse(UpdatePolicy.mayFetch(true, true, false));
    }
}
