package app.muniplay;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Collections;

/** Shows the bundled Studio build. Its files come from the APK's assets, so the app needs no network permission. */
public final class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final int PICK_FILES = 1;
    private static final int SAVE_FILE = 2;
    private WebView web;
    private ValueCallback<Uri[]> picked;
    private byte[] saving;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        web = new WebView(this);
        web.setBackgroundColor(0xff000000);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setTextZoom(100);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return serve(request.getUrl());
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !HOST.equals(request.getUrl().getHost());
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (picked != null) picked.onReceiveValue(null);
                picked = callback;
                Intent pick = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                startActivityForResult(pick, PICK_FILES);
                return true;
            }
        });
        web.addJavascriptInterface(new Host(), "MuniPlayHost");
        web.loadUrl("https://" + HOST + "/index.html");
    }

    /** A WebView has no downloads, so the page hands its files to the system's save dialog. */
    private final class Host {
        @JavascriptInterface public void saveFile(String name, String type, String base64) {
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            runOnUiThread(() -> {
                if (saving != null) return;
                saving = bytes;
                startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(type).putExtra(Intent.EXTRA_TITLE, name), SAVE_FILE);
            });
        }
    }

    private void save(Uri target) {
        byte[] bytes = saving;
        saving = null;
        if (target == null || bytes == null) return;
        new Thread(() -> {
            try (OutputStream out = getContentResolver().openOutputStream(target)) {
                out.write(bytes);
            } catch (IOException | RuntimeException failed) {
                runOnUiThread(() -> Toast.makeText(this, "Could not save the file", Toast.LENGTH_LONG).show());
            }
        }).start();
    }

    private WebResourceResponse serve(Uri url) {
        String path = url.getPath();
        if (HOST.equals(url.getHost()) && path != null) {
            try {
                InputStream in = getAssets().open("www" + path);
                return new WebResourceResponse(type(path), null, 200, "OK", Collections.<String, String>emptyMap(), in);
            } catch (IOException missing) {
                // Optional files are answered with 404, as a web server does.
            }
        }
        return new WebResourceResponse("text/plain", null, 404, "Not Found", Collections.<String, String>emptyMap(),
            new ByteArrayInputStream(new byte[0]));
    }

    private static String type(String path) {
        if (path.endsWith(".html")) return "text/html";
        if (path.endsWith(".js")) return "text/javascript";
        if (path.endsWith(".css")) return "text/css";
        if (path.endsWith(".json")) return "application/json";
        if (path.endsWith(".png")) return "image/png";
        return "application/octet-stream";
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        if (request == SAVE_FILE) {
            save(result == RESULT_OK && data != null ? data.getData() : null);
            return;
        }
        if (request != PICK_FILES || picked == null) return;
        Uri[] files = null;
        if (result == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                files = new Uri[data.getClipData().getItemCount()];
                for (int i = 0; i < files.length; i++) files[i] = data.getClipData().getItemAt(i).getUri();
            } else if (data.getData() != null) {
                files = new Uri[] {data.getData()};
            }
        }
        picked.onReceiveValue(files);
        picked = null;
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) {
            web.setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
    }

    @Override protected void onPause() {
        super.onPause();
        web.evaluateJavascript("window.__MUNIPLAY__&&window.__MUNIPLAY__.player.pause()", null);
        web.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("(()=>{const m=window.__MUNIPLAY__;if(m&&m.player.getState()==='playing'){m.player.pause();return true}return false})()",
            handled -> { if (!"true".equals(handled)) moveTaskToBack(true); });
    }

    @Override protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }
}
