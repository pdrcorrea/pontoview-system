package com.pontoview.telas;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.SurfaceView;
import android.view.TextureView;
import android.app.ActivityManager;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.widget.FrameLayout;
import android.widget.ImageView;

import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.database.StandaloneDatabaseProvider;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.cache.CacheDataSource;
import androidx.media3.datasource.cache.CacheWriter;
import androidx.media3.datasource.cache.ContentMetadata;
import androidx.media3.datasource.cache.LeastRecentlyUsedCacheEvictor;
import androidx.media3.datasource.cache.SimpleCache;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.AspectRatioFrameLayout;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.FileInputStream;
import java.io.FilterInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@UnstableApi
public class NativeMediaBridge {
    private static final String TAG = "PontoViewNative";
    private static final long VIDEO_CACHE_BYTES = 1792L * 1024L * 1024L;
    private static final long IMAGE_CACHE_BYTES = 256L * 1024L * 1024L;
    private static final long MAX_IMAGE_DOWNLOAD_BYTES = 80L * 1024L * 1024L;
    private static final String FUNCTIONS_URL = "https://fpdojntvnhiszagczfqr.supabase.co/functions/v1";
    private static final String PUBLISHABLE_KEY = "sb_publishable_hd9GQaTeJ18o3pwMIZevJQ_EgVIOVOp";

    private final Activity activity;
    private final WebView webView;
    private final FrameLayout nativeLayer;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final String sessionToken = UUID.randomUUID().toString();
    private volatile long lastRuntimePulseAtMs = SystemClock.elapsedRealtime();
    private volatile long lastVideoProgressAtMs = SystemClock.elapsedRealtime();
    private volatile String watchdogMediaId = "";
    private volatile double watchdogVideoPosition = -1d;
    private volatile boolean watchdogVideoActive = false;
    private final ExecutorService imageExecutor = Executors.newFixedThreadPool(2);
    private final ExecutorService preloadExecutor = Executors.newSingleThreadExecutor();
    private volatile String requestedPlaybackId = "";
    private volatile String requestedImageId = "";
    private volatile boolean released;
    private long renderAttempt;
    private volatile String lastDiagnosticState = "idle";
    private volatile long lastDiagnosticAt = SystemClock.elapsedRealtime();
    private final Set<String> preloadingVideos = ConcurrentHashMap.newKeySet();
    private final Set<String> preloadingImages = ConcurrentHashMap.newKeySet();

    private final File imageCacheDir;
    private final File imageTempDir;
    private final File videoLibraryDir;
    private final File videoTempDir;
    private final SimpleCache videoCache;
    private final CacheDataSource.Factory cacheDataSourceFactory;

    private ExoPlayer player;
    private AspectRatioFrameLayout videoFrame;
    private SurfaceView surfaceView;
    private TextureView textureView;
    private ImageView imageView;
    private final Handler videoWatchdog = new Handler(Looper.getMainLooper());
    private Runnable firstFrameTimeout;
    private Runnable playbackProgressWatchdog;
    private View decoderCover;
    private boolean firstFrameRendered;
    private String activeVideoId;
    private String activeImageId;

    public NativeMediaBridge(Activity activity, WebView webView, FrameLayout nativeLayer) {
        this.activity = activity;
        this.webView = webView;
        this.nativeLayer = nativeLayer;

        imageCacheDir = new File(activity.getFilesDir(), "pv-image-library");
        imageTempDir = new File(activity.getCacheDir(), "pv-image-temp");
        videoLibraryDir = new File(activity.getFilesDir(), "pv-video-library-files");
        videoTempDir = new File(activity.getCacheDir(), "pv-video-temp");
        imageCacheDir.mkdirs();
        imageTempDir.mkdirs();
        videoLibraryDir.mkdirs();
        videoTempDir.mkdirs();

        StandaloneDatabaseProvider databaseProvider = new StandaloneDatabaseProvider(activity);
        videoCache = new SimpleCache(
                new File(activity.getFilesDir(), "pv-video-library"),
                new LeastRecentlyUsedCacheEvictor(VIDEO_CACHE_BYTES),
                databaseProvider
        );

        DefaultHttpDataSource.Factory upstream = new DefaultHttpDataSource.Factory()
                .setUserAgent("PontoViewTV/2.0.0-beta10")
                .setConnectTimeoutMs(15000)
                .setReadTimeoutMs(60000)
                .setAllowCrossProtocolRedirects(false);

        cacheDataSourceFactory = new CacheDataSource.Factory()
                .setCache(videoCache)
                .setUpstreamDataSourceFactory(upstream)
                .setFlags(CacheDataSource.FLAG_BLOCK_ON_CACHE | CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR);
    }

    public String getSessionToken() {
        return sessionToken;
    }

    @JavascriptInterface
    public String getVersion() {
        // Compatibility protocol recognized by the deployed frontend. Actual APK: 4.2.0-renderlab.
        return "4.0.0-lab1";
    }

    @JavascriptInterface
    public void setAutoStart(String session, boolean enabled) {
        if (!validSession(session)) return;
        SharedPreferences prefs = activity.getSharedPreferences("pontoview_player", Context.MODE_PRIVATE);
        prefs.edit().putBoolean("auto_start", enabled).apply();
    }

    @JavascriptInterface
    public void runtimePulse(String session) {
        if (!validSession(session)) return;
        lastRuntimePulseAtMs = SystemClock.elapsedRealtime();
    }

