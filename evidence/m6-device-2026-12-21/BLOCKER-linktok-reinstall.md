# BLOCKER — LinkTok app reinstalled mid-test (device test halted)

Time (device, WIB): 2026-12-21 06:11:13
Device: TECNO LH6n, Android 14, serial 1006925368001415

## What happened
At 06:11:13 the LinkTok app (`com.ferdifir.linktok`) was force-stopped and replaced by an
adb install (`INSTALL_FROM_ADB`, APK 26,795,254 B). The install killed the WebView process
(pid 6795) and the CDP target, aborting the running test (`f2g-reactions.mjs`).

logcat evidence (saved to `.tmp-test/out/blocker-logcat.txt`):
- 06:11:13.728 ActivityManager: Force stopping com.ferdifir.linktok appid=10900 user=-1: installPackageLI
- 06:11:13.731 ActivityManager: Killing 6795:com.ferdifir.linktok/u0a900 (adj 0): stop com.ferdifir.linktok due to installPackageLI
- 06:11:13.731 PackageManager: Update package com.ferdifir.linktok code path … Retain data and using new
- 06:11:15.914 TABE: … mPackageName='com.ferdifir.linktok', mPackageVersionCode=1, mPackageSize=26795254,
  mCode=1, mInstaller='[INSTALL_FROM_ADB]'
- 06:11:15.415 ActivityManager: Force stopping com.ferdifir.linktok appid=10900 user=0: pkg removed
- 06:11:21.410 ActivityManager: Force stopping com.ferdifir.linktok appid=10900 user=0: from pid 31099

Not from my harness: I only used `adb shell input`, `am start`, `run-as`, `dumpsys`, `logcat`,
`exec-out screencap`. No `adb install` was issued in this session.

## The installed app is a different build
- versionName 0.1.0, versionCode 1, lastUpdateTime 2026-12-21 06:11:13 (firstInstall 2026-12-15).
- New screens/controls not present in the build I tested:
  - `SceneEditorActivity` ("Editor scene" — "Belum ada file") — a new activity, previously absent
  - buttons "Ganti HTML", "Kelola aset", "Hapus halaman scene", "Editor scene"
  - copy "40 aset pendamping (CSS, JS, gambar, suara, …)"
- Server was left stopped by the reinstall ("Server nonaktif … Mulai server").
  (I started it again only to confirm the scene route; it answers HTTP 200.)

## What survived (good news)
- `files/scene/` data retained: index.html (14,634 B, md5 67a3142b…9a6 = our HEAD build) and
  assets/build/index-CBlM7aRo.js (730,626 B) are unchanged. Same build we deployed.
- Host dist/index.html md5 equals device md5.

## Impact on the test run
- Fase 2g (like/gift reaction on device) aborted mid-flight at the reaction-scene wait.
- The CDP target (webview_devtools_remote_6795) is gone; a fresh "Buka di WebView" is needed
  to continue, on an app build whose behaviour differs from the build under test.
- Everything before 06:11 (Fase 0/1/2/2b/2c/2d/2e/2f/3 soak) ran on the original build
  and its evidence is unaffected.

## Decision needed (owner)
1. Which LinkTok build is the reference for this test pass? (the reinstalled one has new
   editor UI and possibly changed `/scene/` serving behaviour; I have not tested it)
2. Re-run the remaining planned items (like/gift reaction + AI framing, Fase 4 evidence)
   on the reinstalled build, or roll the device back to the tested build first?
3. Who installed it (so the test isn't interrupted again)?

## Device state at halt (06:12 WIB)
- Top activity: com.ferdifir.linktok/.MainActivity (app-restarted state).
- Scene server: stopped (HTTP 000 on 127.0.0.1:18080/scene/). Reinstall stopped it;
  the scene route answered 200 briefly after I tapped "Mulai server" to probe, then stopped again.
- WebView CDP: new socket name webview_devtools_remote_28301 (new pid 28301); the
  19222 forward still points at the dead 6795 socket.
- `files/scene/` intact: index.html md5 67a3142b…9a6 (= dist/index.html), bundle
  assets/build/index-CBlM7aRo.js 730,626 B (the HEAD build we deployed).
- Screenshots: .tmp-test/out/blocker-after-reinstall-main.png,
  .tmp-test/out/blocker-after-reinstall-scene-editor.png
