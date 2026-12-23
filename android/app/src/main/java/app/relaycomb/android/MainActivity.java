package app.relaycomb.android;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.AlertDialog;
import android.content.pm.PackageManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.text.InputFilter;
import android.text.InputType;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.HttpAuthHandler;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ServiceWorkerController;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.ComponentActivity;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.SystemBarStyle;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.util.Consumer;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.window.java.layout.WindowInfoTrackerCallbackAdapter;
import androidx.window.layout.DisplayFeature;
import androidx.window.layout.FoldingFeature;
import androidx.window.layout.WindowInfoTracker;
import androidx.window.layout.WindowLayoutInfo;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.concurrent.CompletableFuture;

/**
 * Server picker plus a single locked-down WebView that shows either the bundled offline demo
 * or one HTTPS server origin. The WebView survives fold and resize changes (manifest configChanges).
 */
public class MainActivity extends ComponentActivity {
    static final String DEMO_URL = "file:///android_asset/Demo.html";

    private static final int MODE_PICKER = 0;
    private static final int MODE_DEMO = 1;
    private static final int MODE_SERVER = 2;
    private static final String PREFS = "relaycomb";
    private static final String KEY_MODE = "mode";
    private static final String KEY_HOST = "host";
    private static final String KEY_PORT = "port";
    private static final String KEY_RESUME = "lastDashboardOrigin";

    // Read by WebView worker threads in shouldInterceptRequest.
    private volatile int mode = MODE_PICKER;
    private volatile ServerAddress server;

    private int colorBg, colorSurface, colorText, colorMuted, colorAccent, colorOnAccent, colorError, colorOutline;

    private FrameLayout root;
    private FrameLayout picker;
    private ScrollView fields;
    private PairScanner scanner;
    private AlertDialog confirmation;
    private PairInvitation pending;
    private long scannedAt;
    private boolean resumeScan;
    private CheckBox trustedLogin, backgroundAlerts;
    private final ActivityResultLauncher<String> alertPermission = registerForActivityResult(
            new ActivityResultContracts.RequestPermission(), granted -> {
                if (isFinishing() || isDestroyed()) return;
                if (!granted) {
                    backgroundAlerts.setChecked(false);
                    Toast.makeText(this, "未允许通知，仍可正常查看任务。", Toast.LENGTH_SHORT).show();
                }
                applyAlerts();
            });
    private final ActivityResultLauncher<String> cameraPermission = registerForActivityResult(
            new ActivityResultContracts.RequestPermission(), granted -> {
                if (mode != MODE_PICKER || isFinishing() || isDestroyed()) return;
                if (!granted) {
                    pickerMessage("未获得相机权限。可手动连接服务器并输入 8 位配对码。");
                } else {
                    resumeScan = true;
                    if (getLifecycle().getCurrentState().isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) {
                        startScan();
                    }
                }
            });
    private EditText hostField;
    private EditText portField;
    private TextView pickerError;
    private TextView updateEntry, updateBadge;
    private Updates updates;
    private boolean foreground;
    private LinearLayout viewer;
    private LinearLayout connectionBar;
    private Insets bars = Insets.NONE;
    private int keyboardBottom;
    private boolean dashboard;
    private String viewerScript;
    private TextView viewerTitle;
    private ProgressBar progress;
    private FrameLayout webContainer;
    private WebView webView;
    private LinearLayout errorPanel;
    private TextView errorText;
    private OnBackPressedCallback backCallback;