    @JavascriptInterface
    public void videoPulse(String session, String mediaId, double positionSeconds, boolean active) {
        if (!validSession(session)) return;
        long now = SystemClock.elapsedRealtime();
        lastRuntimePulseAtMs = now;

        if (!active || empty(mediaId)) {
            watchdogVideoActive = false;
            watchdogMediaId = "";
            watchdogVideoPosition = -1d;
            lastVideoProgressAtMs = now;
            return;
        }

        boolean changedMedia = !mediaId.equals(watchdogMediaId);
        boolean restarted = !changedMedia && watchdogVideoPosition > 2d && positionSeconds + 1d < watchdogVideoPosition;
        boolean progressed = positionSeconds > watchdogVideoPosition + 0.12d;

        watchdogVideoActive = true;
        if (changedMedia || restarted || progressed) {
            watchdogMediaId = mediaId;
            watchdogVideoPosition = positionSeconds;
            lastVideoProgressAtMs = now;
        }
    }

    @JavascriptInterface
    public void clearVideoPulse(String session) {
        if (!validSession(session)) return;
        resetVideoWatchdog();
    }

    String watchdogReason() {
        long now = SystemClock.elapsedRealtime();
        if (now - lastRuntimePulseAtMs > 55_000L) return "runtime_stalled";
        if (watchdogVideoActive && now - lastVideoProgressAtMs > 45_000L) return "video_stalled";
        return null;
    }

    void resetVideoWatchdog() {
        watchdogVideoActive = false;
        watchdogMediaId = "";
        watchdogVideoPosition = -1d;
        lastVideoProgressAtMs = SystemClock.elapsedRealtime();
    }


    @JavascriptInterface
    public void syncManifest(String session, String screenId, String token, String manifestJson) {
        if (!validSession(session) || empty(screenId) || empty(token) || empty(manifestJson)) return;
        preloadExecutor.execute(() -> {
            try {
                JSONObject manifest = new JSONObject(manifestJson);
                JSONObject settings = manifest.optJSONObject("settings");
                if (settings != null) {
                    activity.getSharedPreferences("pontoview_player", Context.MODE_PRIVATE).edit()
                            .putBoolean("auto_start", settings.optBoolean("auto_start", true)).apply();
                }
                JSONArray items = manifest.optJSONArray("items");
                if (items == null) return;
                for (int i = 0; i < items.length(); i++) {
                    if (released || Thread.currentThread().isInterrupted()) return;
                    JSONObject row = items.optJSONObject(i);
                    JSONObject media = row != null ? row.optJSONObject("media") : null;
                    if (media == null) continue;
                    String mediaId = media.optString("id", "");
                    String type = media.optString("type", "");
                    if (empty(mediaId) || (!"drive_video".equals(type) && !"drive_image".equals(type))) continue;
                    String revision = media.optString("driveChecksum", "");
                    if (empty(revision) || "null".equalsIgnoreCase(revision)) {
                        revision = media.optString("driveModifiedTime", "");
                    }
                    if (empty(revision) || "null".equalsIgnoreCase(revision)) revision = "latest";
                    String cacheKey = screenId + ":" + mediaId + ":" + revision;
                    // Video data is fetched on demand with Media3's bounded disk cache.
                    // Avoid eagerly downloading every Drive video (and competing for bandwidth).
                    if ("drive_video".equals(type)) continue;
                    if (hasCachedImage(session, cacheKey)) continue;
                    String streamUrl = requestDriveTicket(screenId, token, mediaId);
                    if (empty(streamUrl)) continue;
                    ensureOptimizedImage(streamUrl, cacheKey, Math.max(1280, Math.max(webView.getWidth(), webView.getHeight())));
                }
            } catch (Exception e) {
                Log.w(TAG, "Manifest sync failed", e);
            }
        });
    }

