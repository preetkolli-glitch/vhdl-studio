package com.vhdlstudio.mobile;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

public class MainActivity extends Activity {
    private static final String APP_HOST = "appassets.androidplatform.net";
    private static final String APP_ENTRY = "https://" + APP_HOST + "/index.html";
    private static final int REQ_OPEN_FILE = 1001;
    private static final int REQ_SAVE_FILE = 1002;

    private WebView webView;
    private byte[] pendingSaveBytes;
    private OnBackInvokedCallback backCallback;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Window window = getWindow();
        window.setStatusBarColor(Color.parseColor("#161618"));
        window.setNavigationBarColor(Color.parseColor("#161618"));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#1e1e1e"));
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setVerticalScrollBarEnabled(false);
        webView.setHorizontalScrollBarEnabled(false);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        webView.addJavascriptInterface(new AndroidBridge(), "vhdlAndroid");

        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri != null && "https".equals(uri.getScheme()) && APP_HOST.equals(uri.getHost())) {
                    return serveLocalAsset(uri.getPath());
                }
                return null;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                if ("https".equals(uri.getScheme()) && APP_HOST.equals(uri.getHost())) {
                    return false;
                }
                String scheme = uri.getScheme();
                if ("http".equals(scheme) || "https".equals(scheme)) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (Exception ignored) {
                        // No browser available
                    }
                    return true;
                }
                return true;
            }
        });

        setContentView(webView);

        if (Build.VERSION.SDK_INT >= 33) {
            backCallback = this::handleBackAction;
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                    backCallback
            );
        }

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(APP_ENTRY);
        }
    }

    private WebResourceResponse serveLocalAsset(String rawPath) {
        String path = (rawPath == null || rawPath.isEmpty() || "/".equals(rawPath))
                ? "index.html"
                : rawPath.replaceAll("^/+", "");

        if (path.contains("..") || path.contains("\\") || path.indexOf('\0') >= 0) {
            return new WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", null, null);
        }

        try {
            InputStream stream = getAssets().open("www/" + path);
            String mime = guessMimeType(path);
            String encoding = isTextMime(mime) ? "utf-8" : null;
            Map<String, String> headers = new HashMap<>();
            headers.put("X-Content-Type-Options", "nosniff");
            headers.put("Cache-Control", path.startsWith("assets/") ? "public, max-age=31536000" : "no-cache");
            headers.put(
                    "Content-Security-Policy",
                    "default-src 'self' https://" + APP_HOST + "; "
                            + "script-src 'self' https://" + APP_HOST + "; "
                            + "style-src 'self' 'unsafe-inline' https://" + APP_HOST + "; "
                            + "img-src 'self' data: blob: https://" + APP_HOST + "; "
                            + "font-src 'self' data: https://" + APP_HOST + "; "
                            + "connect-src 'self' https://" + APP_HOST + "; "
                            + "object-src 'none'; base-uri 'self'"
            );
            return new WebResourceResponse(mime, encoding, 200, "OK", headers, stream);
        } catch (Exception e) {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, null);
        }
    }

    private static String guessMimeType(String path) {
        String lower = path.toLowerCase();
        if (lower.endsWith(".html")) return "text/html";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".webmanifest")) return "application/manifest+json";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }

    private static boolean isTextMime(String mime) {
        return mime.startsWith("text/")
                || mime.equals("application/javascript")
                || mime.equals("application/json")
                || mime.equals("application/manifest+json")
                || mime.equals("image/svg+xml");
    }

    private void handleBackAction() {
        if (webView == null) {
            finish();
            return;
        }
        webView.evaluateJavascript(
                "typeof window.__vhdlHandleBack === 'function' ? window.__vhdlHandleBack() : false",
                new ValueCallback<String>() {
                    @Override
                    public void onReceiveValue(String value) {
                        if (!"true".equals(value)) {
                            moveTaskToBack(true);
                        }
                    }
                }
        );
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        handleBackAction();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) {
            webView.saveState(outState);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (resultCode != RESULT_OK || data == null || data.getData() == null) {
            if (requestCode == REQ_SAVE_FILE) {
                pendingSaveBytes = null;
            }
            return;
        }

        Uri uri = data.getData();
        if (requestCode == REQ_OPEN_FILE) {
            try (InputStream is = getContentResolver().openInputStream(uri)) {
                if (is == null) return;
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                byte[] buf = new byte[4096];
                int n;
                while ((n = is.read(buf)) >= 0) {
                    bos.write(buf, 0, n);
                }
                String content = new String(bos.toByteArray(), StandardCharsets.UTF_8);
                String name = queryDisplayName(uri);
                String js = "window.__vhdlOnFileOpened && window.__vhdlOnFileOpened("
                        + JSONObject.quote(name) + ", " + JSONObject.quote(content) + ");";
                runOnUiThread(() -> webView.evaluateJavascript(js, null));
            } catch (Exception e) {
                notifySaveResult(false, "Could not open file");
            }
        } else if (requestCode == REQ_SAVE_FILE) {
            byte[] bytes = pendingSaveBytes;
            pendingSaveBytes = null;
            if (bytes == null) return;
            try (OutputStream os = getContentResolver().openOutputStream(uri, "wt")) {
                if (os == null) {
                    notifySaveResult(false, "Save failed");
                    return;
                }
                os.write(bytes);
                os.flush();
                notifySaveResult(true, "Saved " + queryDisplayName(uri));
            } catch (Exception e) {
                notifySaveResult(false, "Save failed");
            }
        }
    }

    private void notifySaveResult(boolean ok, String msg) {
        String js = "window.__vhdlOnSaveResult && window.__vhdlOnSaveResult("
                + ok + ", " + JSONObject.quote(msg) + ");";
        runOnUiThread(() -> webView.evaluateJavascript(js, null));
    }

    private String queryDisplayName(Uri uri) {
        Cursor cursor = null;
        try {
            cursor = getContentResolver().query(uri, null, null, null, null);
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    String name = cursor.getString(idx);
                    if (name != null && !name.trim().isEmpty()) return name;
                }
            }
        } catch (Exception ignored) {
            // fallback below
        } finally {
            if (cursor != null) cursor.close();
        }
        return "circuit.vhd";
    }

    @Override
    protected void onDestroy() {
        if (Build.VERSION.SDK_INT >= 33 && backCallback != null) {
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(backCallback);
        }
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private final class AndroidBridge {
        @JavascriptInterface
        public boolean isAndroid() {
            return true;
        }

        @JavascriptInterface
        public void haptic(String kind) {
            runOnUiThread(() -> {
                if (webView == null) return;
                int feedback = HapticFeedbackConstants.KEYBOARD_TAP;
                if ("medium".equals(kind)) {
                    feedback = HapticFeedbackConstants.VIRTUAL_KEY;
                } else if ("error".equals(kind) && Build.VERSION.SDK_INT >= 30) {
                    feedback = HapticFeedbackConstants.REJECT;
                }
                webView.performHapticFeedback(feedback, HapticFeedbackConstants.FLAG_IGNORE_VIEW_SETTING);
            });
        }

        @JavascriptInterface
        public void shareText(String title, String text) {
            runOnUiThread(() -> {
                Intent intent = new Intent(Intent.ACTION_SEND);
                intent.setType("text/plain");
                intent.putExtra(Intent.EXTRA_SUBJECT, title == null ? "VHDL Circuit" : title);
                intent.putExtra(Intent.EXTRA_TEXT, text == null ? "" : text);
                try {
                    startActivity(Intent.createChooser(intent, "Share " + (title == null ? "VHDL" : title)));
                } catch (Exception ignored) {
                    // ignore
                }
            });
        }

        @JavascriptInterface
        public void openFile() {
            runOnUiThread(() -> {
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                try {
                    startActivityForResult(intent, REQ_OPEN_FILE);
                } catch (Exception e) {
                    notifySaveResult(false, "File picker unavailable");
                }
            });
        }

        @JavascriptInterface
        public void saveFile(String defaultName, String mimeType, String content) {
            byte[] data = (content == null ? "" : content).getBytes(StandardCharsets.UTF_8);
            launchSaveDialog(defaultName, mimeType, data);
        }

        @JavascriptInterface
        public void saveBase64File(String defaultName, String mimeType, String base64Data) {
            byte[] data;
            try {
                data = Base64.decode(base64Data == null ? "" : base64Data, Base64.DEFAULT);
            } catch (Exception e) {
                notifySaveResult(false, "Export failed");
                return;
            }
            launchSaveDialog(defaultName, mimeType, data);
        }

        private void launchSaveDialog(String defaultName, String mimeType, byte[] data) {
            pendingSaveBytes = data;
            runOnUiThread(() -> {
                Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType(mimeType == null || mimeType.isEmpty() ? "application/octet-stream" : mimeType);
                intent.putExtra(Intent.EXTRA_TITLE, defaultName == null ? "export" : defaultName);
                try {
                    startActivityForResult(intent, REQ_SAVE_FILE);
                } catch (Exception e) {
                    pendingSaveBytes = null;
                    notifySaveResult(false, "Save dialog unavailable");
                }
            });
        }

        @JavascriptInterface
        public void setKeepScreenOn(boolean enabled) {
            runOnUiThread(() -> {
                if (enabled) {
                    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } else {
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }

        @JavascriptInterface
        public void setOrientationMode(String mode) {
            runOnUiThread(() -> {
                if ("landscape".equals(mode)) {
                    setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                } else if ("portrait".equals(mode)) {
                    setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                } else {
                    setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                }
            });
        }
    }
}
