package com.pontoview.telas;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.view.KeyEvent;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.View;
import android.view.WindowManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONObject;

public class MainActivity extends Activity {
    private static final String HOME_URL = "https://tv.pontoview.com.br/";
    private WebView webView;
    private FrameLayout root;
    private FrameLayout nativeLayer;
    private NativeMediaBridge nativeBridge;
    private final Handler playerWatchdogHandler = new Handler(Looper.getMainLooper());
    private long watchdogReloadStartedAt = 0L;
    private boolean backgrounded;
    private boolean labMenuOpenedByHold;
    private final Runnable playerWatchdog = new Runnable() {
        @Override
        public void run() {
            try {
                if (nativeBridge != null && webView != null) {
                    String reason = nativeBridge.watchdogReason();
                    long now = SystemClock.elapsedRealtime();

                    if (reason == null) {
                        watchdogReloadStartedAt = 0L;
                    } else if (watchdogReloadStartedAt == 0L) {
                        watchdogReloadStartedAt = now;
                        if ("video_stalled".equals(reason)) nativeBridge.resetVideoWatchdog();
                        webView.post(() -> {
                            if (webView != null) {
                                webView.stopLoading();
                                webView.reload();
                            }
                        });
                    } else if (now - watchdogReloadStartedAt > 30_000L) {
                        restartActivity();
                        return;
                    }
                }
            } catch (Exception ignored) {
            }
            playerWatchdogHandler.postDelayed(this, 10_000L);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        applyImmersiveMode();
        buildPlayer();
        // Watchdog is started in onResume, not while the app is backgrounded.
    }

    private void buildPlayer() {
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        webView = new WebView(this);
        webView.setBackgroundColor(Color.BLACK);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setVerticalScrollBarEnabled(false);
        webView.setHorizontalScrollBarEnabled(false);

        nativeLayer = new FrameLayout(this);
        nativeLayer.setBackgroundColor(Color.TRANSPARENT);
        nativeLayer.setVisibility(View.GONE);
        nativeLayer.setClipChildren(true);
        nativeLayer.setClipToPadding(true);

        root.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
        ));
        root.addView(nativeLayer, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
        ));
        setContentView(root);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setLoadsImagesAutomatically(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setSupportZoom(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setUserAgentString(settings.getUserAgentString() + " PontoViewTV/4.2.0-renderlab");

        nativeBridge = new NativeMediaBridge(this, webView, nativeLayer);
        webView.addJavascriptInterface(nativeBridge, "PontoViewNative");
        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public android.webkit.WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (request != null && request.getUrl() != null
                        && "local.pontoview.invalid".equalsIgnoreCase(request.getUrl().getHost())) {
                    android.webkit.WebResourceResponse response = nativeBridge.serveLocalVideo(request);
                    if (response != null) return response;
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                return !isTrustedTopLevelUrl(request.getUrl());
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                if (nativeBridge != null) nativeBridge.resetForPage();
                if (isTrustedTopLevelUrl(Uri.parse(url))) {
                    view.postDelayed(() -> injectNativeRuntime(), 150);
                }
            }

            @Override
            public void onPageCommitVisible(WebView view, String url) {
                if (isTrustedTopLevelUrl(Uri.parse(url))) {
                    injectNativeRuntime();
                    injectPlaybackCompatibility();
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (isTrustedTopLevelUrl(Uri.parse(url))) {
                    injectNativeRuntime();
                    view.postDelayed(() -> injectNativeRuntime(), 500);
                    view.postDelayed(() -> injectNativeRuntime(), 1500);
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                restartActivity();
                return true;
            }
        });

        webView.loadUrl(HOME_URL);
    }

    private boolean isTrustedTopLevelUrl(Uri uri) {
        if (uri == null || !"https".equalsIgnoreCase(uri.getScheme())) return false;
        String host = uri.getHost();
        if (host == null) return false;
        host = host.toLowerCase();
        return host.equals("pontoview.com.br") || host.endsWith(".pontoview.com.br");
    }

    private void injectNativeRuntime() {
        if (webView == null || nativeBridge == null || webView.getUrl() == null
                || !isTrustedTopLevelUrl(Uri.parse(webView.getUrl()))) return;
        String script =
                "(function(){" +
                "window.__PV_NATIVE_SESSION=" + JSONObject.quote(nativeBridge.getSessionToken()) + ";" +
                "window.__PV_NATIVE_APP_VERSION='4.2.0-renderlab';" +
                "window.dispatchEvent(new CustomEvent('pontoview-native-ready',{detail:{version:'4.2.0-renderlab'}}));" +
                "})();";
        webView.evaluateJavascript(script, null);
        injectPlaybackCompatibility();
    }

    private void injectPlaybackCompatibility() {
        if (webView == null || webView.getUrl() == null
                || !isTrustedTopLevelUrl(Uri.parse(webView.getUrl()))) return;
        // Deliberately restricted to the player. No YouTube iframe manipulation and
        // no global autoplay/unmute loop: the web player remains in control.
        String script = "(function(){"
                + "if(document.getElementById('pv-render-lab-style'))return;"
                + "var s=document.createElement('style');s.id='pv-render-lab-style';"
                + "s.textContent='.pv-player-runtime .pv-stage-transition{animation:none!important;transform:none!important;opacity:1!important;will-change:auto!important;}'"
                + "+'.pv-player-runtime .pv-orientation-canvas:not(.rotated){left:0!important;right:0!important;top:0!important;bottom:0!important;margin:auto!important;transform:none!important;}'"
                + "+'.pv-player-runtime .youtube-stage,.pv-player-runtime .youtube-stage iframe,.pv-player-runtime video{transform:none!important;will-change:auto!important;filter:none!important;}';"
                + "(document.head||document.documentElement).appendChild(s);})();";
        webView.evaluateJavascript(script, null);
    }

    @Override
    protected void onResume() {
        super.onResume();
        playerWatchdogHandler.removeCallbacks(playerWatchdog);
        watchdogReloadStartedAt = 0L;
        if (webView != null) {
            webView.onResume();
            if (backgrounded) webView.loadUrl(HOME_URL);
        }
        backgrounded = false;
        playerWatchdogHandler.postDelayed(playerWatchdog, 15_000L);
    }

    @Override
    protected void onPause() {
        playerWatchdogHandler.removeCallbacks(playerWatchdog);
        backgrounded = true;
        if (nativeBridge != null) nativeBridge.resetForPage();
        if (webView != null) {
            webView.stopLoading();
            webView.loadUrl("about:blank");
            webView.onPause();
        }
        super.onPause();
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (event.getKeyCode() == KeyEvent.KEYCODE_MENU && event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
            showLabMenu();
            return true;
        }
        if (event.getKeyCode() == KeyEvent.KEYCODE_DPAD_CENTER || event.getKeyCode() == KeyEvent.KEYCODE_ENTER) {
            if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() >= 3) {
                if (!labMenuOpenedByHold) {
                    labMenuOpenedByHold = true;
                    showLabMenu();
                }
                return true;
            }
            if (event.getAction() == KeyEvent.ACTION_UP && labMenuOpenedByHold) {
                labMenuOpenedByHold = false;
                return true;
            }
            if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) labMenuOpenedByHold = false;
        }
        return super.dispatchKeyEvent(event);
    }

    private void showLabMenu() {
        final android.content.SharedPreferences prefs = getSharedPreferences("render_lab", Context.MODE_PRIVATE);
        boolean texture = prefs.getBoolean("texture_surface", false);
        String webVersion = "desconhecido";
        if (android.os.Build.VERSION.SDK_INT >= 26) {
            android.content.pm.PackageInfo packageInfo = WebView.getCurrentWebViewPackage();
            if (packageInfo != null) webVersion = packageInfo.versionName;
        }
        String nativeStatus = nativeBridge == null ? "sem ponte nativa" : nativeBridge.labDiagnostic();
        new AlertDialog.Builder(this)
                .setTitle("PontoView Render Lab 4.2")
                .setMessage("Superfície: " + (texture ? "TextureView" : "SurfaceView")
                        + "\nWebView: " + webVersion + "\n" + nativeStatus)
                .setPositiveButton(texture ? "Usar SurfaceView" : "Usar TextureView", (dialog, which) -> {
                    prefs.edit().putBoolean("texture_surface", !texture).apply();
                    if (nativeBridge != null) nativeBridge.resetForPage();
                    if (webView != null) webView.reload();
                })
                .setNeutralButton("Recarregar", (dialog, which) -> {
                    if (nativeBridge != null) nativeBridge.resetForPage();
                    if (webView != null) webView.reload();
                })
                .setNegativeButton("Fechar", null)
                .show();
    }

    private void applyImmersiveMode() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
        );
    }

    private void restartActivity() {
        try {
            Intent intent = new Intent(this, MainActivity.class);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            startActivity(intent);
            finish();
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) applyImmersiveMode();
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        if (webView != null) webView.reload();
    }

    @Override
    protected void onDestroy() {
        playerWatchdogHandler.removeCallbacks(playerWatchdog);
        if (nativeBridge != null) nativeBridge.release();
        if (webView != null) {
            WebView oldView = webView;
            webView = null;
            oldView.removeJavascriptInterface("PontoViewNative");
            oldView.stopLoading();
            oldView.destroy();
        }
        nativeBridge = null;
        super.onDestroy();
    }
}
