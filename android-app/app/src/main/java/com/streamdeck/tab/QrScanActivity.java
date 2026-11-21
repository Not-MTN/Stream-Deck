package com.streamdeck.tab;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.hardware.Camera;
import android.os.Bundle;
import android.view.Gravity;
import android.view.Surface;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.widget.Toast;

import com.google.zxing.BinaryBitmap;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.Result;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;

@SuppressWarnings("deprecation")
public class QrScanActivity extends Activity implements SurfaceHolder.Callback, Camera.PreviewCallback {

    private Camera camera;
    private SurfaceView surfaceView;
    private final QRCodeReader reader = new QRCodeReader();
    private volatile boolean done = false;
    private long lastDecodeMs = 0L;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        surfaceView = new SurfaceView(this);
        root.addView(surfaceView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
        ));

        View reticle = new View(this);
        reticle.setBackgroundColor(Color.TRANSPARENT);
        android.graphics.drawable.GradientDrawable box = new android.graphics.drawable.GradientDrawable();
        box.setStroke(6, Color.parseColor("#10B981"));
        box.setCornerRadius(24f);
        reticle.setBackground(box);
        FrameLayout.LayoutParams retLp = new FrameLayout.LayoutParams(520, 520, Gravity.CENTER);
        root.addView(reticle, retLp);

        TextView hint = new TextView(this);
        hint.setText("Point camera at QR code in Stream Deck Studio");
        hint.setTextColor(Color.WHITE);
        hint.setTextSize(15f);
        hint.setGravity(Gravity.CENTER);
        hint.setPadding(24, 36, 24, 24);
        hint.setBackgroundColor(Color.parseColor("#99000000"));
        FrameLayout.LayoutParams hintLp = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.TOP
        );
        root.addView(hint, hintLp);

        Button cancel = new Button(this);
        cancel.setText("Cancel");
        cancel.setTextColor(Color.WHITE);
        cancel.setBackgroundColor(Color.parseColor("#CC1E293B"));
        cancel.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                setResult(RESULT_CANCELED);
                finish();
            }
        });
        FrameLayout.LayoutParams cancelLp = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL
        );
        cancelLp.bottomMargin = 64;
        root.addView(cancel, cancelLp);

        setContentView(root);
        surfaceView.getHolder().addCallback(this);
    }

    @Override
    public void surfaceCreated(SurfaceHolder holder) {
        try {
            camera = Camera.open();
            if (camera == null) {
                Toast.makeText(this, "No camera available", Toast.LENGTH_SHORT).show();
                finish();
                return;
            }
            Camera.Parameters params = camera.getParameters();
            if (params.getSupportedFocusModes() != null &&
                    params.getSupportedFocusModes().contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE)) {
                params.setFocusMode(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE);
                camera.setParameters(params);
            }
            Camera.CameraInfo info = new Camera.CameraInfo();
            Camera.getCameraInfo(0, info);
            int rotation = getWindowManager().getDefaultDisplay().getRotation();
            int degrees = 0;
            if (rotation == Surface.ROTATION_90) degrees = 90;
            else if (rotation == Surface.ROTATION_180) degrees = 180;
            else if (rotation == Surface.ROTATION_270) degrees = 270;
            int displayOrientation = (info.facing == Camera.CameraInfo.CAMERA_FACING_FRONT)
                    ? (360 - ((info.orientation + degrees) % 360)) % 360
                    : (info.orientation - degrees + 360) % 360;
            camera.setDisplayOrientation(displayOrientation);
            camera.setPreviewDisplay(holder);
            camera.setPreviewCallback(this);
            camera.startPreview();
        } catch (Exception e) {
            Toast.makeText(this, "Camera failed: " + e.getMessage(), Toast.LENGTH_SHORT).show();
            finish();
        }
    }

    @Override
    public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) {
        if (camera == null) return;
        try {
            camera.stopPreview();
            camera.setPreviewDisplay(holder);
            camera.setPreviewCallback(this);
            camera.startPreview();
        } catch (Exception ignored) {
        }
    }

    @Override
    public void surfaceDestroyed(SurfaceHolder holder) {
        releaseCamera();
    }

    @Override
    protected void onPause() {
        super.onPause();
        releaseCamera();
    }

    private void releaseCamera() {
        if (camera != null) {
            try {
                camera.setPreviewCallback(null);
                camera.stopPreview();
                camera.release();
            } catch (Exception ignored) {
            }
            camera = null;
        }
    }

    @Override
    public void onPreviewFrame(byte[] data, Camera cam) {
        if (done || data == null || cam == null) return;
        long now = System.currentTimeMillis();
        if (now - lastDecodeMs < 180L) return;
        lastDecodeMs = now;

        try {
            Camera.Size size = cam.getParameters().getPreviewSize();
            if (size == null) return;
            PlanarYUVLuminanceSource source = new PlanarYUVLuminanceSource(
                    data, size.width, size.height, 0, 0, size.width, size.height, false);
            BinaryBitmap bitmap = new BinaryBitmap(new HybridBinarizer(source));
            Result res = reader.decode(bitmap);
            if (res != null && res.getText() != null && !res.getText().isEmpty()) {
                done = true;
                Intent out = new Intent();
                out.putExtra("qr_text", res.getText());
                setResult(RESULT_OK, out);
                finish();
            }
        } catch (Exception ignored) {
            reader.reset();
        }
    }
}
