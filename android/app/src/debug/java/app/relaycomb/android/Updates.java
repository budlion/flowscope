package app.relaycomb.android;

import android.app.Activity;
import android.view.View;
import android.widget.TextView;

/** The preview app has a separate package and no installer permissions. */
final class Updates {
    Updates(Activity activity, TextView picker, TextView badge, Runnable badgeChanged) {
        picker.setVisibility(View.GONE);
        badge.setVisibility(View.GONE);
    }

    void foreground(boolean active, boolean atServer) {}
    void close() {}
}
