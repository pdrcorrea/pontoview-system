package com.pontoview.telas;

import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.media.MediaDataSource;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.os.SystemClock;
import org.json.JSONObject;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Bounded, metadata-only compatibility check. Never starts the decoder or copies/transcodes media. */
final class VideoPreflight {
    private static final String PENDING = "{\"status\":\"pending\"}";
    private static final String UNKNOWN = "{\"status\":\"unknown\"}";
    private static final String NEEDS_SOURCE = "{\"status\":\"needs_source\"}";
    private final Map<String, String> results = new LinkedHashMap<>();
    private final Map<String, Long> retryUnknownAt = new LinkedHashMap<>();
    private final ThreadPoolExecutor executor = new ThreadPoolExecutor(1, 1, 0L, TimeUnit.MILLISECONDS, new ArrayBlockingQueue<>(1));

    synchronized String check(String key, File file, String streamUrl) {
        String cached = results.get(key);
        if (cached != null) {
            Long retryAt = retryUnknownAt.get(key);
            if (retryAt == null || SystemClock.elapsedRealtime() < retryAt) return cached;
            results.remove(key); retryUnknownAt.remove(key);
        }
        final boolean local = file.isFile() && file.length() > 0;
        if (!local && (streamUrl == null || streamUrl.isEmpty())) return NEEDS_SOURCE;
        if (!local && !validStreamUrl(streamUrl)) return UNKNOWN;
        if (results.size() >= 128) {
            java.util.Iterator<Map.Entry<String, String>> it = results.entrySet().iterator();
            while (it.hasNext()) { Map.Entry<String, String> entry = it.next(); if (!PENDING.equals(entry.getValue())) { retryUnknownAt.remove(entry.getKey()); it.remove(); break; } }
            if (results.size() >= 128) return UNKNOWN;
        }
        results.put(key, PENDING);
        try {
            executor.execute(() -> {
                String result = inspect(file, local ? null : streamUrl);
                synchronized (VideoPreflight.this) {
                    // An inconclusive result can be checked on the next playlist cycle (e.g. after cache finishes).
                    results.put(key, result);
                    if (result.contains("\"status\":\"unknown\"")) retryUnknownAt.put(key, SystemClock.elapsedRealtime() + 30_000L);
                }
            });
            return PENDING;
        } catch (RuntimeException busy) {
            results.remove(key);
            return UNKNOWN;
        }
    }

    private static boolean validStreamUrl(String value) {
        try {
            URL url = new URL(value);
            return "https".equals(url.getProtocol()) &&
                "fpdojntvnhiszagczfqr.supabase.co".equalsIgnoreCase(url.getHost()) &&
                (url.getPort() == -1 || url.getPort() == 443) &&
                "/functions/v1/drive-media".equals(url.getPath()) &&
                url.getQuery() != null && url.getQuery().startsWith("ticket=");
        } catch (Exception ignored) { return false; }
    }

    private static String inspect(File file, String url) {
        MediaExtractor extractor = new MediaExtractor();
        HeaderSource source = null;
        try {
            if (url == null) extractor.setDataSource(file.getAbsolutePath());
            else { source = new HeaderSource(url); extractor.setDataSource(source); }
            for (int i = 0; i < extractor.getTrackCount(); i++) {
                MediaFormat track = extractor.getTrackFormat(i);
                String mime = track.getString(MediaFormat.KEY_MIME);
                if (mime == null || !mime.startsWith("video/")) continue;
                Integer width = integer(track, MediaFormat.KEY_WIDTH);
                Integer height = integer(track, MediaFormat.KEY_HEIGHT);
                if (width == null || height == null || width <= 0 || height <= 0) return UNKNOWN;
                MediaFormat requested = MediaFormat.createVideoFormat(mime, width, height);
                for (String key : new String[]{ MediaFormat.KEY_PROFILE, MediaFormat.KEY_LEVEL, MediaFormat.KEY_BIT_RATE, MediaFormat.KEY_FRAME_RATE }) {
                    Integer value = integer(track, key);
                    if (value != null && value > 0) requested.setInteger(key, value);
                }
                // Some drivers throw for an individual codec. Such incomplete results must not block the file.
                boolean supported = false, uncertain = false;
                for (MediaCodecInfo info : new MediaCodecList(MediaCodecList.REGULAR_CODECS).getCodecInfos()) {
                    if (info.isEncoder()) continue;
                    for (String declared : info.getSupportedTypes()) {
                        if (!mime.equalsIgnoreCase(declared)) continue;
                        try {
                            if (info.getCapabilitiesForType(declared).isFormatSupported(requested)) supported = true;
                        } catch (RuntimeException error) { uncertain = true; }
                    }
                }
                String state = supported ? "supported" : uncertain ? "unknown" : "unsupported";
                JSONObject result = new JSONObject().put("status", state).put("mime", mime)
                    .put("width", width).put("height", height);
                Integer bitrate = integer(track, MediaFormat.KEY_BIT_RATE);
                if (bitrate != null && bitrate > 0) result.put("bitrate", bitrate);
                return result.toString();
            }
        } catch (Exception ignored) { /* I/O / missing metadata are inconclusive, not incompatibility */ }
        finally {
            try { extractor.release(); } catch (Exception ignored) {}
            if (source != null) try { source.close(); } catch (Exception ignored) {}
        }
        return UNKNOWN;
    }