    private WindowInfoTrackerCallbackAdapter foldTracker;
    private final Consumer<WindowLayoutInfo> foldListener = this::onWindowLayoutInfo;
    private Rect foldBounds;
    private boolean foldVertical;
    private float cssScale;
    private boolean pageReady;
    private String lastFoldScript;
    private int pageGeneration;
    private boolean clearHistoryPending;
    private boolean loadedOnce;
    private boolean fallbackRead;
    private String fallbackCss;
    private String fallbackJs;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        SystemBarStyle clear = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT);
        EdgeToEdge.enable(this, clear, clear);
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT >= 29) {
            getWindow().setStatusBarContrastEnforced(false);
            getWindow().setNavigationBarContrastEnforced(false);
        }
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        initPalette();

        root = new FrameLayout(this);
        root.setBackgroundColor(colorBg);
        buildPicker();
        buildViewer();
        updates = new Updates(this, updateEntry, updateBadge, this::pushFold);
        setContentView(root);

        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            bars = insets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            keyboardBottom = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom;
            applyInsets();
            return WindowInsetsCompat.CONSUMED;
        });
        root.getViewTreeObserver().addOnGlobalLayoutListener(() -> {
            fitPicker();
            pushFold();
        });

        backCallback = new OnBackPressedCallback(false) {
            @Override
            public void handleOnBackPressed() {
                if (scanner != null) {
                    closeScan();
                } else if (errorPanel.getVisibility() != View.VISIBLE && webView.canGoBack()) {
                    webView.goBack();
                } else {
                    showPicker(null);
                }
            }
        };
        getOnBackPressedDispatcher().addCallback(this, backCallback);

        ServiceWorkerController workers = ServiceWorkerController.getInstance();
        workers.getServiceWorkerWebSettings().setAllowFileAccess(false);
        workers.getServiceWorkerWebSettings().setAllowContentAccess(false);
        // RelayComb requires no service worker traffic. Avoid retaining the activity
        // via a client stored on the process-wide ServiceWorkerController.
        workers.getServiceWorkerWebSettings().setBlockNetworkLoads(true);

        foldTracker = new WindowInfoTrackerCallbackAdapter(WindowInfoTracker.getOrCreate(this));

        SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        hostField.setText(prefs.getString(KEY_HOST, ""));
        portField.setText(prefs.getString(KEY_PORT, ""));
        if (savedInstanceState == null) {
            // A previously typed host alone is not permission to reconnect.
            ServerAddress last = ServerResume.restore(prefs.getString(KEY_RESUME, null));
            if (last != null) open(MODE_SERVER, last);
        } else {
            restore(savedInstanceState);
        }
    }

    private void restore(Bundle state) {
        int savedMode = state.getInt(KEY_MODE, MODE_PICKER);
        if (savedMode == MODE_DEMO) {
            open(MODE_DEMO, null);
        } else if (savedMode == MODE_SERVER) {
            try {
                open(MODE_SERVER, ServerAddress.parse(state.getString(KEY_HOST), state.getString(KEY_PORT)));
            } catch (ServerAddress.ParseException ignored) {
                // Stay on the picker.
            }
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        ServerAddress address = server;
        outState.putInt(KEY_MODE, mode);
        if (mode == MODE_SERVER && address != null) {
            outState.putString(KEY_HOST, address.host);
            outState.putString(KEY_PORT, String.valueOf(address.port));
        }
    }

    @Override
    protected void onStart() {
        super.onStart();
        foldTracker.addWindowLayoutInfoListener(this, ContextCompat.getMainExecutor(this), foldListener);
    }

    @Override
    protected void onStop() {
        foldTracker.removeWindowLayoutInfoListener(foldListener);
        super.onStop();
    }

    @Override
    protected void onResume() {
        super.onResume();
        foreground = true;
        webView.onResume();
        if (resumeScan) startScan();
        updateAvailability();
    }

    private void updateAvailability() {
        if (updates != null) updates.foreground(foreground, mode == MODE_SERVER && loadedOnce
                && errorPanel.getVisibility() != View.VISIBLE);
    }

    @Override
    protected void onPause() {
        foreground = false;
        updateAvailability();
        closeScan();
        if (confirmation != null) confirmation.dismiss();
        webView.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        pending = null;
        if (updates != null) updates.close();
        destroyWebView();
        super.onDestroy();
    }

    // ---------------------------------------------------------------- navigation between screens

    private void requestScan() {
        if (mode != MODE_PICKER || scanner != null) return;
        hideKeyboard();
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            startScan();
        } else {
            cameraPermission.launch(Manifest.permission.CAMERA);
        }
    }

    private void startScan() {
        resumeScan = false;
        if (mode != MODE_PICKER || scanner != null || isFinishing() || isDestroyed()) return;
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) return;
        pickerError.setVisibility(View.GONE);
        fields.setVisibility(View.GONE);
        scanner = new PairScanner(this);
        picker.addView(scanner);
        backCallback.setEnabled(true);
        scanner.start((invitation, error) -> {
            closeScan();
            if (error != null) pickerMessage(error);
            if (invitation != null) confirmScan(invitation);
        });
    }

    private void closeScan() {
        if (scanner == null) return;
        scanner.close();
        picker.removeView(scanner);
        scanner = null;
        fields.setVisibility(View.VISIBLE);
        backCallback.setEnabled(false);
    }

    private void confirmScan(PairInvitation invitation) {
        scannedAt = SystemClock.elapsedRealtime();
        confirmation = new AlertDialog.Builder(this)
                .setTitle("向这台服务器申请查看？")
                .setMessage(invitation.server.origin() + "\n\n请先核对地址。申请后，在管理设备上核对 6 位数字并批准。")
                .setNegativeButton("取消", null)
                .setPositiveButton("申请配对", (dialog, which) -> {
                    if (mode != MODE_PICKER || isFinishing() || isDestroyed()) return;
                    if (SystemClock.elapsedRealtime() - scannedAt >= 120000) {
                        pickerMessage("配对码已过期，请重新扫码。");
                        return;
                    }
                    ServerAddress address = invitation.server;
                    hostField.setText(address.host);
                    portField.setText(address.port == ServerAddress.DEFAULT_PORT ? "" : String.valueOf(address.port));
                    pending = invitation;
                    connectTo(address);
                }).create();
        confirmation.setOnDismissListener(dialog -> confirmation = null);
        confirmation.show();
    }

    private void pickerMessage(String message) {
        pickerError.setText(message);
        pickerError.setVisibility(View.VISIBLE);
    }

    private void connect() {
        ServerAddress address;
        try {
            address = ServerAddress.parse(hostField.getText().toString(), portField.getText().toString());
        } catch (ServerAddress.ParseException e) {
            pickerMessage(describe(e.error));
            return;
        }
        connectTo(address);
    }

    private void connectTo(ServerAddress address) {
        AlertJob.enable(this, false);
        getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .remove(KEY_RESUME)
                .putString(KEY_HOST, address.host)
                .putString(KEY_PORT, address.port == ServerAddress.DEFAULT_PORT ? "" : String.valueOf(address.port))
                .apply();
        open(MODE_SERVER, address);
    }

    private void open(int newMode, ServerAddress address) {
        hideKeyboard();
        try {
            // Demo runs with the network switched off; a server needs the INTERNET permission.
            webView.getSettings().setBlockNetworkLoads(newMode == MODE_DEMO);
        } catch (SecurityException e) {
            showPicker("应用缺少网络权限，无法连接服务器。");
            return;
        }
        server = address;
        mode = newMode;
        pageGeneration++;
        pageReady = false;
        lastFoldScript = null;
        clearHistoryPending = true;
        loadedOnce = false;
        updateAvailability();
        viewerTitle.setText(newMode == MODE_DEMO ? "离线演示" : address.authority());
        errorPanel.setVisibility(View.GONE);
        webView.setVisibility(View.VISIBLE);
        picker.setVisibility(View.GONE);
        viewer.setVisibility(View.VISIBLE);
        backCallback.setEnabled(true);
        boolean resume = address != null && address.origin().equals(
                getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_RESUME, null));
        webView.loadUrl(newMode == MODE_DEMO ? DEMO_URL
                : ServerResume.startUrl(address, resume, pending != null));
    }

    private void applyAlerts() {
        SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        boolean enabled = backgroundAlerts.isChecked() && prefs.contains(KEY_RESUME);
        prefs.edit().putBoolean("alerts", enabled).apply();
        AlertJob.enable(this, enabled);
    }

    private void rememberDashboard(String url) {
        if (mode != MODE_SERVER || server == null) return;
        String origin = ServerResume.remember(server, url, dashboard);
        SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (origin != null) {
            prefs.edit().putString(KEY_RESUME, origin).apply();
            applyAlerts();
        } else if (server.rootUrl().equals(url)) {
            // Logout and expired/revoked sessions return to the sign-in page.
            prefs.edit().remove(KEY_RESUME).apply();
            AlertJob.enable(this, false);
        } else {
            return;
        }
        // Keep HttpOnly cookies in WebView, including their server-defined expiry.
        CookieManager cookies = CookieManager.getInstance();
        CompletableFuture.runAsync(cookies::flush);
    }

    private void switchServer() {
        getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(KEY_RESUME).remove("alerts").apply();
        AlertJob.enable(this, false);
        backgroundAlerts.setChecked(false);
        showPicker(null);
    }

    private void showPicker(String message) {
        trustedLogin.setChecked(false);
        pending = null;
        mode = MODE_PICKER;
        setDashboard(false, false);
        updateAvailability();
        server = null;
        pageGeneration++;
        pageReady = false;
        webView.stopLoading();
        webView.loadUrl("about:blank");
        progress.setVisibility(View.INVISIBLE);
        viewer.setVisibility(View.GONE);
        picker.setVisibility(View.VISIBLE);
        pickerError.setText(message == null ? "" : message);
        pickerError.setVisibility(message == null ? View.GONE : View.VISIBLE);
        backCallback.setEnabled(false);
    }

    private void showError(String message) {
        pending = null;
        pageGeneration++;
        pageReady = false;
        setDashboard(false, false);
        errorText.setText(message);
        errorPanel.setVisibility(View.VISIBLE);
        updateAvailability();
        webView.setVisibility(View.INVISIBLE);
        progress.setVisibility(View.INVISIBLE);
    }

    private void retry() {
        errorPanel.setVisibility(View.GONE);
        webView.setVisibility(View.VISIBLE);
        ServerAddress address = server;
        if (mode == MODE_DEMO) {
            webView.loadUrl(DEMO_URL);
        } else if (mode == MODE_SERVER && address != null) {
            String url = webView.getUrl();
            webView.loadUrl(url != null && address.allows(url) ? url : address.rootUrl());
        }
    }

    private void hideKeyboard() {
        InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        if (imm != null) imm.hideSoftInputFromWindow(root.getWindowToken(), 0);
    }

    // ---------------------------------------------------------------- origin policy

    private static boolean isDemoUrl(String url) {
        int cut = url.length();
        int hash = url.indexOf('#');
        int query = url.indexOf('?');
        if (hash >= 0) cut = hash;
        if (query >= 0 && query < cut) cut = query;
        return DEMO_URL.equals(url.substring(0, cut));
    }

    /** Top-level and frame navigations: the demo file, or the chosen HTTPS origin, nothing else. */
    private boolean navigationAllowed(String url) {
        int currentMode = mode;
        ServerAddress address = server;
        if (currentMode == MODE_DEMO) return isDemoUrl(url);
        return currentMode == MODE_SERVER && address != null && address.allows(url);
    }

    /** Sub-resources: same rule, plus page-generated data: and blob: content. */
    private boolean resourceAllowed(String url) {
        if (mode == MODE_PICKER) return false;
        if (url.startsWith("data:") || url.startsWith("blob:")) return true;
        return navigationAllowed(url);
    }

    private static WebResourceResponse blockedResponse() {
        return new WebResourceResponse("text/plain", "utf-8", 403, "Blocked",
                Collections.<String, String>emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private void submitInvitation(WebView view, String url) {
        PairInvitation invitation = pending;
        if (invitation == null || invitation.server != server) return;
        pending = null;
        String script = invitation.submission(url, view.getUrl());
        if (script == null || SystemClock.elapsedRealtime() - scannedAt >= 120000) {
            showError("页面已变更或邀请已超时。请重新扫码或手动连接。");
            return;
        }
        final int generation = pageGeneration;
        view.evaluateJavascript(script, result -> {
            if (webView == view && generation == pageGeneration && !"true".equals(result)) {
                Toast.makeText(this, "未能自动配对，请在登录页手动输入配对码。", Toast.LENGTH_LONG).show();
            }
        });
    }

    private final class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            String url = request.getUrl().toString();
            if (navigationAllowed(url)) return false;
            // Consume these local links here. No intent, external navigation or JS interface.
            if (url.startsWith("relaycomb:")) {
                String source = view.getUrl();
                ViewerAction action = ViewerAction.resolve(url,
                        view == webView && dashboard && pageReady && foreground
                                && source != null && navigationAllowed(source),
                        request.isForMainFrame(), request.hasGesture(), request.isRedirect(),
                        updateBadge.getVisibility() == View.VISIBLE);
                int generation = pageGeneration;
                if (action != ViewerAction.NONE) view.post(() -> {
                    if (view != webView || generation != pageGeneration || !dashboard || !foreground) return;
                    if (action == ViewerAction.SWITCH) switchServer();
                    if (action == ViewerAction.UPDATES && updateBadge.getVisibility() == View.VISIBLE) {
                        updateBadge.performClick(); // Only opens the native version sheet.
                    }
                    if (action == ViewerAction.THEME) {
                        view.evaluateJavascript("document.body.classList.contains('rack')", light -> {
                            if (view == webView && generation == pageGeneration && dashboard)
                                setBarAppearance("true".equals(light));
                        });
                    }
                });
                return true;
            }
            // Never handed to another app: cross-origin links and redirects simply stop here.
            if (request.isForMainFrame() && mode != MODE_PICKER) {
                if (loadedOnce) {
                    Toast.makeText(MainActivity.this, "已阻止跳转到其他站点", Toast.LENGTH_SHORT).show();
                } else {
                    showError("服务器跳转到了其他站点，已阻止。");
                }
            }
            return true;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            return resourceAllowed(request.getUrl().toString()) ? null : blockedResponse();
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap favicon) {
            if (view != webView || mode == MODE_PICKER) return;
            pageGeneration++;
            pageReady = false;
            setDashboard(false, false);
            lastFoldScript = null;
            progress.setVisibility(View.VISIBLE);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            if (view != webView || mode == MODE_PICKER || !navigationAllowed(url)
                    || !url.equals(view.getUrl())) return;
            if (mode == MODE_SERVER && server != null && server.rootUrl().equals(url)
                    && trustedLogin.isChecked()) {
                trustedLogin.setChecked(false);
                view.evaluateJavascript("(()=>{const box=document.getElementById('remember');"
                        + "if(box && box.type==='checkbox')box.checked=true})()", null);
            }
            submitInvitation(view, url);
            if (errorPanel.getVisibility() == View.VISIBLE) return;
            progress.setVisibility(View.INVISIBLE);
            if (clearHistoryPending) {
                clearHistoryPending = false;
                view.clearHistory();
            }
            loadedOnce = true;
            updateAvailability();
            final int generation = pageGeneration;
            view.evaluateJavascript(viewerSetup(), value -> {
                if (view != webView || generation != pageGeneration || mode == MODE_PICKER) return;
                if ("null".equals(value) || value == null) injectFoldFallback();
                setDashboard("\"light\"".equals(value) || "\"dark\"".equals(value), "\"light\"".equals(value));
                rememberDashboard(url);
                pageReady = true;
                lastFoldScript = null;
                pushFold();
            });
        }

        @Override
        public void onScaleChanged(WebView view, float oldScale, float newScale) {
            if (view != webView) return;
            cssScale = newScale;
            pushFold();
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (view != webView || mode == MODE_PICKER || !request.isForMainFrame()) return;
            showError(describeLoadError(error.getErrorCode()));
        }

        @Override
        public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            handler.cancel();
            if (view == webView && mode == MODE_SERVER && server != null
                    && server.allows(error.getUrl()) && !loadedOnce) {
                showError("服务器证书无效，已停止连接。");
            }
        }

        @Override
        public void onReceivedHttpAuthRequest(WebView view, HttpAuthHandler handler, String host, String realm) {
            handler.cancel();
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            if (view == webView) {
                rebuildWebView();
                showPicker("页面进程已退出，请重新连接。");
            }
            return true;
        }
    }

    // Only enhance a compatible canvas. Login, errors and older servers retain native controls.
    private String viewerSetup() {
        if (viewerScript == null) {
            String js = readAsset("viewer.js");
            String css = readAsset("viewer.css");
            viewerScript = js == null || css == null ? "null"
                    : "(" + js + ")(" + JSONObject.quote(css) + ")";
        }
        return viewerScript;
    }

    private void setDashboard(boolean active, boolean light) {
        if (!dashboard && !active) return;
        dashboard = active;
        connectionBar.setVisibility(active ? View.GONE : View.VISIBLE);
        progress.setVisibility(active ? View.GONE : View.INVISIBLE);
        setBarAppearance(active ? light : Color.luminance(colorBg) > 0.5);
        applyInsets();
    }

    private void setBarAppearance(boolean light) {
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), root);
        controller.setAppearanceLightStatusBars(light);
        controller.setAppearanceLightNavigationBars(light);
        root.setBackgroundColor(dashboard ? (light ? 0xfff7f8f6 : 0xff101720) : colorBg);
    }

    private void applyInsets() {
        // Retain lateral cutouts in native coordinates (including the fold's origin).
        // The map itself extends under the status bar and gesture handle.
        root.setPadding(bars.left, dashboard ? 0 : bars.top, bars.right,
                dashboard ? keyboardBottom : Math.max(bars.bottom, keyboardBottom));
        pushFold();
    }

    // ---------------------------------------------------------------- fold reporting

    private void onWindowLayoutInfo(WindowLayoutInfo info) {
        Rect bounds = null;
        boolean vertical = false;
        for (DisplayFeature feature : info.getDisplayFeatures()) {
            if (!(feature instanceof FoldingFeature)) continue;
            FoldingFeature fold = (FoldingFeature) feature;
            if (FoldingFeature.State.HALF_OPENED.equals(fold.getState()) || fold.isSeparating()) {
                bounds = new Rect(fold.getBounds());
                vertical = FoldingFeature.Orientation.VERTICAL.equals(fold.getOrientation());
                break;
            }
        }
        foldBounds = bounds;
        foldVertical = vertical;
        fitPicker();
        pushFold();
    }

    // The scrollable connection form stays on a single usable pane, including
    // while the IME is changing the available height.
    private void fitPicker() {
        if (picker.getVisibility() != View.VISIBLE) return;
        int right = 0;
        int bottom = 0;
        if (foldBounds != null) {
            int[] location = new int[2];
            picker.getLocationInWindow(location);
            int x = foldBounds.left - location[0];
            int y = foldBounds.top - location[1];
            if (foldVertical && x > 0 && x < picker.getWidth()) {
                right = picker.getWidth() - x + dp(6);
            } else if (!foldVertical && y > 0 && y < picker.getHeight()) {
                bottom = picker.getHeight() - y + dp(6);
            }
        }
        if (right != picker.getPaddingRight() || bottom != picker.getPaddingBottom()) {
            picker.setPadding(0, 0, right, bottom);
        }
    }

    /** Sends the current fold (or null) to the page; no-op when nothing changed. */
    private void pushFold() {
        if (webView == null || mode == MODE_PICKER || !pageReady) return;
        FoldGeometry.Fold fold = null;
        float scale = cssScale > 0f ? cssScale : getResources().getDisplayMetrics().density;
        Rect bounds = foldBounds;
        if (bounds != null) {
            int[] location = new int[2];
            webView.getLocationInWindow(location);
            fold = FoldGeometry.compute(bounds.left, bounds.top, bounds.right, bounds.bottom, foldVertical,
                    location[0], location[1], webView.getWidth(), webView.getHeight(), scale);
        }
        String script = FoldGeometry.script(fold);
        if (dashboard) {
            int top = (int) Math.ceil(bars.top / scale);
            int bottom = (int) Math.ceil(Math.max(0, bars.bottom - keyboardBottom) / scale);
            script += "window.relaycombInsets?.(" + top + "," + bottom + ","
                    + (updateBadge.getVisibility() == View.VISIBLE) + ");";
        }
        if (script.equals(lastFoldScript)) return;
        lastFoldScript = script;
        webView.evaluateJavascript(script, null);
    }

    /** Optional fallback for hosts without the hook: bundled fold.css and fold.js, injected inline. */
    private void injectFoldFallback() {
        if (!fallbackRead) {
            fallbackRead = true;
            fallbackCss = readAsset("fold.css");
            fallbackJs = readAsset("fold.js");
        }
        if (fallbackJs == null) return;
        if (fallbackCss != null) {
            webView.evaluateJavascript("(function(){if(window.__relaycombFoldCss)return;"
                    + "window.__relaycombFoldCss=true;var s=document.createElement(\"style\");"
                    + "s.textContent=" + JSONObject.quote(fallbackCss) + ";"
                    + "(document.head||document.documentElement).appendChild(s);})();", null);
        }
        webView.evaluateJavascript(fallbackJs, null);
    }

    private String readAsset(String name) {
        try (InputStream in = getAssets().open(name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int read;
            while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            return null;
        }
    }

    // ---------------------------------------------------------------- WebView

    @SuppressLint("SetJavaScriptEnabled")
    private WebView createWebView() {
        WebView view = new WebView(this);
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true); // The viewer is a script application; no bridge is added.
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSafeBrowsingEnabled(true);
        settings.setGeolocationEnabled(false);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setSaveFormData(false);
        settings.setBlockNetworkLoads(true); // Lifted only while a server origin is open.
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, false);
        view.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        view.setBackgroundColor(colorBg);
        view.setWebViewClient(new Client());
        view.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView v, int newProgress) {
                if (v == webView) progress.setProgress(newProgress);
            }
        });
        return view;
    }

    private void rebuildWebView() {
        destroyWebView();
        webView = createWebView();
        webContainer.addView(webView, 0, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        cssScale = 0f;
    }

    private void destroyWebView() {
        if (webView == null) return;
        WebView old = webView;
        ViewGroup parent = (ViewGroup) old.getParent();
        if (parent != null) parent.removeView(old);
        old.stopLoading();
        old.destroy();
    }

    // ---------------------------------------------------------------- messages

    private static String describe(ServerAddress.Error error) {
        switch (error) {
            case EMPTY:
                return "请输入服务器地址。";
            case INSECURE_SCHEME:
                return "仅支持 HTTPS 地址。";
            case INVALID_PORT:
                return "端口应为 1 到 65535 之间的数字。";
            case PORT_CONFLICT:
                return "地址中的端口与端口栏不一致。";
            default:
                return "服务器地址无效，请输入主机名，例如 relay.example.test。";
        }
    }

    private String describeLoadError(int code) {
        if (mode == MODE_DEMO) return "离线演示无法打开。";
        switch (code) {
            case WebViewClient.ERROR_HOST_LOOKUP:
                return "找不到服务器，请检查地址和网络。";
            case WebViewClient.ERROR_CONNECT:
            case WebViewClient.ERROR_IO:
                return "无法连接到服务器。";
            case WebViewClient.ERROR_TIMEOUT:
                return "连接超时，请稍后重试。";
            case WebViewClient.ERROR_FAILED_SSL_HANDSHAKE:
                return "无法建立安全连接。";
            default:
                return "页面加载失败。";
        }
    }

    // ---------------------------------------------------------------- views

    private void initPalette() {
        boolean night = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
        colorBg = night ? 0xFF101317 : 0xFFF6F7F9;
        colorSurface = night ? 0xFF1A1F26 : 0xFFFFFFFF;
        colorText = night ? 0xFFE8EBEF : 0xFF14171A;
        colorMuted = night ? 0xFF9AA4B1 : 0xFF5B6470;
        colorAccent = night ? 0xFF7BA7FF : 0xFF2F6FED;
        colorOnAccent = night ? 0xFF0B1220 : 0xFFFFFFFF;
        colorError = night ? 0xFFFF8A80 : 0xFFC62828;
        colorOutline = night ? 0xFF303843 : 0xFFD5DAE1;
    }

    private int dp(float value) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value,
                getResources().getDisplayMetrics()));
    }

    private TextView label(String text, float sp, int color) {
        TextView view = new TextView(this);
        view.setText(text);
        view.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        view.setTextColor(color);
        return view;
    }

    private Button button(String text, boolean primary) {
        Button button = new Button(this);
        button.setText(text);
        button.setAllCaps(false);
        button.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        button.setStateListAnimator(null);
        button.setMinHeight(dp(48));
        button.setMinimumHeight(dp(48));
        button.setPadding(dp(16), 0, dp(16), 0);
        GradientDrawable shape = new GradientDrawable();
        shape.setCornerRadius(dp(12));
        if (primary) {
            shape.setColor(colorAccent);
            button.setTextColor(colorOnAccent);
        } else {
            shape.setColor(Color.TRANSPARENT);
            shape.setStroke(dp(1), colorOutline);
            button.setTextColor(colorAccent);
        }
        GradientDrawable mask = new GradientDrawable();
        mask.setCornerRadius(dp(12));
        mask.setColor(Color.WHITE);
        button.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33808080), shape, mask));
        return button;
    }

    private EditText field(String hint, int inputType) {
        EditText field = new EditText(this);
        field.setHint(hint);
        field.setHintTextColor(colorMuted);
        field.setTextColor(colorText);
        field.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        field.setSingleLine(true);
        field.setInputType(inputType);
        field.setMinHeight(dp(52));
        field.setPadding(dp(14), dp(12), dp(14), dp(12));
        field.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        GradientDrawable shape = new GradientDrawable();
        shape.setCornerRadius(dp(12));
        shape.setColor(colorSurface);
        shape.setStroke(dp(1), colorOutline);
        field.setBackground(shape);
        field.setOnFocusChangeListener((v, focused) ->
                shape.setStroke(dp(focused ? 2 : 1), focused ? colorAccent : colorOutline));
        field.setOnEditorActionListener((v, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_GO) {
                connect();
                return true;
            }
            return false;
        });
        return field;
    }

    private static LinearLayout.LayoutParams row(int topMargin) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.topMargin = topMargin;
        return params;
    }

    private void buildPicker() {
        final int maxWidth = dp(440);
        LinearLayout form = new LinearLayout(this) {
            @Override
            protected void onMeasure(int widthSpec, int heightSpec) {
                if (MeasureSpec.getSize(widthSpec) > maxWidth) {
                    widthSpec = MeasureSpec.makeMeasureSpec(maxWidth, MeasureSpec.EXACTLY);
                }
                super.onMeasure(widthSpec, heightSpec);
            }
        };
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(dp(24), dp(32), dp(24), dp(32));

        TextView title = label("RelayComb", 28, colorText);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        form.addView(title, row(0));
        form.addView(label("连接到你的 RelayComb 服务器，或先看看离线演示。", 15, colorMuted), row(dp(8)));

        hostField = field("服务器地址，例如 relay.example.test",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI
                        | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        hostField.setImeOptions(EditorInfo.IME_ACTION_NEXT | EditorInfo.IME_FLAG_NO_EXTRACT_UI);
        form.addView(hostField, row(dp(28)));

        portField = field("端口（可选，默认 443）", InputType.TYPE_CLASS_NUMBER);
        portField.setFilters(new InputFilter[] {new InputFilter.LengthFilter(5)});
        portField.setImeOptions(EditorInfo.IME_ACTION_GO | EditorInfo.IME_FLAG_NO_EXTRACT_UI);
        form.addView(portField, row(dp(12)));

        pickerError = label("", 14, colorError);
        pickerError.setVisibility(View.GONE);
        pickerError.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        form.addView(pickerError, row(dp(12)));

        trustedLogin = new CheckBox(this);
        trustedLogin.setText(R.string.trust_device);
        trustedLogin.setTextColor(colorText);
        form.addView(trustedLogin, row(dp(12)));
        backgroundAlerts = new CheckBox(this);
        backgroundAlerts.setText("后台提醒 · 待确认、异常和完成");
        backgroundAlerts.setTextColor(colorText);
        backgroundAlerts.setChecked(getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("alerts", false));
        backgroundAlerts.setOnClickListener(v -> {
            if (backgroundAlerts.isChecked() && Build.VERSION.SDK_INT >= 33
                    && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                alertPermission.launch(Manifest.permission.POST_NOTIFICATIONS);
            } else applyAlerts();
        });
        form.addView(backgroundAlerts, row(0));
        form.addView(label("默认登录 30 分钟。后台约每 15 分钟检查一次，系统省电时可能延迟。通知只含状态和数量。",
                13, colorMuted), row(dp(4)));

        Button scan = button("扫码登录", true);
        scan.setOnClickListener(v -> requestScan());
        form.addView(scan, row(dp(20)));

        Button connect = button("手动连接", false);
        connect.setOnClickListener(v -> connect());
        form.addView(connect, row(dp(12)));

        Button demo = button("查看离线演示", false);
        demo.setOnClickListener(v -> open(MODE_DEMO, null));
        form.addView(demo, row(dp(12)));

        form.addView(label("仅通过 HTTPS 连接；证书无效或跳转到其他站点时会停止。离线演示不访问网络。",
                13, colorMuted), row(dp(20)));
        updateEntry = label("检查更新", 14, colorAccent);
        updateEntry.setGravity(Gravity.CENTER);
        updateEntry.setMinHeight(dp(48));
        updateEntry.setFocusable(true);
        form.addView(updateEntry, row(dp(4)));

        FrameLayout center = new FrameLayout(this);
        center.addView(form, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.addView(center, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        fields = scroll;
        picker = new FrameLayout(this);
        picker.addView(fields);
        root.addView(picker, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private void buildViewer() {
        viewer = new LinearLayout(this);
        viewer.setOrientation(LinearLayout.VERTICAL);
        viewer.setVisibility(View.GONE);

        LinearLayout bar = new LinearLayout(this);
        connectionBar = bar;
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(colorSurface);
        bar.setPadding(dp(16), 0, dp(4), 0);
        viewerTitle = label("", 15, colorText);
        viewerTitle.setSingleLine(true);
        viewerTitle.setEllipsize(TextUtils.TruncateAt.MIDDLE);
        bar.addView(viewerTitle, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        updateBadge = label("更新", 14, colorAccent);
        updateBadge.setVisibility(View.GONE);
        updateBadge.setFocusable(true);
        updateBadge.setGravity(Gravity.CENTER);
        updateBadge.setMinWidth(dp(48));
        updateBadge.setMinHeight(dp(48));
        updateBadge.setContentDescription("应用有新版本，查看更新");
        bar.addView(updateBadge);
        TextView switchServer = label("切换服务器", 15, colorAccent);
        switchServer.setGravity(Gravity.CENTER);
        switchServer.setMinHeight(dp(48));
        switchServer.setPadding(dp(12), 0, dp(12), 0);
        switchServer.setClickable(true);
        switchServer.setFocusable(true);
        GradientDrawable mask = new GradientDrawable();
        mask.setCornerRadius(dp(10));
        mask.setColor(Color.WHITE);
        switchServer.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33808080), null, mask));
        switchServer.setOnClickListener(v -> switchServer());
        bar.addView(switchServer, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        viewer.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48)));

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.setProgressTintList(ColorStateList.valueOf(colorAccent));
        progress.setProgressBackgroundTintList(ColorStateList.valueOf(colorOutline));
        progress.setVisibility(View.INVISIBLE);
        viewer.addView(progress, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(2)));

        webContainer = new FrameLayout(this);
        webView = createWebView();
        webContainer.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        errorPanel = new LinearLayout(this);
        errorPanel.setOrientation(LinearLayout.VERTICAL);
        errorPanel.setGravity(Gravity.CENTER);
        errorPanel.setBackgroundColor(colorBg);
        errorPanel.setPadding(dp(24), dp(24), dp(24), dp(24));
        errorPanel.setVisibility(View.GONE);
        errorPanel.setClickable(true);
        errorText = label("", 16, colorText);
        errorText.setGravity(Gravity.CENTER);
        errorText.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        errorPanel.addView(errorText, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        Button retry = button("重试", true);
        retry.setOnClickListener(v -> retry());
        LinearLayout.LayoutParams retryParams = new LinearLayout.LayoutParams(dp(220),
                ViewGroup.LayoutParams.WRAP_CONTENT);
        retryParams.topMargin = dp(20);
        errorPanel.addView(retry, retryParams);
        Button back = button("返回服务器选择", false);
        back.setOnClickListener(v -> switchServer());
        LinearLayout.LayoutParams backParams = new LinearLayout.LayoutParams(dp(220),
                ViewGroup.LayoutParams.WRAP_CONTENT);
        backParams.topMargin = dp(12);
        errorPanel.addView(back, backParams);
        webContainer.addView(errorPanel, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        viewer.addView(webContainer, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        root.addView(viewer, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }
}
