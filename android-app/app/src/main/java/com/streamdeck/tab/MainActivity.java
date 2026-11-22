package com.streamdeck.tab;

import android.Manifest;
import android.annotation.SuppressLint;
import android.annotation.TargetApi;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.DhcpInfo;
import android.net.wifi.WifiManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.net.URL;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

public class MainActivity extends Activity {

    private static final String PREFS = "stream_deck_prefs";
    private static final String KEY_WIFI_URL = "wifi_url";
    private static final String KEY_SAVED_PCS = "saved_pcs";
    private static final int DEFAULT_PORT = 8420;
    private static final int DISCOVERY_PORT = 8421;
    private static final int REQ_CAMERA_QR = 9001;
    private static final int REQ_SCAN_QR = 9002;

    private WebView webView;
    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    private boolean mapHardwareVolume = true;
    private volatile boolean onSetupScreen = false;
    private volatile int setupSessionId = 0;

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
            @TargetApi(Build.VERSION_CODES.M)
            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && !request.isForMainFrame()) {
                    return;
                }
                String failingUrl = (request != null && request.getUrl() != null) ? request.getUrl().toString() : "";
                String desc = (error != null && error.getDescription() != null) ? error.getDescription().toString() : "Connection failed";
                handleMainFrameError(failingUrl, desc);
            }

            @Override
            @SuppressWarnings("deprecation")
            public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    return;
                }
                String current = view != null ? view.getUrl() : null;
                if (failingUrl != null && current != null && !failingUrl.equals(current) && !failingUrl.endsWith(":" + DEFAULT_PORT + "/")) {
                    return;
                }
                handleMainFrameError(failingUrl, description);
            }
        });

        setContentView(webView);
        resolveAndLoad(getIntent());
    }

    private void handleMainFrameError(String failingUrl, String description) {
        if (failingUrl != null && failingUrl.contains("127.0.0.1")) {
            resolveAndLoad(null);
            return;
        }
        showConnectionSetup("Could not reach " + failingUrl + " (" + description + ")");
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

    private void showConnectingScreen(final String statusText) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                String html = "<!DOCTYPE html><html><head><meta name='viewport' content='width=device-width,initial-scale=1'>" +
                        "<style>body{background:#000;color:#e2e8f0;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center;}" +
                        ".card{padding:26px 24px;border:1px solid #1e293b;border-radius:18px;background:linear-gradient(180deg,#0e1420,#080b10);max-width:340px;width:90%;}" +
                        ".dot{width:12px;height:12px;border-radius:50%;background:#10b981;margin:0 auto 12px;box-shadow:0 0 12px #10b981;}" +
                        "h3{margin:0 0 8px 0;font-size:18px;letter-spacing:0.3px;}p{margin:0;font-size:13px;color:#94a3b8;}</style></head><body>" +
                        "<div class='card'><div class='dot'></div><h3>Stream Deck</h3><p>" + statusText + "</p></div></body></html>";
                webView.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null);
            }
        });
    }

    private void resolveAndLoad(Intent intent) {
        onSetupScreen = false;
        setupSessionId++;
        final String explicitUrl = intent != null ? intent.getStringExtra("deck_url") : null;
        final String wifiFallbackUrl = intent != null ? intent.getStringExtra("wifi_url") : null;
        if (wifiFallbackUrl != null && wifiFallbackUrl.startsWith("http")) {
            saveWifiUrlIfLan(wifiFallbackUrl);
        }

        showConnectingScreen("Finding your PC over USB, Wi-Fi, or Hotspot...");

        new Thread(new Runnable() {
            @Override
            public void run() {
                // 1. Explicit intent URL
                if (explicitUrl != null && explicitUrl.startsWith("http") && isStreamDeckUrlAlive(explicitUrl, 700)) {
                    saveWifiUrlIfLan(explicitUrl);
                    loadOnUi(explicitUrl);
                    return;
                }

                // 2. USB Cable ADB tunnel (127.0.0.1:8420)
                if (isPortReachable("127.0.0.1", DEFAULT_PORT, 450)) {
                    loadOnUi("http://127.0.0.1:" + DEFAULT_PORT + "/");
                    return;
                }

                // 3. Fast candidates: wifi fallback, saved PCs, PC Mobile Hotspot (192.168.137.1), & DHCP gateway/server (USB Tethering)
                String fastHit = tryFastCandidates(wifiFallbackUrl, 750);
                if (fastHit != null) {
                    saveWifiUrlIfLan(fastHit);
                    loadOnUi(fastHit);
                    return;
                }

                // 4. Auto-discover PC on LAN via UDP broadcast port 8421
                String discovered = discoverPcUrlOnLan();
                if (discovered != null && !discovered.isEmpty() && isStreamDeckUrlAlive(discovered, 800)) {
                    saveWifiUrlIfLan(discovered);
                    loadOnUi(discovered);
                    return;
                }

                // 5. Fast parallel /24 HTTP health scan across all local interfaces (Wi-Fi + USB Tethering)
                String scanned = scanSubnetForPc();
                if (scanned != null && !scanned.isEmpty()) {
                    saveWifiUrlIfLan(scanned);
                    loadOnUi(scanned);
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

    private String intIpToString(int ipInt) {
        if (ipInt == 0) return "";
        return (ipInt & 0xff) + "." + ((ipInt >> 8) & 0xff) + "." + ((ipInt >> 16) & 0xff) + "." + ((ipInt >> 24) & 0xff);
    }

    private List<String> getFastCandidateUrls(String wifiFallbackUrl) {
        Set<String> list = new LinkedHashSet<String>();
        if (wifiFallbackUrl != null && wifiFallbackUrl.startsWith("http")) {
            list.add(wifiFallbackUrl.endsWith("/") ? wifiFallbackUrl : wifiFallbackUrl + "/");
        }
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        String savedWifi = prefs.getString(KEY_WIFI_URL, "");
        if (savedWifi != null && !savedWifi.isEmpty()) {
            list.add(savedWifi);
        }
        try {
            JSONArray arr = new JSONArray(prefs.getString(KEY_SAVED_PCS, "[]"));
            for (int i = 0; i < arr.length(); i++) {
                String u = arr.optString(i, "");
                if (!u.isEmpty()) list.add(u.endsWith("/") ? u : u + "/");
            }
        } catch (Exception ignored) {
        }
        // Windows Mobile Hotspot default gateway IP
        list.add("http://192.168.137.1:" + DEFAULT_PORT + "/");
        // DHCP gateway & server IP (automatically hits PC Mobile Hotspot and Android USB Tethering!)
        try {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                DhcpInfo dhcp = wm.getDhcpInfo();
                if (dhcp != null) {
                    String gw = intIpToString(dhcp.gateway);
                    String srv = intIpToString(dhcp.serverAddress);
                    if (!gw.isEmpty()) list.add("http://" + gw + ":" + DEFAULT_PORT + "/");
                    if (!srv.isEmpty()) list.add("http://" + srv + ":" + DEFAULT_PORT + "/");
                }
            }
        } catch (Exception ignored) {
        }
        return new ArrayList<String>(list);
    }

    private String tryFastCandidates(String wifiFallbackUrl, int timeoutMs) {
        List<String> candidates = getFastCandidateUrls(wifiFallbackUrl);
        if (candidates.isEmpty()) return null;
        final AtomicReference<String> hit = new AtomicReference<String>(null);
        ExecutorService pool = Executors.newFixedThreadPool(Math.min(10, candidates.size()));
        for (final String url : candidates) {
            pool.execute(new Runnable() {
                @Override
                public void run() {
                    if (hit.get() != null) return;
                    if (isStreamDeckUrlAlive(url, timeoutMs)) {
                        hit.compareAndSet(null, url);
                    }
                }
            });
        }
        pool.shutdown();
        try {
            pool.awaitTermination(timeoutMs + 350, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ignored) {
        }
        pool.shutdownNow();
        return hit.get();
    }

    private List<String> getLocalIpv4Addresses() {
        List<String> ips = new ArrayList<String>();
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface nif = ifaces.nextElement();
                if (!nif.isUp() || nif.isLoopback()) continue;
                Enumeration<InetAddress> addrs = nif.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress()) {
                        String ip = addr.getHostAddress();
                        if (ip != null && !ip.startsWith("169.254.") && !ips.contains(ip)) {
                            ips.add(ip);
                        }
                    }
                }
            }
        } catch (Exception ignored) {
        }
        try {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                int ipInt = wm.getConnectionInfo().getIpAddress();
                if (ipInt != 0) {
                    String wifiIp = (ipInt & 0xff) + "." + ((ipInt >> 8) & 0xff) + "." + ((ipInt >> 16) & 0xff) + "." + ((ipInt >> 24) & 0xff);
                    if (!ips.contains(wifiIp)) ips.add(0, wifiIp);
                }
            }
        } catch (Exception ignored) {
        }
        return ips;
    }

    private String scanSubnetForPc() {
        try {
            List<String> localIps = getLocalIpv4Addresses();
            if (localIps.isEmpty()) return null;

            Set<String> prefixes = new LinkedHashSet<String>();
            for (String ip : localIps) {
                int lastDot = ip.lastIndexOf('.');
                if (lastDot > 0) {
                    prefixes.add(ip.substring(0, lastDot + 1));
                }
            }
            if (prefixes.isEmpty()) return null;

            final AtomicReference<String> found = new AtomicReference<String>(null);
            ExecutorService pool = Executors.newFixedThreadPool(64);
            for (final String prefix : prefixes) {
                for (int i = 1; i <= 254; i++) {
                    final String host = prefix + i;
                    pool.execute(new Runnable() {
                        @Override
                        public void run() {
                            if (found.get() != null) return;
                            if (isPortReachable(host, DEFAULT_PORT, 550) && isStreamDeckHealth(host, DEFAULT_PORT)) {
                                found.compareAndSet(null, "http://" + host + ":" + DEFAULT_PORT + "/");
                            }
                        }
                    });
                }
            }
            pool.shutdown();
            pool.awaitTermination(5000, TimeUnit.MILLISECONDS);
            pool.shutdownNow();
            return found.get();
        } catch (Exception e) {
            return null;
        }
    }

    private boolean isStreamDeckHealth(String host, int port) {
        HttpURLConnection conn = null;
        try {
            URL u = new URL("http://" + host + ":" + port + "/api/health");
            conn = (HttpURLConnection) u.openConnection();
            conn.setConnectTimeout(650);
            conn.setReadTimeout(650);
            if (conn.getResponseCode() != 200) return false;
            BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"));
            String line = br.readLine();
            br.close();
            return line != null && line.contains("\"ok\":true");
        } catch (Exception e) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void loadOnUi(final String url) {
        onSetupScreen = false;
        setupSessionId++;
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
            int port = obj.optInt("port", DEFAULT_PORT);
            List<String> candidates = new ArrayList<String>();
            if (resp.getAddress() != null) {
                String senderIp = resp.getAddress().getHostAddress();
                if (senderIp != null && !senderIp.isEmpty()) {
                    candidates.add("http://" + senderIp + ":" + port + "/");
                }
            }
            String pUrl = obj.optString("primaryUrl", "");
            if (!pUrl.isEmpty()) candidates.add(pUrl.endsWith("/") ? pUrl : pUrl + "/");
            JSONArray urlsArr = obj.optJSONArray("urls");
            if (urlsArr != null) {
                for (int i = 0; i < urlsArr.length(); i++) {
                    String u = urlsArr.optString(i, "");
                    if (!u.isEmpty()) candidates.add(u.endsWith("/") ? u : u + "/");
                }
            }
            for (String cand : candidates) {
                if (isUrlReachable(cand, 400)) {
                    return cand;
                }
            }
            return candidates.isEmpty() ? null : candidates.get(0);
        } catch (Exception e) {
            return null;
        } finally {
            if (socket != null) {
                try { socket.close(); } catch (Exception ignored) {}
            }
        }
    }

    private void saveWifiUrlIfLan(String url) {
        if (url == null || url.isEmpty()) return;
        String clean = url.trim();
        if (!clean.endsWith("/")) clean += "/";
        if (!clean.contains("127.0.0.1") && !clean.contains("localhost")) {
            SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
            prefs.edit().putString(KEY_WIFI_URL, clean).apply();
            try {
                JSONArray arr = new JSONArray(prefs.getString(KEY_SAVED_PCS, "[]"));
                JSONArray next = new JSONArray();
                next.put(clean);
                for (int i = 0; i < arr.length() && next.length() < 6; i++) {
                    String item = arr.optString(i, "");
                    if (!item.isEmpty() && !item.equals(clean)) {
                        next.put(item);
                    }
                }
                prefs.edit().putString(KEY_SAVED_PCS, next.toString()).apply();
            } catch (Exception ignored) {
            }
        }
    }

    private boolean isStreamDeckUrlAlive(String urlStr, int timeoutMs) {
        try {
            java.net.URL u = new java.net.URL(urlStr);
            int p = u.getPort() > 0 ? u.getPort() : DEFAULT_PORT;
            return isPortReachable(u.getHost(), p, timeoutMs) && isStreamDeckHealth(u.getHost(), p);
        } catch (Exception e) {
            return false;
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
        onSetupScreen = true;
        final int session = ++setupSessionId;
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        String saved = prefs.getString(KEY_WIFI_URL, "");
        String savedListJson = prefs.getString(KEY_SAVED_PCS, "[]");
        StringBuilder savedHtml = new StringBuilder();
        try {
            JSONArray arr = new JSONArray(savedListJson);
            for (int i = 0; i < arr.length(); i++) {
                String pcUrl = arr.optString(i, "");
                if (pcUrl.isEmpty()) continue;
                String safePc = pcUrl.replace("\"", "&quot;").replace("<", "&lt;");
                savedHtml.append("<button class='pc' onclick=\"AndroidBridge.switchPc('").append(safePc).append("')\">")
                        .append(safePc.replace("http://", "").replace("/", ""))
                        .append("</button>");
            }
        } catch (Exception ignored) {}

        List<String> myIps = getLocalIpv4Addresses();
        String myIp = myIps.isEmpty() ? "" : myIps.get(0);
        String prefixHint = "";
        if (!myIp.isEmpty() && myIp.lastIndexOf('.') > 0) {
            prefixHint = " · Quick tip: type just the last number (e.g. <b>8</b> for " + myIp.substring(0, myIp.lastIndexOf('.') + 1) + "8)";
        }
        String myIpHint = myIps.isEmpty()
                ? "No Wi-Fi IP detected — connect to your PC's Wi-Fi, PC Mobile Hotspot, or turn on USB Tethering."
                : "Your device IP: <b>" + myIp + "</b>" + prefixHint;

        String safeErr = errMsg == null ? "" : errMsg.replace("<", "&lt;").replace(">", "&gt;");
        String safeSaved = saved.replace("\"", "&quot;");
        String html = "<!DOCTYPE html><html><head><meta name='viewport' content='width=device-width,initial-scale=1'>" +
                "<style>body{background:#000;color:#e2e8f0;font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:12px;}" +
                ".box{width:430px;max-width:100%;padding:18px;border:1px solid #1e293b;border-radius:20px;background:linear-gradient(180deg,#0f1623,#070a0f);}" +
                "h2{margin:0 0 4px 0;font-size:20px;}p{font-size:12px;color:#94a3b8;margin:4px 0 10px;line-height:1.4;}" +
                ".ip{font-size:12px;color:#60a5fa;margin-bottom:8px;line-height:1.4;background:#0a1220;border:1px solid #1e293b;padding:8px 10px;border-radius:10px;}" +
                ".auto{font-size:11px;color:#34d399;margin-bottom:8px;}" +
                ".sec-card{background:#090d16;border:1px solid #1e293b;border-radius:12px;padding:10px;margin-top:8px;}" +
                ".lbl{font-size:11px;font-weight:700;text-transform:uppercase;color:#64748b;margin-bottom:6px;letter-spacing:0.5px;}" +
                "input{width:100%;box-sizing:border-box;padding:11px;border-radius:10px;border:1px solid #334155;background:#020408;color:#fff;font-size:14px;margin:4px 0;}" +
                "button{width:100%;padding:11px;border:none;border-radius:10px;background:#2563eb;color:#fff;font-weight:700;font-size:13px;margin-top:6px;}" +
                ".row{display:flex;gap:6px;}.row button{flex:1;font-size:12px;padding:10px 6px;}" +
                ".sec{background:#1e293b;}.grn{background:#059669;}.pur{background:#7c3aed;}.pcs{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:6px;}" +
                ".pc{width:auto;padding:8px 12px;background:#0f2942;border:1px solid #3b82f6;font-size:12px;margin-top:0;border-radius:8px;}" +
                ".err{color:#f87171;font-size:12px;margin-top:8px;line-height:1.4;}</style></head><body>" +
                "<div class='box'><h2>Connect to Your PC</h2>" +
                "<div class='auto'>● Searching automatically for USB, Wi-Fi &amp; Hotspot...</div>" +
                "<div class='ip'>" + myIpHint + "</div>" +
                "<div id='found-pcs' class='pcs'></div>" +
                (savedHtml.length() > 0 ? "<div class='pcs'>" + savedHtml.toString() + "</div>" : "") +
                "<button class='pur' onclick=\"AndroidBridge.startQrScan()\">1. Scan QR Code (Wi-Fi or 4G Cloud Tunnel)</button>" +
                "<button class='grn' id='scanBtn' onclick=\"this.textContent='Searching Wi-Fi...';AndroidBridge.scanSubnet()\">2. Auto-Find PC on Wi-Fi</button>" +
                "<div class='sec-card'><div class='lbl'>3. Quick Code, IP, or Cloud URL</div>" +
                "<input id='u' type='text' value=\"" + safeSaved + "\" placeholder='Just last number (e.g. 8), IP, or https://...'>" +
                "<button onclick=\"AndroidBridge.connectUrl(document.getElementById('u').value)\">Connect</button></div>" +
                "<div class='sec-card'><div class='lbl'>4. Router Blocking Wi-Fi? (1-Tap Shortcuts)</div>" +
                "<div class='row'>" +
                "<button class='sec' onclick=\"AndroidBridge.connectUrl('http://192.168.137.1:8420/')\">PC Hotspot</button>" +
                "<button class='sec' onclick=\"AndroidBridge.openTetheringSettings()\">USB Tethering</button>" +
                "</div><div class='row'>" +
                "<button class='sec' onclick=\"AndroidBridge.openWifiSettings()\">Switch Wi-Fi</button>" +
                "<button class='sec' onclick=\"AndroidBridge.retryAuto()\">Retry USB / Auto</button>" +
                "</div></div>" +
                "<div class='err'>" + safeErr + "</div></div></body></html>";
        webView.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null);
        startSetupAutoConnectWatcher(session);
    }

    private void startSetupAutoConnectWatcher(final int session) {
        new Thread(new Runnable() {
            @Override
            public void run() {
                while (onSetupScreen && setupSessionId == session) {
                    if (isPortReachable("127.0.0.1", DEFAULT_PORT, 350)) {
                        loadOnUi("http://127.0.0.1:" + DEFAULT_PORT + "/");
                        return;
                    }
                    String fastHit = tryFastCandidates(null, 550);
                    if (fastHit != null && onSetupScreen && setupSessionId == session) {
                        saveWifiUrlIfLan(fastHit);
                        loadOnUi(fastHit);
                        return;
                    }
                    String discovered = discoverPcUrlOnLan();
                    if (discovered != null && !discovered.isEmpty() && isStreamDeckUrlAlive(discovered, 650)
                            && onSetupScreen && setupSessionId == session) {
                        saveWifiUrlIfLan(discovered);
                        loadOnUi(discovered);
                        return;
                    }
                    try {
                        Thread.sleep(3200);
                    } catch (InterruptedException e) {
                        return;
                    }
                }
            }
        }).start();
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
                    if (clean.isEmpty()) return;
                    // Short-IP helper: if user typed ".8" or "8", expand using device's Wi-Fi subnet!
                    if (clean.matches("^\\.?\\d{1,3}$")) {
                        String oct = clean.replace(".", "");
                        List<String> myIps = getLocalIpv4Addresses();
                        if (!myIps.isEmpty() && myIps.get(0).lastIndexOf('.') > 0) {
                            String prefix = myIps.get(0).substring(0, myIps.get(0).lastIndexOf('.') + 1);
                            clean = prefix + oct;
                        }
                    }
                    if (!clean.startsWith("http://") && !clean.startsWith("https://")) {
                        clean = "http://" + clean;
                    }
                    // Append :8420 only for http:// URLs without an explicit port (never break https:// tunnels or ?pin= query strings)
                    if (clean.startsWith("http://") && !clean.matches("^http://[^/?]+:\\d+.*")) {
                        int qIdx = clean.indexOf('?');
                        if (qIdx != -1) {
                            String base = clean.substring(0, qIdx).replaceAll("/+$", "");
                            clean = base + ":" + DEFAULT_PORT + "/" + clean.substring(qIdx);
                        } else {
                            clean = clean.replaceAll("/+$", "") + ":" + DEFAULT_PORT + "/";
                        }
                    } else if (!clean.contains("?") && !clean.endsWith("/")) {
                        clean += "/";
                    }
                    onSetupScreen = false;
                    setupSessionId++;
                    if (!clean.contains("?")) {
                        saveWifiUrlIfLan(clean);
                    } else {
                        saveWifiUrlIfLan(clean.substring(0, clean.indexOf('?')));
                    }
                    webView.loadUrl(clean);
                }
            });
        }

        @JavascriptInterface
        public void openTetheringSettings() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        Intent i = new Intent();
                        i.setClassName("com.android.settings", "com.android.settings.TetherSettings");
                        startActivity(i);
                    } catch (Exception e) {
                        try {
                            startActivity(new Intent(Settings.ACTION_WIRELESS_SETTINGS));
                        } catch (Exception ignored) {
                        }
                    }
                }
            });
        }

        @JavascriptInterface
        public void openWifiSettings() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        startActivity(new Intent(Settings.ACTION_WIFI_SETTINGS));
                    } catch (Exception ignored) {
                    }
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

        @JavascriptInterface
        public void scanSubnet() {
            new Thread(new Runnable() {
                @Override
                public void run() {
                    String hit = tryFastCandidates(null, 650);
                    if (hit == null || hit.isEmpty()) {
                        String disc = discoverPcUrlOnLan();
                        if (disc != null && !disc.isEmpty() && isStreamDeckUrlAlive(disc, 750)) {
                            hit = disc;
                        }
                    }
                    if (hit == null || hit.isEmpty()) {
                        hit = scanSubnetForPc();
                    }
                    if (hit != null && !hit.isEmpty()) {
                        saveWifiUrlIfLan(hit);
                        loadOnUi(hit);
                    } else {
                        runOnUiThread(new Runnable() {
                            @Override
                            public void run() {
                                showConnectionSetup("No PC answered on port 8420. Click 'Fix Wi-Fi Firewall' in Windows Stream Deck Manager, or connect via PC Mobile Hotspot / USB Tethering.");
                            }
                        });
                    }
                }
            }).start();
        }

        @JavascriptInterface
        public String getSavedPcsJson() {
            return getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_SAVED_PCS, "[]");
        }

        @JavascriptInterface
        public void switchPc(final String url) {
            connectUrl(url);
        }

        @JavascriptInterface
        public void openSetupScreen() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    showConnectionSetup("");
                }
            });
        }

        @JavascriptInterface
        public void startQrScan() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
                            checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                        requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA_QR);
                        return;
                    }
                    launchQrScanner();
                }
            });
        }
    }

    private void launchQrScanner() {
        try {
            Intent i = new Intent(this, QrScanActivity.class);
            startActivityForResult(i, REQ_SCAN_QR);
        } catch (Exception e) {
            showConnectionSetup("Could not open camera QR scanner: " + e.getMessage());
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_CAMERA_QR) {
            if (grantResults != null && grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                launchQrScanner();
            } else {
                showConnectionSetup("Camera permission denied. Type your PC IP or tap Scan Wi-Fi instead.");
            }
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_SCAN_QR && resultCode == RESULT_OK && data != null) {
            String qrText = data.getStringExtra("qr_text");
            if (qrText != null && !qrText.trim().isEmpty()) {
                new AndroidBridge().connectUrl(qrText.trim());
            }
        }
    }
}
