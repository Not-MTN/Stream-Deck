package com.streamdeck.tab;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.DhcpInfo;
import android.net.wifi.WifiManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;

public class MainActivity extends Activity {

    private static final String PREFS = "stream_deck_prefs";
    private static final String KEY_WIFI_URL = "wifi_url";
    private static final int DEFAULT_PORT = 8420;
    private static final int DISCOVERY_PORT = 8421;

    private WebView webView;
    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    private boolean mapHardwareVolume = true;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Never turn off screen while Stream Deck is open
        getWindow().addFlags(
                WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON |
                WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
        );
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
        }

        acquireLocks();
        applyImmersiveMode();

        webView = new WebView(this);
        webView.setBackgroundColor(Color.BLACK);
        webView.setVerticalScrollBarEnabled(false);
        webView.setHorizontalScrollBarEnabled(false);

        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setCacheMode(WebSettings.LOAD_NO_CACHE);
        ws.setSupportZoom(false);
        ws.setBuiltInZoomControls(false);
        ws.setDisplayZoomControls(false);
        ws.setGeolocationEnabled(false);
        ws.setMediaPlaybackRequiresUserGesture(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            ws.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        }

        webView.addJavascriptInterface(new AndroidBridge(), "AndroidBridge");
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
                showConnectionSetup("Could not reach " + failingUrl + " (" + description + ")");
            }
        });

        setContentView(webView);
        resolveAndLoad(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        resolveAndLoad(intent);
    }

    @Override
    protected void onResume() {
        super.onResume();
        applyImmersiveMode();
        if (webView != null) {
            webView.onResume();
            webView.resumeTimers();
        }
    }

    @Override
    protected void onDestroy() {
        releaseLocks();
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            applyImmersiveMode();
        }
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (mapHardwareVolume && webView != null) {
            if (keyCode == KeyEvent.KEYCODE_VOLUME_UP) {
                dispatchHardwareKey("vol_up");
                return true;
            }
            if (keyCode == KeyEvent.KEYCODE_VOLUME_DOWN) {
                dispatchHardwareKey("vol_down");
                return true;
            }
        }
        return super.onKeyDown(keyCode, event);
    }

    private void dispatchHardwareKey(final String keyName) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                String js = "window.onHardwareKey && window.onHardwareKey('" + keyName + "');";
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
                    webView.evaluateJavascript(js, null);
                } else {
                    webView.loadUrl("javascript:" + js);
                }
            }
        });
    }

    private void applyImmersiveMode() {
        View decor = getWindow().getDecorView();
        decor.setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
        );
    }

    @SuppressLint("WakelockTimeout")
    private void acquireLocks() {
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null && wakeLock == null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "StreamDeck:KeepAlive");
                wakeLock.acquire();
            }
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null && wifiLock == null) {
                wifiLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL, "StreamDeck:WifiKeepAlive");
                wifiLock.acquire();
            }
        } catch (Exception ignored) {
        }
    }

    private void releaseLocks() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        } catch (Exception ignored) {
        }
        try {
            if (wifiLock != null && wifiLock.isHeld()) wifiLock.release();
        } catch (Exception ignored) {
        }
    }

    private void resolveAndLoad(Intent intent) {
        final String explicitUrl = intent != null ? intent.getStringExtra("deck_url") : null;
        if (explicitUrl != null && explicitUrl.startsWith("http")) {
            saveWifiUrlIfLan(explicitUrl);
            webView.loadUrl(explicitUrl);
            return;
        }

        // 1. Probe USB Cable tunnel (127.0.0.1:8420 via adb reverse)
        // 2. Probe saved Wi-Fi URL
        // 3. Auto-discover PC on LAN via UDP broadcast port 8421
        new Thread(new Runnable() {
            @Override
            public void run() {
                if (isPortReachable("127.0.0.1", DEFAULT_PORT, 450)) {
                    loadOnUi("http://127.0.0.1:" + DEFAULT_PORT + "/");
                    return;
                }

                SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
                String savedWifi = prefs.getString(KEY_WIFI_URL, "");
                if (savedWifi != null && !savedWifi.isEmpty() && isUrlReachable(savedWifi, 700)) {
                    loadOnUi(savedWifi);
                    return;
                }

                String discovered = discoverPcUrlOnLan();
                if (discovered != null && !discovered.isEmpty()) {
                    saveWifiUrlIfLan(discovered);
                    loadOnUi(discovered);
                    return;
                }

                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        showConnectionSetup("");
                    }
                });
            }
        }).start();
    }

    private void loadOnUi(final String url) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                webView.loadUrl(url);
            }
        });
    }

    private InetAddress getSubnetBroadcastAddress() {
        try {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm == null) return null;
            DhcpInfo dhcp = wm.getDhcpInfo();
            if (dhcp == null || dhcp.ipAddress == 0 || dhcp.netmask == 0) return null;
            int broadcast = (dhcp.ipAddress & dhcp.netmask) | ~dhcp.netmask;
            byte[] quads = new byte[4];
            for (int k = 0; k < 4; k++) {
                quads[k] = (byte) ((broadcast >> (k * 8)) & 0xFF);
            }
            return InetAddress.getByAddress(quads);
        } catch (Exception e) {
            return null;
        }
    }

    private String discoverPcUrlOnLan() {
        DatagramSocket socket = null;
        try {
            socket = new DatagramSocket();
            socket.setBroadcast(true);
            socket.setSoTimeout(1600);
            byte[] query = "STREAM_DECK_DISCOVER".getBytes("UTF-8");
            InetAddress subnetBcast = getSubnetBroadcastAddress();
            if (subnetBcast != null) {
                socket.send(new DatagramPacket(query, query.length, subnetBcast, DISCOVERY_PORT));
            }
            socket.send(new DatagramPacket(
                    query,
                    query.length,
                    InetAddress.getByName("255.255.255.255"),
                    DISCOVERY_PORT
            ));
            byte[] buf = new byte[1024];
            DatagramPacket resp = new DatagramPacket(buf, buf.length);
            socket.receive(resp);
            String raw = new String(resp.getData(), 0, resp.getLength(), "UTF-8");
            JSONObject obj = new JSONObject(raw);
            String url = obj.optString("primaryUrl", "");
            if (!url.isEmpty() && !url.endsWith("/")) url += "/";
            return url;
        } catch (Exception e) {
            return null;
        } finally {
            if (socket != null) {
                try { socket.close(); } catch (Exception ignored) {}
            }
        }
    }

    private void saveWifiUrlIfLan(String url) {
        if (!url.contains("127.0.0.1") && !url.contains("localhost")) {
            getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_WIFI_URL, url).apply();
        }
    }

    private boolean isUrlReachable(String urlStr, int timeoutMs) {
        try {
            java.net.URL u = new java.net.URL(urlStr);
            int p = u.getPort() > 0 ? u.getPort() : DEFAULT_PORT;
            return isPortReachable(u.getHost(), p, timeoutMs);
        } catch (Exception e) {
            return false;
        }
    }

    private boolean isPortReachable(String host, int port, int timeoutMs) {
        Socket socket = null;
        try {
            socket = new Socket();
            socket.connect(new InetSocketAddress(host, port), timeoutMs);
            return true;
        } catch (Exception e) {
            return false;
        } finally {
            if (socket != null) {
                try { socket.close(); } catch (Exception ignored) {}
            }
        }
    }

    private void showConnectionSetup(String errMsg) {
        String saved = getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_WIFI_URL, "http://192.168.1.42:8420/");
        String safeErr = errMsg == null ? "" : errMsg.replace("<", "&lt;").replace(">", "&gt;");
        String safeSaved = saved.replace("\"", "&quot;");
        String html = "<!DOCTYPE html><html><head><meta name='viewport' content='width=device-width,initial-scale=1'>" +
                "<style>body{background:#000;color:#e2e8f0;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;}" +
                ".box{width:340px;padding:20px;border:1px solid #1e293b;border-radius:14px;background:#0a0d12;}" +
                "h2{margin:0 0 8px 0;font-size:18px;}p{font-size:13px;color:#94a3b8;}" +
                "input{width:100%;box-sizing:border-box;padding:10px;border-radius:8px;border:1px solid #334155;background:#000;color:#fff;font-size:14px;margin:8px 0;}" +
                "button{width:100%;padding:11px;border:none;border-radius:8px;background:#2563eb;color:#fff;font-weight:700;font-size:14px;margin-top:6px;}" +
                ".sec{background:#1e293b;}.err{color:#f87171;font-size:12px;margin-top:6px;}</style></head><body>" +
                "<div class='box'><h2>Connect Stream Deck</h2>" +
                "<p>Plug in via USB cable, auto-discover on Wi-Fi, or enter your Windows PC URL:</p>" +
                "<input id='u' type='url' value=\"" + safeSaved + "\" placeholder='http://192.168.1.42:8420/'>" +
                "<button onclick=\"AndroidBridge.connectUrl(document.getElementById('u').value)\">Connect over Wi-Fi</button>" +
                "<button class='sec' onclick=\"AndroidBridge.retryAuto()\">Auto-Discover (USB / Wi-Fi)</button>" +
                "<div class='err'>" + safeErr + "</div></div></body></html>";
        webView.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null);
    }

    public class AndroidBridge {
        @JavascriptInterface
        public void setKeepAwake(final boolean keepAwake) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (keepAwake) {
                        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    } else {
                        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    }
                }
            });
        }

        @JavascriptInterface
        public void setDimMode(final boolean dimmed) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    WindowManager.LayoutParams lp = getWindow().getAttributes();
                    lp.screenBrightness = dimmed ? 0.01f : WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
                    getWindow().setAttributes(lp);
                }
            });
        }

        @JavascriptInterface
        public String getBatteryJson() {
            try {
                Intent bat = registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
                if (bat == null) return "{}";
                int level = bat.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
                int scale = bat.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
                int status = bat.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
                boolean charging = status == BatteryManager.BATTERY_STATUS_CHARGING ||
                        status == BatteryManager.BATTERY_STATUS_FULL;
                int pct = (level >= 0 && scale > 0) ? Math.round((level * 100f) / scale) : -1;
                return "{\"level\":" + pct + ",\"charging\":" + charging + "}";
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public void connectUrl(final String url) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    String clean = url == null ? "" : url.trim();
                    if (!clean.startsWith("http")) clean = "http://" + clean;
                    saveWifiUrlIfLan(clean);
                    webView.loadUrl(clean);
                }
            });
        }

        @JavascriptInterface
        public void retryAuto() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    resolveAndLoad(null);
                }
            });
        }
    }
}
