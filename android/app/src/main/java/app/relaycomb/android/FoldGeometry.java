package app.relaycomb.android;

/**
 * Converts a folding feature (window pixels) into CSS pixels relative to the WebView.
 * Pure Java so it can be unit tested without Android.
 */
public final class FoldGeometry {
    private FoldGeometry() {}

    public static final class Fold {
        public final double x;
        public final double y;
        public final double width;
        public final double height;
        public final boolean vertical;

        Fold(double x, double y, double width, double height, boolean vertical) {
            this.x = x;
            this.y = y;
            this.width = width;
            this.height = height;
            this.vertical = vertical;
        }

        /** JavaScript object literal understood by window.flowSetFold. */
        public String toJs() {
            return "{x:" + number(x) + ",y:" + number(y) + ",width:" + number(width)
                    + ",height:" + number(height)
                    + ",axis:\"" + (vertical ? "vertical" : "horizontal") + "\"}";
        }
    }

    /**
     * @param vertical true for a vertical fold line (book posture), false for horizontal (tabletop)
     * @param viewLeft WebView location in the window, pixels
     * @param scale    device pixels per CSS pixel
     * @return the fold clipped to the view, or null when it does not divide the view
     */
    public static Fold compute(int foldLeft, int foldTop, int foldRight, int foldBottom,
            boolean vertical, int viewLeft, int viewTop, int viewWidth, int viewHeight, float scale) {
        if (!(scale > 0f) || viewWidth <= 0 || viewHeight <= 0) return null;
        int viewRight = viewLeft + viewWidth;
        int viewBottom = viewTop + viewHeight;
        int left = Math.max(foldLeft, viewLeft);
        int top = Math.max(foldTop, viewTop);
        int right = Math.min(foldRight, viewRight);
        int bottom = Math.min(foldBottom, viewBottom);
        if (right < left || bottom < top) return null;
        // The fold must leave content on both sides, and run along a non-empty stretch of the view.
        if (vertical) {
            if (left <= viewLeft || right >= viewRight || bottom == top) return null;
        } else {
            if (top <= viewTop || bottom >= viewBottom || right == left) return null;
        }
        return new Fold((left - viewLeft) / (double) scale, (top - viewTop) / (double) scale,
                (right - left) / (double) scale, (bottom - top) / (double) scale, vertical);
    }

    /** Script that reports the fold (or null) to the page hook when the page defines one. */
    public static String script(Fold fold) {
        return "(function(){var f=window.flowSetFold;if(typeof f===\"function\"){f("
                + (fold == null ? "null" : fold.toJs()) + ");}})();";
    }

    static String number(double value) {
        double rounded = Math.round(value * 100d) / 100d;
        if (rounded == Math.rint(rounded)) return Long.toString((long) rounded);
        return Double.toString(rounded);
    }
}
