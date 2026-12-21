# PontoView Render Lab 4.2.0

Experimental Android TV APK independent from the official telas. application. Package:
`com.pontoview.telas.renderlab`. No production web or download-page change; boot receiver is
disabled intentionally so the test app cannot compete with the official player on startup.

## Architecture and test goals

- Existing production frontend recognizes the `4.0.0-lab1` JavaScript bridge protocol;
  this build identifies itself as `4.2.0-renderlab` in its actual APK and web runtime.
- Drive: native AndroidX Media3/ExoPlayer. Play progressively with a 1.75 GiB bounded local
  span cache, keyed by device/media/revision; never wait for a full download. Initial
  prefetch is capped at 1 MiB. Fully cached content is played without network access.
  A previous fully downloaded local file can also be used. No YouTube caching/download.
- SurfaceView by default, alternative TextureView selectable from the lab menu; one automatic
  alternate surface retry on startup/decoder error. The cover is black until the first frame
  callback. A valid but incorrectly colored decoded frame cannot be detected by this callback.
- Bounded first-frame and playback-position watchdogs, explicit decoder release on item
  change or navigation/background. On failure the existing frontend can fall back to WebView.
- Images retain the existing optimized native image path.
- YouTube continues through the official embedded iframe. The APK removes CSS compositing
  animation and redundant translate on the unrotated canvas, disables the previous global autoplay
  mutation loop, and leaves the site's own playback controls intact. It cannot fix all firmware/WebView bugs.
- Diagnostics: use MENU or hold OK (DPAD center) to inspect Android, WebView version, memory,
  cache, and last native event; switch between SurfaceView and TextureView. No stream URLs/tokens in logs.
- Reference architectures (not copied): Garlic Player, TVAutoPlayer, AndroidX Media3.

## Validation on the Pro Eletronic stick

1. Stop the official player, install the lab separately and pair with a test screen.
2. Test a known H.264/AAC MP4 from Drive (cold then warm cache), then a known embeddable YouTube
   video, then images, multiple playlist cycles, and side/footer widgets.
3. If green appears, open diagnostics; record the status and surface and switch the surface once
   for Drive tests. Verify portrait/landscape and check whether audio and video start.
4. Test network loss after a full Drive playback, reopen and verify the same item can play offline
   when its complete cached spans are retained. Test restarting the app and playlist rotation.
5. Verify behavior for a broken/unavailable video; ensure neither decoder nor app hangs.

A successful build is not proof of playback on this hardware. The lab is not an official release
and is not linked from the production downloads page.
