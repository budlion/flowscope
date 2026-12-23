package app.relaycomb.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class FoldGeometryTest {
    @Test
    public void verticalFoldIsRelativeToViewInCssPixels() {
        // Window 2000x1600 px, hinge 40 px wide in the middle, WebView below a 100 px bar, scale 2.
        FoldGeometry.Fold f = FoldGeometry.compute(980, 0, 1020, 1600, true, 0, 100, 2000, 1500, 2f);
        assertNotNull(f);
        assertEquals(490d, f.x, 0.001);
        assertEquals(0d, f.y, 0.001);
        assertEquals(20d, f.width, 0.001);
        assertEquals(750d, f.height, 0.001);
        assertEquals("{x:490,y:0,width:20,height:750,axis:\"vertical\"}", f.toJs());
    }

    @Test
    public void horizontalFoldSubtractsViewLocation() {
        FoldGeometry.Fold f = FoldGeometry.compute(0, 900, 1080, 900, false, 30, 150, 1020, 1800, 3f);
        assertNotNull(f);
        assertEquals(0d, f.x, 0.001);
        assertEquals(250d, f.y, 0.001);
        assertEquals(340d, f.width, 0.001);
        assertEquals(0d, f.height, 0.001);
        assertEquals("{x:0,y:250,width:340,height:0,axis:\"horizontal\"}", f.toJs());
    }

    @Test
    public void fractionalValuesRoundToHundredths() {
        FoldGeometry.Fold f = FoldGeometry.compute(500, 0, 500, 1000, true, 0, 0, 1000, 1000, 2.625f);
        assertNotNull(f);
        assertEquals("{x:190.48,y:0,width:0,height:380.95,axis:\"vertical\"}", f.toJs());
    }

    @Test
    public void foldOutsideOrOnTheEdgeOfTheViewIsNull() {
        // Fold above the view (inside the top bar).
        assertNull(FoldGeometry.compute(0, 50, 1000, 50, false, 0, 100, 1000, 900, 1f));
        // Fold exactly on the view edges does not divide it.
        assertNull(FoldGeometry.compute(0, 100, 1000, 100, false, 0, 100, 1000, 900, 1f));
        assertNull(FoldGeometry.compute(1000, 0, 1000, 1000, true, 0, 0, 1000, 1000, 1f));
        // Fold beside the view.
        assertNull(FoldGeometry.compute(1200, 0, 1210, 1000, true, 0, 0, 1000, 1000, 1f));
    }

    @Test
    public void invalidViewOrScaleIsNull() {
        assertNull(FoldGeometry.compute(500, 0, 500, 1000, true, 0, 0, 0, 1000, 1f));
        assertNull(FoldGeometry.compute(500, 0, 500, 1000, true, 0, 0, 1000, 0, 1f));
        assertNull(FoldGeometry.compute(500, 0, 500, 1000, true, 0, 0, 1000, 1000, 0f));
        assertNull(FoldGeometry.compute(500, 0, 500, 1000, true, 0, 0, 1000, 1000, Float.NaN));
    }

    @Test
    public void scriptGuardsTheHookAndSendsNull() {
        String cleared = FoldGeometry.script(null);
        assertTrue(cleared.contains("window.flowSetFold"));
        assertTrue(cleared.contains("f(null)"));
        FoldGeometry.Fold f = FoldGeometry.compute(500, 0, 500, 1000, true, 0, 0, 1000, 1000, 1f);
        assertTrue(FoldGeometry.script(f).contains("f({x:500,y:0,width:0,height:1000,axis:\"vertical\"})"));
    }
}
