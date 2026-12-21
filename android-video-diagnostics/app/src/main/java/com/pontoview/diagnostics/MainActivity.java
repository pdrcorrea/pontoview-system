package com.pontoview.diagnostics;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.SharedPreferences;
import android.content.res.AssetFileDescriptor;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.TextureView;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.analytics.AnalyticsListener;
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.json.JSONObject;
import org.json.JSONTokener;

/** Standalone, read-only playback tests. No pairing or PontoView backend connection. */
@UnstableApi
public class MainActivity extends Activity {
    private static final String[] TESTS = {
        "Android MediaPlayer / Surface",
        "Media3 / SurfaceView",
        "Media3 / TextureView",
        "Media3 / software",
        "WebView / MP4 simples",
        "WebView / MP4 com efeitos",
        "WebView / YouTube"
    };
    private static final int BG = Color.rgb(9, 19, 31);
    private static final int PANEL = Color.rgb(20, 37, 54);
    private static final int LIGHT = Color.rgb(236, 246, 255);
    private static final int MUTED = Color.rgb(166, 192, 213);
    private final Handler handler = new Handler(Looper.getMainLooper());
    private FrameLayout output;
    private TextView title, status, instructions, progress;
    private Button[] testButtons;
    private Button[] resultButtons;
    private SharedPreferences results;
    private int active = -1;
    private int generation = 0;
    private boolean paused;
    private MediaPlayer frameworkPlayer;
    private ExoPlayer media3Player;
    private WebView web;
    private long startedAt;
    private boolean firstFrame;
    private String state = "Aguardando";
    private String decoder = "";
    private String snapshot = "";
    private byte[] sample;
    private final Runnable ticker = new Runnable() {
        @Override public void run() {
            updateStatus();
            handler.postDelayed(this, 700L);
        }
    };

    @Override protected void onCreate(Bundle stateBundle) {
        super.onCreate(stateBundle);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        immersive();
        results = getSharedPreferences("video_diag_results", MODE_PRIVATE);
        buildUi();
        startTest(0);
        testButtons[0].requestFocus();
    }

    private void immersive() {
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN |
            View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE |
            View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    private int dp(float value) { return Math.round(value * getResources().getDisplayMetrics().density); }

    private TextView text(String value, float sp, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(value);
        t.setTextSize(sp);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return t;
    }

    private LinearLayout vertical() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        return l;
    }