    private String requestDriveTicket(String screenId, String token, String mediaId) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(FUNCTIONS_URL + "/drive-media").openConnection();
        c.setRequestMethod("POST");
        c.setDoOutput(true);
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setRequestProperty("Content-Type", "application/json");
        c.setRequestProperty("apikey", PUBLISHABLE_KEY);
        c.setRequestProperty("x-screen-id", screenId);
        c.setRequestProperty("x-screen-token", token);
        c.setRequestProperty("User-Agent", "PontoViewTV/2.0.0-beta10");
        byte[] body = new JSONObject().put("mediaId", mediaId).put("action", "ticket")
                .toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
        try (java.io.OutputStream out = c.getOutputStream()) { out.write(body); }
        int status = c.getResponseCode();
        if (status < 200 || status >= 300) {
            c.disconnect();
            throw new IllegalStateException("ticket_http_" + status);
        }
        StringBuilder txt = new StringBuilder();
        try (java.io.BufferedReader r = new java.io.BufferedReader(
                new java.io.InputStreamReader(c.getInputStream(), java.nio.charset.StandardCharsets.UTF_8))) {
            String line;
            while ((line = r.readLine()) != null) txt.append(line);
        } finally {
            c.disconnect();
        }
        return new JSONObject(txt.toString()).optString("streamUrl", "");
    }

    private void cacheVideoFully(String streamUrl, String cacheKey) throws Exception {
        File destination = videoFile(cacheKey);
        if (destination.exists() && destination.length() > 0) {
            destination.setLastModified(System.currentTimeMillis());
            return;
        }

        Object lock = ("video:" + cacheKey).intern();
        synchronized (lock) {
            if (destination.exists() && destination.length() > 0) {
                destination.setLastModified(System.currentTimeMillis());
                return;
            }

            File staged = File.createTempFile("pv-video-", ".part", videoTempDir);
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(streamUrl).openConnection();
                connection.setInstanceFollowRedirects(true);
                connection.setConnectTimeout(20000);
                connection.setReadTimeout(120000);
                connection.setRequestProperty("User-Agent", "PontoViewTV/2.0.0-beta10");
                connection.connect();

                int status = connection.getResponseCode();
                if (status < 200 || status >= 300) throw new IllegalStateException("video_http_" + status);

                long declared = connection.getContentLengthLong();
                if (declared > VIDEO_CACHE_BYTES) throw new IllegalStateException("video_too_large");

                long total = 0;
                byte[] buffer = new byte[256 * 1024];
                try (InputStream input = new BufferedInputStream(connection.getInputStream());
                     FileOutputStream output = new FileOutputStream(staged)) {
                    int read;
                    while ((read = input.read(buffer)) != -1) {
                        total += read;
                        if (total > VIDEO_CACHE_BYTES) throw new IllegalStateException("video_too_large");
                        output.write(buffer, 0, read);
                    }
                    output.getFD().sync();
                }

                if (total <= 0) throw new IllegalStateException("video_empty");

                trimVideoLibrary(Math.max(0L, total));
                if (!staged.renameTo(destination)) copyFile(staged, destination);
                if (destination.length() != total) throw new IllegalStateException("video_copy_incomplete");
                destination.setLastModified(System.currentTimeMillis());
                trimVideoLibrary(0L);
            } finally {
                if (connection != null) connection.disconnect();
                staged.delete();
            }
        }
    }

    @JavascriptInterface
    public boolean hasCachedVideo(String session, String cacheKey) {
        if (!validSession(session) || empty(cacheKey)) return false;
        File file = videoFile(cacheKey);
        if (file.exists() && file.length() > 0) {
            file.setLastModified(System.currentTimeMillis());
            return true;
        }
        return hasCompleteSpanCache(cacheKey);
    }

    private boolean hasCompleteSpanCache(String cacheKey) {
        if (released) return false;
        try {
            long length = ContentMetadata.getContentLength(videoCache.getContentMetadata(cacheKey));
            return length > 0 && videoCache.isCached(cacheKey, 0, length);
        } catch (Exception ignored) {
            return false;
        }
    }

    @JavascriptInterface
    public String getLocalVideoUrl(String session, String cacheKey) {
        if (!validSession(session) || empty(cacheKey)) return "";
        File file = videoFile(cacheKey);
        if (!file.exists() || file.length() <= 0) return "";
        file.setLastModified(System.currentTimeMillis());
        return "https://local.pontoview.invalid/video/" + sha256(cacheKey) + ".mp4";
    }

    WebResourceResponse serveLocalVideo(WebResourceRequest request) {
        if (request == null || request.getUrl() == null) return null;
        Uri uri = request.getUrl();
        if (!"local.pontoview.invalid".equalsIgnoreCase(uri.getHost())) return null;
        String path = uri.getPath();
        if (path == null || !path.matches("^/video/[a-f0-9]{64}\\.mp4$")) {
            return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                    java.util.Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
        }

        String hash = path.substring("/video/".length(), path.length() - ".mp4".length());
        File file = new File(videoLibraryDir, hash + ".media");
        if (!file.exists() || file.length() <= 0) {
            return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                    java.util.Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
        }

        try {
            long total = file.length();
            String range = null;
            for (Map.Entry<String, String> entry : request.getRequestHeaders().entrySet()) {
                if ("range".equalsIgnoreCase(entry.getKey())) {
                    range = entry.getValue();
                    break;
                }
            }

            long start = 0;
            long end = total - 1;
            boolean partial = false;

            if (range != null && range.startsWith("bytes=")) {
                String spec = range.substring(6).trim();
                int dash = spec.indexOf('-');
                if (dash >= 0) {
                    String startText = spec.substring(0, dash).trim();
                    String endText = spec.substring(dash + 1).trim();
                    if (!startText.isEmpty()) start = Long.parseLong(startText);
                    if (!endText.isEmpty()) end = Math.min(total - 1, Long.parseLong(endText));
                    partial = true;
                }
            }

            if (start < 0 || start >= total || end < start) {
                Map<String, String> headers = new HashMap<>();
                headers.put("Content-Range", "bytes */" + total);
                headers.put("Accept-Ranges", "bytes");
                return new WebResourceResponse("video/mp4", null, 416, "Range Not Satisfiable",
                        headers, new ByteArrayInputStream(new byte[0]));
            }

            long length = end - start + 1;
            FileInputStream raw = new FileInputStream(file);
            long skipped = 0;
            while (skipped < start) {
                long step = raw.skip(start - skipped);
                if (step <= 0) {
                    raw.close();
                    throw new java.io.IOException("seek_failed");
                }
                skipped += step;
            }

            InputStream stream = new LimitedInputStream(raw, length);
            Map<String, String> headers = new HashMap<>();
            headers.put("Accept-Ranges", "bytes");
            headers.put("Content-Type", "video/mp4");
            headers.put("Content-Length", String.valueOf(length));
            headers.put("Cache-Control", "private, max-age=31536000, immutable");
            headers.put("Access-Control-Allow-Origin", "*");
            if (partial) headers.put("Content-Range", "bytes " + start + "-" + end + "/" + total);

            file.setLastModified(System.currentTimeMillis());
            return new WebResourceResponse(
                    "video/mp4",
                    null,
                    partial ? 206 : 200,
                    partial ? "Partial Content" : "OK",
                    headers,
                    "HEAD".equalsIgnoreCase(request.getMethod()) ? new ByteArrayInputStream(new byte[0]) : stream
            );
        } catch (Exception error) {
            Log.w(TAG, "Local video response failed", error);
            return new WebResourceResponse("text/plain", "UTF-8", 500, "Local Media Error",
                    java.util.Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
        }
    }

    private static final class LimitedInputStream extends FilterInputStream {
        private long remaining;

        LimitedInputStream(InputStream input, long remaining) {
            super(input);
            this.remaining = remaining;
        }

        @Override
        public int read() throws java.io.IOException {
            if (remaining <= 0) return -1;
            int value = super.read();
            if (value >= 0) remaining--;
            return value;
        }

        @Override
        public int read(byte[] buffer, int offset, int length) throws java.io.IOException {
            if (remaining <= 0) return -1;
            int allowed = (int) Math.min(length, remaining);
            int read = super.read(buffer, offset, allowed);
            if (read > 0) remaining -= read;
            return read;
        }

        @Override
        public long skip(long amount) throws java.io.IOException {
            long skipped = super.skip(Math.min(amount, remaining));
            remaining -= skipped;
            return skipped;
        }
    }

    @JavascriptInterface
    public boolean hasCachedImage(String session, String cacheKey) {
        if (!validSession(session) || empty(cacheKey)) return false;
        File file = optimizedImageFile(cacheKey);
        if (file.exists() && file.length() > 0) {
            file.setLastModified(System.currentTimeMillis());
            return true;
        }
        return false;
    }

    @JavascriptInterface
    public String getCacheStatus(String session) {
        if (!validSession(session)) return "{}";
        try {
            JSONObject json = new JSONObject();
            json.put("version", getVersion());
            json.put("videoBytes", directoryBytes(videoLibraryDir) + videoCache.getCacheSpace());
            json.put("videoLimitBytes", VIDEO_CACHE_BYTES);
            json.put("imageBytes", directoryBytes(imageCacheDir));
            json.put("imageLimitBytes", IMAGE_CACHE_BYTES);
            return json.toString();
        } catch (Exception ignored) {
            return "{}";
        }
    }

    @JavascriptInterface
    public void preloadVideo(String session, String streamUrl, String cacheKey) {
        if (!validSession(session) || !validHttpsUrl(streamUrl) || empty(cacheKey)) return;
        if (hasCachedVideo(session, cacheKey) || !preloadingVideos.add(cacheKey)) return;
        preloadExecutor.execute(() -> {
            try {
                if (released) return;
                // Only prefetch an initial 1 MiB; actual playback fills the same disk cache.
                // The shared key and blocking flag avoid concurrent duplicate range reads.
                DataSpec spec = new DataSpec.Builder().setUri(Uri.parse(streamUrl))
                        .setKey(cacheKey).setLength(1024L * 1024L).build();
                new CacheWriter(cacheDataSourceFactory.createDataSource(), spec, null, null).cache();
            } catch (Exception error) {
                Log.w(TAG, "Video prefetch incomplete", error);
            } finally {
                preloadingVideos.remove(cacheKey);
            }
        });
    }

    @JavascriptInterface
    public void preloadImage(String session, String streamUrl, String cacheKey) {
        if (!validSession(session) || !validHttpsUrl(streamUrl) || empty(cacheKey)) return;
        if (hasCachedImage(session, cacheKey) || !preloadingImages.add(cacheKey)) return;
        imageExecutor.execute(() -> {
            try {
                int target = Math.max(webView.getWidth(), webView.getHeight());
                ensureOptimizedImage(streamUrl, cacheKey, Math.max(1280, target));
            } catch (Exception error) {
                Log.w(TAG, "Image preload failed", error);
            } finally {
                preloadingImages.remove(cacheKey);
            }
        });
    }


    @JavascriptInterface
    public void playVideo(
            String session, String streamUrl, String cacheKey, String playbackId,
            double x, double y, double width, double height, double rotation,
            double viewportWidth, double viewportHeight, boolean muted, double volume
    ) {
        if (!validSession(session) || empty(cacheKey) || empty(playbackId)) return;
        requestedPlaybackId = playbackId;
        requestedImageId = "";
        File file = videoFile(cacheKey);
        boolean local = file.exists() && file.length() > 0;
        boolean cached = !local && hasCompleteSpanCache(cacheKey);
        if (!local && !cached && !validHttpsUrl(streamUrl)) {
            sendError(playbackId, "native_video_stream_url_missing");
            return;
        }
        if (local) file.setLastModified(System.currentTimeMillis());
        // Cache-only playback must never try to fetch its synthetic URL from the internet.
        Uri uri = local ? Uri.fromFile(file) : validHttpsUrl(streamUrl)
                ? Uri.parse(streamUrl) : Uri.parse("https://local.pontoview.invalid/native/" + sha256(cacheKey));
        boolean cacheOnly = cached && !validHttpsUrl(streamUrl);
        boolean preferredTexture = activity.getSharedPreferences("render_lab", Context.MODE_PRIVATE)
                .getBoolean("texture_surface", false);
        startMedia3(uri, cacheKey, local, cacheOnly, playbackId, x, y, width, height, rotation,
                viewportWidth, viewportHeight, muted, volume, preferredTexture, false);
    }

    private void startMedia3(
            Uri uri, String cacheKey, boolean local, boolean cacheOnly, String playbackId,
            double x, double y, double width, double height, double rotation,
            double viewportWidth, double viewportHeight, boolean muted, double volume,
            boolean useTexture, boolean retried
    ) {
        main.post(() -> {
            if (released || !playbackId.equals(requestedPlaybackId)) return;
            stopVideoInternal();
            stopImageInternal();
            activeVideoId = playbackId;
            final long attempt = ++renderAttempt;
            firstFrameRendered = false;
            sendDiagnostics(playbackId, useTexture ? "media3_texture_start" : "media3_surface_start", 0, 0);

            videoFrame = new AspectRatioFrameLayout(activity);
            videoFrame.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT);
            videoFrame.setBackgroundColor(Color.BLACK);
            FrameLayout.LayoutParams fill = new FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT);
            // SurfaceView is the efficient TV-first route. TextureView is an alternate composition
            // path for devices with a faulty hardware overlay or with rotated output.
            if (useTexture) {
                textureView = new TextureView(activity);
                videoFrame.addView(textureView, fill);
            } else {
                surfaceView = new SurfaceView(activity);
                videoFrame.addView(surfaceView, fill);
            }
            decoderCover = new View(activity);
            decoderCover.setBackgroundColor(Color.BLACK);
            videoFrame.addView(decoderCover, new FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
            nativeLayer.addView(videoFrame);
            applyBounds(videoFrame, x, y, width, height, rotation, viewportWidth, viewportHeight);
            nativeLayer.setVisibility(View.VISIBLE);

            DefaultRenderersFactory renderers = new DefaultRenderersFactory(activity)
                    .setEnableDecoderFallback(true);
            androidx.media3.datasource.DataSource.Factory datasource = local
                    ? new DefaultDataSource.Factory(activity)
                    : cacheOnly ? new CacheDataSource.Factory().setCache(videoCache)
                            .setFlags(CacheDataSource.FLAG_BLOCK_ON_CACHE)
                    : cacheDataSourceFactory;

            java.util.function.Consumer<String> failure = detail -> main.post(() -> {
                if (released || attempt != renderAttempt || !playbackId.equals(activeVideoId) || !playbackId.equals(requestedPlaybackId)) return;
                sendDiagnostics(playbackId, detail, 0, 0);
                stopVideoInternal();
                if (!retried && !detail.equals("media3_stalled")) {
                    startMedia3(uri, cacheKey, local, cacheOnly, playbackId, x, y, width, height, rotation,
                            viewportWidth, viewportHeight, muted, volume, !useTexture, true);
                } else {
                    requestedPlaybackId = "";
                    sendError(playbackId, detail);
                }
            });
            try {
                final ExoPlayer instance = new ExoPlayer.Builder(activity, renderers)
                        .setMediaSourceFactory(new DefaultMediaSourceFactory(datasource)).build();
                player = instance;
                if (useTexture) instance.setVideoTextureView(textureView);
                else instance.setVideoSurfaceView(surfaceView);
                instance.setVolume(muted ? 0f : clampVolume(volume));
                instance.addListener(new Player.Listener() {
                    @Override public void onPlaybackStateChanged(int state) {
                        if (instance != player || !playbackId.equals(activeVideoId)) return;
                        if (state == Player.STATE_READY) sendDiagnostics(playbackId, "media3_ready", 0, 0);
                        else if (state == Player.STATE_ENDED) {
                            requestedPlaybackId = "";
                            stopVideoInternal();
                            sendEnded(playbackId);
                        }
                    }

                    @Override public void onRenderedFirstFrame() {
                        if (instance != player || !playbackId.equals(activeVideoId)) return;
                        firstFrameRendered = true;
                        if (firstFrameTimeout != null) videoWatchdog.removeCallbacks(firstFrameTimeout);
                        if (decoderCover != null) decoderCover.setVisibility(View.GONE);
                        sendDiagnostics(playbackId, useTexture ? "media3_first_frame_texture" : "media3_first_frame_surface", 0, 0);
                    }

                    @Override public void onPlayerError(PlaybackException error) {
                        if (instance != player || !playbackId.equals(activeVideoId)) return;
                        Log.w(TAG, "Media3 playback error code " + error.errorCode);
                        failure.accept("media3_error_" + error.errorCode);
                    }

                    @Override public void onVideoSizeChanged(VideoSize size) {
                        if (instance != player || !playbackId.equals(activeVideoId)) return;
                        if (size.height > 0 && videoFrame != null) {
                            videoFrame.setAspectRatio((size.width * size.pixelWidthHeightRatio) / size.height);
                        }
                        sendDiagnostics(playbackId, "media3_video_size", size.width, size.height);
                    }
                });
                MediaItem.Builder item = new MediaItem.Builder().setUri(uri);
                if (!local) item.setCustomCacheKey(cacheKey);
                instance.setMediaItem(item.build());
                instance.prepare();
                instance.play();

                firstFrameTimeout = () -> {
                    if (instance != player || firstFrameRendered) return;
                    failure.accept("media3_no_first_frame");
                };
                videoWatchdog.postDelayed(firstFrameTimeout, 10_000L);

                // No unbounded buffering/stalled playback. READY without a first frame is not enough.
                final long[] lastProgress = {SystemClock.elapsedRealtime()};
                final long[] lastPosition = {-1L};
                playbackProgressWatchdog = new Runnable() {
                    @Override public void run() {
                        if (instance != player || !playbackId.equals(activeVideoId)) return;
                        long now = SystemClock.elapsedRealtime();
                        long position = instance.getCurrentPosition();
                        if (firstFrameRendered && position > lastPosition[0] + 120L) {
                            lastPosition[0] = position;
                            lastProgress[0] = now;
                        }
                        if (now - lastProgress[0] > 22_000L) {
                            failure.accept("media3_stalled");
                            return;
                        }
                        videoWatchdog.postDelayed(this, 2000L);
                    }
                };
                videoWatchdog.postDelayed(playbackProgressWatchdog, 2000L);
            } catch (Exception error) {
                Log.w(TAG, "Native renderer setup failed", error);
                failure.accept("media3_setup_failed");
            }
        });
    }

    @JavascriptInterface
    public void showImage(
            String session,
            String streamUrl,
            String cacheKey,
            String playbackId,
            double x,
            double y,
            double width,
            double height,
            double rotation,
            double viewportWidth,
            double viewportHeight
    ) {
        if (!validSession(session) || empty(cacheKey) || empty(playbackId)) return;
        requestedImageId = playbackId;
        requestedPlaybackId = "";
        boolean cached = hasCachedImage(session, cacheKey);
        if (!cached && !validHttpsUrl(streamUrl)) {
            sendError(playbackId, "native_image_not_cached");
            return;
        }

        main.post(() -> {
            if (released || !playbackId.equals(requestedImageId)) return;
            stopVideoInternal();
            stopImageInternal();

            activeImageId = playbackId;
            imageView = new ImageView(activity);
            imageView.setBackgroundColor(Color.BLACK);
            imageView.setScaleType(ImageView.ScaleType.FIT_CENTER);
            nativeLayer.addView(imageView);
            applyBounds(imageView, x, y, width, height, rotation, viewportWidth, viewportHeight);
            nativeLayer.setVisibility(View.VISIBLE);
        });

        imageExecutor.execute(() -> {
            try {
                File optimized = cached
                        ? optimizedImageFile(cacheKey)
                        : ensureOptimizedImage(streamUrl, cacheKey, Math.max(1280, Math.max(webView.getWidth(), webView.getHeight())));
                Bitmap bitmap = BitmapFactory.decodeFile(optimized.getAbsolutePath());
                if (bitmap == null) throw new IllegalStateException("optimized_image_decode_failed");
                optimized.setLastModified(System.currentTimeMillis());
                main.post(() -> {
                    if (released || !playbackId.equals(requestedImageId) || !playbackId.equals(activeImageId) || imageView == null) {
                        bitmap.recycle();
                        return;
                    }
                    imageView.setImageBitmap(bitmap);
                    sendDiagnostics(playbackId, "image_ready", bitmap.getWidth(), bitmap.getHeight());
                });
            } catch (Exception error) {
                Log.w(TAG, "Image display failed", error);
                sendError(playbackId, "native_image_error");
            }
        });
    }

    @JavascriptInterface
    public void updateBounds(
            String session,
            String playbackId,
            double x,
            double y,
            double width,
            double height,
            double rotation,
            double viewportWidth,
            double viewportHeight
    ) {
        if (!validSession(session) || empty(playbackId)) return;
        main.post(() -> {
            if (playbackId.equals(activeVideoId) && videoFrame != null) {
                applyBounds(videoFrame, x, y, width, height, rotation, viewportWidth, viewportHeight);
            }
            if (playbackId.equals(activeImageId) && imageView != null) {
                applyBounds(imageView, x, y, width, height, rotation, viewportWidth, viewportHeight);
            }
        });
    }

    @JavascriptInterface
    public void stopVideo(String session, String playbackId) {
        if (!validSession(session) || empty(playbackId)) return;
        if (playbackId.equals(requestedPlaybackId)) requestedPlaybackId = "";
        main.post(() -> {
            if (playbackId.equals(activeVideoId)) stopVideoInternal();
        });
    }

    @JavascriptInterface
    public void stopImage(String session, String playbackId) {
        if (!validSession(session) || empty(playbackId)) return;
        if (playbackId.equals(requestedImageId)) requestedImageId = "";
        main.post(() -> { if (playbackId.equals(activeImageId)) stopImageInternal(); });
    }

    private File ensureOptimizedImage(String streamUrl, String cacheKey, int targetMax) throws Exception {
        File optimized = optimizedImageFile(cacheKey);
        if (optimized.exists() && optimized.length() > 0) {
            optimized.setLastModified(System.currentTimeMillis());
            return optimized;
        }

        Object lock = ("img:" + cacheKey).intern();
        synchronized (lock) {
            if (optimized.exists() && optimized.length() > 0) return optimized;

            File raw = File.createTempFile("pv-", ".raw", imageTempDir);
            File staged = File.createTempFile("pv-", ".img", imageTempDir);
            try {
                download(streamUrl, raw);
                BitmapFactory.Options bounds = new BitmapFactory.Options();
                bounds.inJustDecodeBounds = true;
                BitmapFactory.decodeFile(raw.getAbsolutePath(), bounds);
                if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw new IllegalStateException("invalid_image");

                BitmapFactory.Options options = new BitmapFactory.Options();
                options.inSampleSize = calculateInSampleSize(bounds.outWidth, bounds.outHeight, targetMax, targetMax);
                options.inPreferredConfig = Bitmap.Config.ARGB_8888;
                Bitmap decoded = BitmapFactory.decodeFile(raw.getAbsolutePath(), options);
                if (decoded == null) throw new IllegalStateException("image_decode_failed");

                Bitmap output = scaleDown(decoded, targetMax);
                if (output != decoded) decoded.recycle();

                try (FileOutputStream out = new FileOutputStream(staged)) {
                    Bitmap.CompressFormat format;
                    int quality;
                    if (output.hasAlpha()) {
                        format = Bitmap.CompressFormat.PNG;
                        quality = 100;
                    } else if (Build.VERSION.SDK_INT >= 30) {
                        format = Bitmap.CompressFormat.WEBP_LOSSY;
                        quality = 88;
                    } else {
                        format = Bitmap.CompressFormat.WEBP;
                        quality = 88;
                    }
                    if (!output.compress(format, quality, out)) throw new IllegalStateException("image_compress_failed");
                } finally {
                    output.recycle();
                }

                if (!staged.renameTo(optimized)) {
                    copyFile(staged, optimized);
                }
                optimized.setLastModified(System.currentTimeMillis());
                trimImageCache();
                return optimized;
            } finally {
                raw.delete();
                staged.delete();
            }
        }
    }

    private void download(String streamUrl, File target) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(streamUrl).openConnection();
        connection.setInstanceFollowRedirects(true);
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(60000);
        connection.setRequestProperty("User-Agent", "PontoViewTV/2.0.0-beta10");
        connection.connect();

        int status = connection.getResponseCode();
        if (status < 200 || status >= 300) throw new IllegalStateException("http_" + status);
        long declared = connection.getContentLengthLong();
        if (declared > MAX_IMAGE_DOWNLOAD_BYTES) throw new IllegalStateException("image_too_large");

        long total = 0;
        byte[] buffer = new byte[128 * 1024];
        try (InputStream input = new BufferedInputStream(connection.getInputStream());
             FileOutputStream output = new FileOutputStream(target)) {
            int read;
            while ((read = input.read(buffer)) != -1) {
                total += read;
                if (total > MAX_IMAGE_DOWNLOAD_BYTES) throw new IllegalStateException("image_too_large");
                output.write(buffer, 0, read);
            }
        } finally {
            connection.disconnect();
        }
    }

    private int calculateInSampleSize(int width, int height, int requestedWidth, int requestedHeight) {
        int sample = 1;
        while ((width / (sample * 2)) >= requestedWidth && (height / (sample * 2)) >= requestedHeight) {
            sample *= 2;
        }
        return Math.max(1, sample);
    }

    private Bitmap scaleDown(Bitmap source, int targetMax) {
        int width = source.getWidth();
        int height = source.getHeight();
        int largest = Math.max(width, height);
        if (largest <= targetMax) return source;
        float scale = (float) targetMax / largest;
        int outWidth = Math.max(1, Math.round(width * scale));
        int outHeight = Math.max(1, Math.round(height * scale));
        return Bitmap.createScaledBitmap(source, outWidth, outHeight, true);
    }

    private void applyBounds(
            View view,
            double x,
            double y,
            double width,
            double height,
            double rotation,
            double viewportWidth,
            double viewportHeight
    ) {
        if (view == null) return;
        double vw = viewportWidth > 0 ? viewportWidth : webView.getWidth();
        double vh = viewportHeight > 0 ? viewportHeight : webView.getHeight();
        double sx = webView.getWidth() > 0 ? webView.getWidth() / vw : 1d;
        double sy = webView.getHeight() > 0 ? webView.getHeight() / vh : 1d;

        double px = x * sx;
        double py = y * sy;
        double pw = Math.max(1d, width * sx);
        double ph = Math.max(1d, height * sy);

        int snapped = ((int) Math.round(rotation / 90d) * 90) % 360;
        if (snapped < 0) snapped += 360;
        boolean quarterTurn = snapped == 90 || snapped == 270;
        double layoutWidth = quarterTurn ? ph : pw;
        double layoutHeight = quarterTurn ? pw : ph;
        double left = px + pw / 2d - layoutWidth / 2d;
        double top = py + ph / 2d - layoutHeight / 2d;

        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(
                Math.max(1, (int) Math.round(layoutWidth)),
                Math.max(1, (int) Math.round(layoutHeight))
        );
        params.leftMargin = (int) Math.round(left);
        params.topMargin = (int) Math.round(top);
        view.setLayoutParams(params);
        view.setPivotX((float) layoutWidth / 2f);
        view.setPivotY((float) layoutHeight / 2f);
        view.setRotation(snapped);
        view.bringToFront();
    }

    private void stopVideoInternal() {
        ++renderAttempt;
        activeVideoId = null;
        if (playbackProgressWatchdog != null) {
            videoWatchdog.removeCallbacks(playbackProgressWatchdog);
            playbackProgressWatchdog = null;
        }
        decoderCover = null;
        if (firstFrameTimeout != null) {
            videoWatchdog.removeCallbacks(firstFrameTimeout);
            firstFrameTimeout = null;
        }

        if (player != null) {
            try {
                if (surfaceView != null) player.clearVideoSurfaceView(surfaceView);
                if (textureView != null) player.clearVideoTextureView(textureView);
            } catch (Exception ignored) {}
            try { player.stop(); } catch (Exception ignored) {}
            try { player.release(); } catch (Exception ignored) {}
        }
        player = null;

        surfaceView = null;
        textureView = null;
        if (videoFrame != null) nativeLayer.removeView(videoFrame);
        videoFrame = null;
        updateNativeLayerVisibility();
    }

    private void stopImageInternal() {
        activeImageId = null;
        if (imageView != null) {
            imageView.setImageDrawable(null);
            nativeLayer.removeView(imageView);
        }
        imageView = null;
        updateNativeLayerVisibility();
    }

    private void updateNativeLayerVisibility() {
        if (videoFrame == null && imageView == null) nativeLayer.setVisibility(View.GONE);
    }

    private void sendEnded(String playbackId) {
        evaluate("window.__pvNativeOnEnded&&window.__pvNativeOnEnded(" + JSONObject.quote(playbackId) + ");");
    }

    private void sendError(String playbackId, String detail) {
        evaluate("window.__pvNativeOnError&&window.__pvNativeOnError(" + JSONObject.quote(playbackId) + "," + JSONObject.quote(detail) + ");");
    }

    private void sendDiagnostics(String playbackId, String state, int width, int height) {
        lastDiagnosticState = state;
        lastDiagnosticAt = SystemClock.elapsedRealtime();
        Log.i(TAG, "RenderLab: " + state + " " + width + "x" + height);
        try {
            JSONObject payload = new JSONObject();
            payload.put("state", state);
            payload.put("width", width);
            payload.put("height", height);
            payload.put("videoCacheBytes", directoryBytes(videoLibraryDir) + videoCache.getCacheSpace());
            payload.put("build", "4.2.0-renderlab");
            payload.put("imageCacheBytes", directoryBytes(imageCacheDir));
            evaluate("window.__pvNativeOnDiagnostics&&window.__pvNativeOnDiagnostics("
                    + JSONObject.quote(playbackId) + "," + JSONObject.quote(payload.toString()) + ");");
        } catch (Exception ignored) {
        }
    }

    private void evaluate(String script) {
        main.post(() -> {
            if (!released && webView != null) webView.evaluateJavascript(script, null);
        });
    }

    private File videoFile(String cacheKey) {
        return new File(videoLibraryDir, sha256(cacheKey) + ".media");
    }

    private void trimVideoLibrary(long incomingBytes) {
        File[] files = videoLibraryDir.listFiles();
        if (files == null) return;
        Arrays.sort(files, Comparator.comparingLong(File::lastModified));
        long total = 0;
        for (File file : files) total += file.length();
        long target = Math.max(0L, VIDEO_CACHE_BYTES - incomingBytes);
        for (File file : files) {
            if (total <= target) break;
            long length = file.length();
            if (file.delete()) total -= length;
        }
    }

    private File optimizedImageFile(String cacheKey) {
        return new File(imageCacheDir, sha256(cacheKey) + ".img");
    }

    private String sha256(String value) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] bytes = digest.digest(value.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            StringBuilder builder = new StringBuilder();
            for (byte b : bytes) builder.append(String.format("%02x", b));
            return builder.toString();
        } catch (Exception ignored) {
            return Integer.toHexString(value.hashCode());
        }
    }

    private void trimImageCache() {
        File[] files = imageCacheDir.listFiles();
        if (files == null) return;
        Arrays.sort(files, Comparator.comparingLong(File::lastModified));
        long total = 0;
        for (File file : files) total += file.length();
        for (File file : files) {
            if (total <= IMAGE_CACHE_BYTES) break;
            long length = file.length();
            if (file.delete()) total -= length;
        }
    }

    private long directoryBytes(File directory) {
        File[] files = directory.listFiles();
        if (files == null) return 0;
        long total = 0;
        for (File file : files) total += file.length();
        return total;
    }

    private void copyFile(File source, File destination) throws Exception {
        try (InputStream input = new java.io.FileInputStream(source);
             FileOutputStream output = new FileOutputStream(destination)) {
            byte[] buffer = new byte[128 * 1024];
            int read;
            while ((read = input.read(buffer)) != -1) output.write(buffer, 0, read);
        }
    }

    private boolean validSession(String session) {
        return !released && session != null && sessionToken.equals(session);
    }

    private boolean validHttpsUrl(String value) {
        if (empty(value)) return false;
        try {
            Uri uri = Uri.parse(value);
            return "https".equalsIgnoreCase(uri.getScheme()) && uri.getHost() != null;
        } catch (Exception ignored) {
            return false;
        }
    }

    private boolean empty(String value) {
        return value == null || value.trim().isEmpty();
    }

    private float clampVolume(double volume) {
        return (float) Math.max(0d, Math.min(1d, volume));
    }

    /** Called on the main thread before navigation, backgrounding or a lab-mode switch. */
    void resetForPage() {
        requestedPlaybackId = "";
        requestedImageId = "";
        resetVideoWatchdog();
        lastRuntimePulseAtMs = SystemClock.elapsedRealtime();
        stopVideoInternal();
        stopImageInternal();
    }

    String labDiagnostic() {
        ActivityManager manager = (ActivityManager) activity.getSystemService(Context.ACTIVITY_SERVICE);
        ActivityManager.MemoryInfo memory = new ActivityManager.MemoryInfo();
        if (manager != null) manager.getMemoryInfo(memory);
        long mib = 1024L * 1024L;
        return "Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")\n"
                + Build.MANUFACTURER + " " + Build.MODEL + "\n"
                + "Estado nativo: " + lastDiagnosticState + " (" + ((SystemClock.elapsedRealtime()-lastDiagnosticAt)/1000) + " s)\n"
                + "RAM livre: " + (memory.availMem / mib) + " MiB\n"
                + "Cache de vídeo: " + (videoCache.getCacheSpace() / mib) + " MiB";
    }

    public void release() {
        if (released) return;
        released = true;
        resetForPage();
        preloadExecutor.shutdownNow();
        imageExecutor.shutdownNow();
        try { videoCache.release(); } catch (Exception ignored) {}
    }
}
