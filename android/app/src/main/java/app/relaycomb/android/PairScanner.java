package app.relaycomb.android;

import android.content.Context;
import android.graphics.Color;
import android.graphics.Typeface;
import android.view.Gravity;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.google.zxing.BarcodeFormat;
import com.journeyapps.barcodescanner.BarcodeView;
import com.journeyapps.barcodescanner.CameraPreview;
import com.journeyapps.barcodescanner.DefaultDecoderFactory;
import com.journeyapps.barcodescanner.ViewfinderView;
import com.journeyapps.barcodescanner.camera.CameraSettings;

import java.util.Collections;

/** Short-lived native preview. The camera is never exposed to web content. */
final class PairScanner extends LinearLayout {
    interface Listener {
        void complete(PairInvitation invitation, String error);
    }

    private final BarcodeView camera;
    private Listener listener;
    private boolean closed;
    private final Runnable startupTimeout = this::failed;

    PairScanner(Context context) {
        super(context);
        setOrientation(VERTICAL);
        setGravity(Gravity.CENTER_HORIZONTAL);
        setBackgroundColor(0xFF101B20);
        setSaveEnabled(false);
        int space = Math.round(getResources().getDisplayMetrics().density * 16);
        TextView title = new TextView(context);
        title.setText("扫描管理设备上的配对码");
        title.setTextColor(Color.WHITE);
        title.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        title.setTextSize(17);
        title.setGravity(Gravity.CENTER);
        title.setPadding(space, space, space, space);
        addView(title);

        FrameLayout frame = new FrameLayout(context);
        camera = new BarcodeView(context);
        camera.setUseTextureView(true);
        CameraSettings settings = new CameraSettings();
        settings.setFocusMode(CameraSettings.FocusMode.CONTINUOUS);
        camera.setCameraSettings(settings);
        camera.setDecoderFactory(new DefaultDecoderFactory(Collections.singleton(BarcodeFormat.QR_CODE)));
        frame.addView(camera);
        ViewfinderView finder = new ViewfinderView(context, null);
        finder.setCameraPreview(camera);
        finder.setLaserVisibility(false);
        finder.setMaskColor(0x980C171B);
        frame.addView(finder);
        addView(frame, new LayoutParams(LayoutParams.MATCH_PARENT, 0, 1f));
        Button cancel = new Button(context);
        cancel.setText("返回手动连接");
        cancel.setMinHeight(3 * space);
        cancel.setOnClickListener(v -> finish(null, null));
        LayoutParams button = new LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT);
        button.setMargins(space, space / 2, space, space / 2);
        addView(cancel, button);

        camera.addStateListener(new CameraPreview.StateListener() {
            public void previewStarted() { removeCallbacks(startupTimeout); }
            public void cameraError(Exception e) { failed(); }
            public void previewStopped() {}
            public void cameraClosed() {}
            public void previewSized() {}
        });
    }

    void start(Listener callback) {
        if (closed || listener != null) return;
        listener = callback;
        postDelayed(startupTimeout, 10000);
        camera.decodeSingle(result -> {
            if (closed) return;
            PairInvitation parsed = PairInvitation.parse(result.getText());
            finish(parsed, parsed == null ? "无法识别此邀请。请扫描管理设备「添加设备」中的二维码。" : null);
        });
        try {
            camera.resume();
        } catch (RuntimeException unavailable) {
            failed();
        }
    }

    private void failed() {
        finish(null, "无法打开相机。请检查相机权限或手动连接服务器。");
    }

    private void finish(PairInvitation result, String error) {
        if (closed) return;
        Listener callback = listener;
        close();
        if (callback != null) callback.complete(result, error);
    }

    void close() {
        if (closed) return;
        closed = true;
        listener = null;
        removeCallbacks(startupTimeout);
        camera.stopDecoding();
        camera.pause();
    }

    @Override protected void onDetachedFromWindow() {
        close();
        super.onDetachedFromWindow();
    }
}