    private GradientDrawable shape(int color, int stroke) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(6));
        if (stroke != 0) d.setStroke(dp(2), stroke);
        return d;
    }

    private Button button(String name) {
        Button b = new Button(this);
        b.setText(name);
        b.setTextSize(12.5f);
        b.setTextColor(LIGHT);
        b.setAllCaps(false);
        b.setMinHeight(dp(38));
        b.setMinimumHeight(dp(38));
        b.setPadding(dp(8), dp(5), dp(8), dp(5));
        b.setGravity(Gravity.CENTER_VERTICAL | Gravity.START);
        StateListDrawable drawable = new StateListDrawable();
        drawable.addState(new int[]{android.R.attr.state_focused}, shape(Color.rgb(0,73,139), Color.rgb(128,218,255)));
        drawable.addState(new int[]{android.R.attr.state_pressed}, shape(Color.rgb(0,92,151), 0));
        drawable.addState(new int[]{android.R.attr.state_selected}, shape(Color.rgb(23,62,95), Color.rgb(68,156,212)));
        drawable.addState(new int[]{}, shape(PANEL, 0));
        b.setBackground(drawable);
        b.setFocusable(true);
        return b;
    }

    private void buildUi() {
        LinearLayout root = vertical();
        root.setBackgroundColor(BG);
        root.setPadding(dp(16), dp(12), dp(16), dp(12));
        TextView heading = text("PontoView  |  Diagnóstico de vídeo", 22, LIGHT, true);
        root.addView(heading);
        TextView description = text("Teste independente • mesmo MP4 local H.264/AAC • sem vinculação", 12, MUTED, false);
        root.addView(description);
        LinearLayout horizontal = new LinearLayout(this);
        horizontal.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams bodyParams = new LinearLayout.LayoutParams(-1, 0, 1);
        bodyParams.topMargin = dp(10);
        root.addView(horizontal, bodyParams);

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(false);
        LinearLayout menu = vertical();
        menu.setPadding(0, 0, dp(8), 0);
        scroll.addView(menu, new ScrollView.LayoutParams(-1, -2));
        horizontal.addView(scroll, new LinearLayout.LayoutParams(0, -1, 32f));

        testButtons = new Button[TESTS.length];
        for (int i=0; i<TESTS.length; i++) {
            final int n = i;
            Button b = button(TESTS[i]);
            b.setOnClickListener(v -> startTest(n));
            LinearLayout.LayoutParams layout = new LinearLayout.LayoutParams(-1, -2);
            layout.bottomMargin = dp(5);
            menu.addView(b, layout);
            testButtons[i] = b;
        }
        Button summary = button("Resumo dos resultados");
        summary.setOnClickListener(v -> showSummary());
        menu.addView(summary, new LinearLayout.LayoutParams(-1, -2));
        Button reset = button("Limpar resultados");
        reset.setOnClickListener(v -> new AlertDialog.Builder(this)
            .setTitle("Limpar resultados locais?")
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Limpar", (d,w) -> {
                results.edit().clear().apply();
                refreshButtons();
                startTest(0);
            }).show());
        LinearLayout.LayoutParams resetLayout = new LinearLayout.LayoutParams(-1, -2);
        resetLayout.topMargin = dp(5);
        menu.addView(reset, resetLayout);

        LinearLayout right = vertical();
        right.setPadding(dp(9), 0, 0, 0);
        horizontal.addView(right, new LinearLayout.LayoutParams(0, -1, 68f));
        title = text("Teste", 18, LIGHT, true);
        right.addView(title);
        output = new FrameLayout(this);
        output.setBackgroundColor(Color.BLACK);
        LinearLayout.LayoutParams viewport = new LinearLayout.LayoutParams(-1, 0, 1);
        viewport.topMargin = dp(5);
        right.addView(output, viewport);
        status = text("Aguardando...", 13, LIGHT, true);
        status.setMinLines(2);
        status.setPadding(0, dp(4), 0, 0);
        right.addView(status);
        instructions = text("Observe se há imagem em movimento e som. Selecione o resultado abaixo.", 12, MUTED, false);
        right.addView(instructions);
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        right.addView(row, new LinearLayout.LayoutParams(-1, -2));
        String[] labels = {"Imagem e som OK", "Verde / sem vídeo", "Imagem sem áudio", "Outro erro"};
        String[] marks = {"OK", "VERDE/SEM VÍDEO", "SEM ÁUDIO", "OUTRO ERRO"};
        resultButtons = new Button[labels.length];
        for (int i=0; i<labels.length; i++) {
            final String mark = marks[i];
            Button b = button(labels[i]);
            b.setGravity(Gravity.CENTER);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, -2, 1);
            if (i>0) lp.leftMargin = dp(4);
            row.addView(b, lp);
            resultButtons[i] = b;
            b.setOnClickListener(v -> record(mark));
        }
        progress = text("", 11, MUTED, false);
        right.addView(progress);
        setContentView(root);
        refreshButtons();
    }

    private void refreshButtons() {
        int done = 0;
        for (int i=0; i<TESTS.length; i++) {
            String mark = results.getString("mark_"+i, "");
            if (!mark.isEmpty()) done++;
            testButtons[i].setText(TESTS[i] + (mark.isEmpty() ? "" : "\n" + mark));
            testButtons[i].setSelected(i == active);
        }
        progress.setText(done + "/" + TESTS.length + " testes registrados • resultados salvos apenas neste aparelho");
    }

    private void startTest(int index) {
        // Tokens prevent late decoder/WebView callbacks crossing between test cases.
        stopEngines();
        active = index;
        final int token = generation;
        title.setText((index + 1) + " de " + TESTS.length + "  •  " + TESTS[index]);
        state = "Inicializando motor";
        decoder = "";
        snapshot = "";
        firstFrame = false;
        startedAt = SystemClock.elapsedRealtime();
        if (index == 6) {
            instructions.setText("YouTube oficial incorporado. Caso apareça erro de embed ou bloqueio, marque Outro erro.");
        } else {
            instructions.setText("Deve aparecer um padrão colorido em movimento com tom baixo. Registre o que realmente vê e ouve.");
        }
        refreshButtons();
        try {
            switch (index) {
                case 0: startFramework(token); break;
                case 1: startMedia3(token, false, false); break;
                case 2: startMedia3(token, true, false); break;
                case 3: startMedia3(token, true, true); break;
                case 4: startWeb(token, false, false); break;
                case 5: startWeb(token, true, false); break;
                case 6: startWeb(token, false, true); break;
            }
        } catch (Exception e) {
            state = "Erro de inicialização: " + e.getClass().getSimpleName();
        }
        updateStatus();
    }

    private FrameLayout.LayoutParams fill() {
        return new FrameLayout.LayoutParams(-1, -1, Gravity.CENTER);
    }

    private void startFramework(int token) {
        SurfaceView surface = new SurfaceView(this);
        surface.getHolder().addCallback(new SurfaceHolder.Callback() {
            @Override public void surfaceCreated(SurfaceHolder holder) {
                if (generation != token || frameworkPlayer != null) return;
                try (AssetFileDescriptor fd = getResources().openRawResourceFd(R.raw.diagnostic)) {
                    MediaPlayer player = new MediaPlayer();
                    frameworkPlayer = player;
                    player.setDataSource(fd.getFileDescriptor(), fd.getStartOffset(), fd.getLength());
                    player.setSurface(holder.getSurface());
                    player.setLooping(true);
                    player.setVolume(.65f, .65f);
                    player.setOnPreparedListener(p -> {
                        if (generation != token || p != frameworkPlayer) return;
                        state = "PREPARED";
                        p.start();
                    });
                    player.setOnInfoListener((p, what, extra) -> {
                        if (generation == token && p == frameworkPlayer &&
                                what == MediaPlayer.MEDIA_INFO_VIDEO_RENDERING_START) {
                            firstFrame = true;
                            state = "VIDEO_RENDERING_START";
                        }
                        return false;
                    });
                    player.setOnErrorListener((p, what, extra) -> {
                        if (generation == token) state = "MediaPlayer erro " + what + "/" + extra;
                        return true;
                    });
                    state = "Preparando MP4 local";
                    player.prepareAsync();
                } catch (Exception e) {
                    state = "MediaPlayer exceção: " + e.getClass().getSimpleName();
                }
            }
            @Override public void surfaceChanged(SurfaceHolder h, int f, int w, int z) {}
            @Override public void surfaceDestroyed(SurfaceHolder h) {
                if (generation == token && frameworkPlayer != null) {
                    try { frameworkPlayer.setSurface(null); } catch (Exception ignored) {}
                }
            }
        });
        output.addView(surface, fill());
    }

    private void startMedia3(int token, boolean texture, boolean forceSoftware) {
        DefaultRenderersFactory renderers = new DefaultRenderersFactory(this).setEnableDecoderFallback(true);
        if (forceSoftware) {
            // Filter video decoders only; no fallback to hardware in this test.
            renderers.setMediaCodecSelector((mime, secure, tunneling) -> {
                List<androidx.media3.exoplayer.mediacodec.MediaCodecInfo> available =
                    MediaCodecSelector.DEFAULT.getDecoderInfos(mime, secure, tunneling);
                if (mime == null || !mime.startsWith("video/")) return available;
                List<androidx.media3.exoplayer.mediacodec.MediaCodecInfo> software = new ArrayList<>();
                for (androidx.media3.exoplayer.mediacodec.MediaCodecInfo codec : available) {
                    if (codec.softwareOnly) software.add(codec);
                }
                return software;
            });
        }
        ExoPlayer p = new ExoPlayer.Builder(this, renderers).build();
        media3Player = p;
        if (texture) {
            TextureView view = new TextureView(this);
            output.addView(view, fill());
            p.setVideoTextureView(view);
        } else {
            SurfaceView view = new SurfaceView(this);
            output.addView(view, fill());
            p.setVideoSurfaceView(view);
        }
        p.setRepeatMode(Player.REPEAT_MODE_ONE);
        p.setVolume(.65f);
        p.addAnalyticsListener(new AnalyticsListener() {
            @Override public void onVideoDecoderInitialized(EventTime eventTime, String name,
                    long initializedAtMs, long durationMs) {
                if (generation == token) decoder = name;
            }
        });
        p.addListener(new Player.Listener() {
            @Override public void onPlaybackStateChanged(int s) {
                if (token != generation || p != media3Player) return;
                state = s == Player.STATE_READY ? "READY" : s == Player.STATE_BUFFERING ? "BUFFERING"
                    : s == Player.STATE_ENDED ? "ENDED" : "IDLE";
            }
            @Override public void onRenderedFirstFrame() {
                if (generation != token) return;
                firstFrame = true;
            }
            @Override public void onPlayerError(PlaybackException error) {
                if (generation != token) return;
                state = "Media3 " + error.getErrorCodeName() + " (" + error.errorCode + ")";
            }
        });
        Uri uri = Uri.parse("android.resource://" + getPackageName() + "/" + R.raw.diagnostic);
        p.setMediaItem(MediaItem.fromUri(uri));
        p.prepare();
        p.play();
    }

    private byte[] loadSample() throws Exception {
        if (sample != null) return sample;
        try (InputStream in = getResources().openRawResource(R.raw.diagnostic);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[32768]; int n;
            while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
            sample = out.toByteArray();
            return sample;
        }
    }

    private void startWeb(int token, boolean effects, boolean youtube) throws Exception {
        byte[] bytes = youtube ? null : loadSample();
        WebView w = new WebView(this);
        web = w;
        w.setBackgroundColor(Color.BLACK);
        WebSettings settings = w.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setLoadWithOverviewMode(true);
        w.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                if (bytes != null && "diag.pontoview.invalid".equals(req.getUrl().getHost())
                        && "/sample.mp4".equals(req.getUrl().getPath())) {
                    return serveMp4(req, bytes);
                }
                return super.shouldInterceptRequest(view, req);
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return request.isForMainFrame();
            }
        });
        output.addView(w, fill());
        if (youtube) {
            w.loadDataWithBaseURL("https://tv.pontoview.com.br/", youtubeHtml(), "text/html", "UTF-8", null);
        } else {
            w.loadDataWithBaseURL("https://diag.pontoview.invalid/", mp4Html(effects), "text/html", "UTF-8", null);
        }
        state = "WebView iniciado";
    }

    private WebResourceResponse serveMp4(WebResourceRequest req, byte[] bytes) {
        Map<String,String> headers = new HashMap<>();
        headers.put("Accept-Ranges", "bytes");
        headers.put("Cache-Control", "no-store");
        String value = null;
        for (Map.Entry<String,String> entry : req.getRequestHeaders().entrySet()) {
            if ("Range".equalsIgnoreCase(entry.getKey())) value = entry.getValue();
        }
        int start = 0, end = bytes.length - 1;
        boolean partial = false;
        try {
            if (value != null && value.startsWith("bytes=")) {
                String[] range = value.substring(6).split("-", -1);
                if (range.length != 2) throw new IllegalArgumentException();
                if (range[0].isEmpty()) {
                    int suffix = Integer.parseInt(range[1]);
                    if (suffix <= 0) throw new IllegalArgumentException();
                    start = Math.max(0, bytes.length - suffix);
                } else {
                    start = Integer.parseInt(range[0]);
                    if (!range[1].isEmpty()) end = Math.min(end, Integer.parseInt(range[1]));
                }
                partial = true;
            }
            if (start < 0 || start >= bytes.length || end < start) throw new IllegalArgumentException();
        } catch (Exception e) {
            headers.put("Content-Range", "bytes */" + bytes.length);
            return new WebResourceResponse("video/mp4", null, 416, "Range Not Satisfiable", headers,
                    new ByteArrayInputStream(new byte[0]));
        }
        int len = end - start + 1;
        headers.put("Content-Length", Integer.toString(len));
        if (partial) headers.put("Content-Range", "bytes " + start + "-" + end + "/" + bytes.length);
        ByteArrayInputStream body = "HEAD".equalsIgnoreCase(req.getMethod())
            ? new ByteArrayInputStream(new byte[0]) : new ByteArrayInputStream(bytes, start, len);
        return new WebResourceResponse("video/mp4", null, partial ? 206 : 200,
            partial ? "Partial Content" : "OK", headers, body);
    }

    private String mp4Html(boolean effects) {
        String css = effects
          ? ".canvas{position:fixed;left:50%;top:50%;width:100%;height:100%;transform:translate(-50%,-50%)}.stage{width:100%;height:100%;animation:fade .56s both;will-change:opacity,transform}@keyframes fade{from{opacity:0;transform:scale(1.006)}to{opacity:1;transform:scale(1)}}"
          : ".canvas,.stage{position:relative;width:100%;height:100%}";
        return "<!doctype html><html><head><meta name='viewport' content='width=device-width,initial-scale=1'><style>"
            + "html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#000}video{display:block;width:100%;height:100%;object-fit:contain;background:#000}"
            + css + "</style></head><body><div class='canvas'><div class='stage'><video id='v' src='/sample.mp4' autoplay loop playsinline controls preload='auto'></video></div></div>"
            + "<script>var v=document.getElementById('v');var err='';v.volume=.65;v.play().catch(function(e){err=e.name});"
            + "window.diag=function(){var q=v.getVideoPlaybackQuality?v.getVideoPlaybackQuality():null;return JSON.stringify({status:'ready '+v.readyState+(v.paused?' pausado':' tocando'),pos:v.currentTime,frame:q?q.totalVideoFrames:-1,error:v.error?v.error.code:err})};</script></body></html>";
    }

    private String youtubeHtml() {
        return "<!doctype html><html><head><meta name='viewport' content='width=device-width,initial-scale=1'><style>html,body,#yt{margin:0;width:100%;height:100%;background:#000;overflow:hidden}</style></head><body><div id='yt'></div>"
            + "<script>var p=null,s='carregando API',err='';function onYouTubeIframeAPIReady(){p=new YT.Player('yt',{width:'100%',height:'100%',videoId:'M7lc1UVf-VE',playerVars:{autoplay:1,playsinline:1,controls:1,origin:'https://tv.pontoview.com.br'},events:{onReady:function(e){s='READY';e.target.playVideo()},onStateChange:function(e){s='YouTube state '+e.data},onError:function(e){err='YouTube '+e.data},onAutoplayBlocked:function(){err='autoplay bloqueado'}}})}"
            + "window.diag=function(){var t=0;try{if(p&&p.getCurrentTime)t=p.getCurrentTime()}catch(e){}return JSON.stringify({status:s,pos:t,frame:-1,error:err})};</script><script src='https://www.youtube.com/iframe_api'></script></body></html>";
    }

    private void updateStatus() {
        if (active < 0) return;
        long age = (SystemClock.elapsedRealtime() - startedAt) / 1000L;
        if (web != null) {
            final WebView w = web;
            final int token = generation;
            w.evaluateJavascript("(function(){return window.diag?window.diag():null})()", result -> {
                if (generation != token || web != w || result == null || "null".equals(result)) return;
                try {
                    Object raw = new JSONTokener(result).nextValue();
                    if (!(raw instanceof String)) return;
                    JSONObject j = new JSONObject((String) raw);
                    int frames = j.optInt("frame", -1);
                    double pos = j.optDouble("pos", 0d);
                    String error = j.optString("error", "");
                    snapshot = j.optString("status", "") + " | t=" + String.format(Locale.US, "%.1fs", pos)
                        + " | quadros=" + (frames < 0 ? "n/d" : frames)
                        + (error.isEmpty() ? "" : " | erro=" + error);
                    status.setText(snapshot);
                } catch (Exception ignored) {}
            });
            if (snapshot.isEmpty()) status.setText(state + " • " + age + "s");
            return;
        }
        long position = -1L;
        try {
            if (frameworkPlayer != null) position = frameworkPlayer.getCurrentPosition();
            if (media3Player != null) position = media3Player.getCurrentPosition();
        } catch (Exception ignored) {}
        snapshot = state + " | primeiro quadro=" + (firstFrame ? "SIM" : "NÃO")
            + " | t=" + (position < 0 ? "n/d" : String.format(Locale.US, "%.1fs", position / 1000d))
            + (decoder.isEmpty() ? "" : "\nCodec: " + decoder);
        if (!firstFrame && age >= 10) snapshot += " | sem quadro após " + age + "s";
        status.setText(snapshot);
    }

    private void record(String mark) {
        if (active < 0) return;
        results.edit().putString("mark_"+active, mark)
            .putString("status_"+active, snapshot.isEmpty() ? status.getText().toString() : snapshot).apply();
        int next = active + 1;
        refreshButtons();
        if (next < TESTS.length) {
            startTest(next);
            testButtons[next].requestFocus();
        } else {
            showSummary();
        }
    }

    private void showSummary() {
        String version = "n/d";
        if (Build.VERSION.SDK_INT >= 26) {
            android.content.pm.PackageInfo info = WebView.getCurrentWebViewPackage();
            if (info != null) version = info.versionName;
        }
        StringBuilder s = new StringBuilder()
            .append(Build.MANUFACTURER).append(" ").append(Build.MODEL)
            .append("\nAndroid ").append(Build.VERSION.RELEASE).append(" (API ").append(Build.VERSION.SDK_INT)
            .append(")\nWebView ").append(version).append("\n\n");
        for (int i=0; i<TESTS.length; i++) {
            s.append(i+1).append(". ").append(TESTS[i]).append(": ")
                .append(results.getString("mark_"+i, "não registrado")).append("\n");
            String info = results.getString("status_"+i, "");
            if (!info.isEmpty()) s.append(info.replace("\n", " ")).append("\n");
        }
        stopEngines();
        int previous = active;
        active = -1;
        title.setText("Resumo de diagnóstico");
        status.setText("Teste encerrado. Escolha um motor para testar novamente.");
        refreshButtons();
        ScrollView summaryScroll = new ScrollView(this);
        TextView summaryText = text(s.toString(), 12.5f, LIGHT, false);
        summaryText.setPadding(dp(18), dp(6), dp(18), dp(6));
        summaryScroll.addView(summaryText);
        new AlertDialog.Builder(this).setTitle("Resultados • fotografe esta tela")
            .setView(summaryScroll).setPositiveButton("Fechar", (d,which) -> {
                if (previous >= 0) startTest(previous);
            }).show();
    }

    private void stopEngines() {
        ++generation;
        if (frameworkPlayer != null) {
            MediaPlayer p = frameworkPlayer;
            frameworkPlayer = null;
            try { p.setOnPreparedListener(null); p.setOnInfoListener(null); p.setOnErrorListener(null); p.release(); } catch (Exception ignored) {}
        }
        if (media3Player != null) {
            ExoPlayer p = media3Player;
            media3Player = null;
            try { p.clearVideoSurface(); } catch (Exception ignored) {}
            try { p.release(); } catch (Exception ignored) {}
        }
        if (web != null) {
            WebView w = web;
            web = null;
            try { w.stopLoading(); w.loadUrl("about:blank"); output.removeView(w); w.destroy(); } catch (Exception ignored) {}
        }
        if (output != null) output.removeAllViews();
    }

    @Override protected void onResume() {
        super.onResume();
        immersive();
        if (paused && active >= 0) startTest(active);
        paused = false;
        handler.removeCallbacks(ticker);
        handler.post(ticker);
    }
    @Override protected void onPause() {
        paused = true;
        handler.removeCallbacks(ticker);
        stopEngines();
        super.onPause();
    }
    @Override protected void onDestroy() {
        handler.removeCallbacks(ticker);
        stopEngines();
        super.onDestroy();
    }
}