    private static Integer integer(MediaFormat format, String key) {
        try { return format.containsKey(key) ? format.getInteger(key) : null; }
        catch (Exception ignored) {
            try { return Math.round(format.getFloat(key)); } catch (Exception e) { return null; }
        }
    }

    synchronized void close() { executor.shutdownNow(); results.clear(); retryUnknownAt.clear(); }

    /** MediaExtractor performs range reads rather than fetching an entire large file.
     *  Budget: at most 2 MiB, eight requests, ~5s overall, no redirects. */
    private static final class HeaderSource extends MediaDataSource {
        private static final int CHUNK = 256 * 1024;
        private static final Pattern RANGE = Pattern.compile("^bytes (\\d+)-(\\d+)/(\\d+)$", Pattern.CASE_INSENSITIVE);
        private final String url;
        private final long deadline = SystemClock.elapsedRealtime() + 5500;
        private long length = -1, blockStart = -1;
        private byte[] block = new byte[0];
        private int requests;
        private boolean closed;
        HeaderSource(String url) { this.url = url; }
        private void ensureBlock(long position) throws IOException {
            if (closed || Thread.currentThread().isInterrupted() || SystemClock.elapsedRealtime() >= deadline) throw new IOException("probe timeout");
            if (position >= blockStart && blockStart >= 0 && position < blockStart + block.length) return;
            if (requests++ >= 8) throw new IOException("probe budget");
            long start = position / CHUNK * CHUNK;
            long end = start + CHUNK - 1L;
            if (length >= 0) end = Math.min(end, length - 1);
            if (end < start) { block = new byte[0]; blockStart = start; return; }
            HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
            try {
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(1800);
                conn.setReadTimeout(1800);
                conn.setRequestProperty("Range", "bytes=" + start + "-" + end);
                conn.setRequestProperty("Accept-Encoding", "identity");
                if (conn.getResponseCode() != 206) throw new IOException("range unavailable");
                String contentRange = conn.getHeaderField("Content-Range");
                Matcher match = RANGE.matcher(contentRange == null ? "" : contentRange);
                if (!match.matches()) throw new IOException("invalid range");
                long actualStart = Long.parseLong(match.group(1)), actualEnd = Long.parseLong(match.group(2)), total = Long.parseLong(match.group(3));
                if (actualStart != start || actualEnd < start || actualEnd > end || total <= actualEnd) throw new IOException("invalid range");
                if (length >= 0 && length != total) throw new IOException("changed file");
                length = total;
                int expected = (int)(actualEnd - actualStart + 1);
                byte[] bytes = new byte[expected];
                try (InputStream in = conn.getInputStream()) {
                    int off = 0;
                    while (off < expected) {
                        if (closed || SystemClock.elapsedRealtime() >= deadline) throw new IOException("probe timeout");
                        int n = in.read(bytes, off, expected - off);
                        if (n <= 0) throw new IOException("short range");
                        off += n;
                    }
                }
                blockStart = start; block = bytes;
            } finally { conn.disconnect(); }
        }
        @Override public synchronized int readAt(long position, byte[] buffer, int offset, int size) throws IOException {
            if (size == 0) return 0;
            if (position < 0 || (length >= 0 && position >= length)) return -1;
            ensureBlock(position);
            int available = block.length - (int)(position - blockStart);
            if (available <= 0) return -1;
            int n = Math.min(size, available);
            System.arraycopy(block, (int)(position - blockStart), buffer, offset, n);
            return n;
        }
        @Override public synchronized long getSize() throws IOException {
            if (length < 0) ensureBlock(0);
            return length;
        }
        @Override public synchronized void close() { closed = true; block = new byte[0]; }
    }
}
