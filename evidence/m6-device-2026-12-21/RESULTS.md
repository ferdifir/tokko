# Device test — results summary (TECNO LH6n, LinkTok WebView, HEAD 5f374c3)

Started 2026-12-20 ~21:50 WIB, halted 2026-12-21 06:11 WIB by an external LinkTok reinstall
(see BLOCKER.md). Everything below was done on the original LinkTok v0.1.0 build.

## Fase 0 — host
- npm run typecheck clean
- npm test 108/108 (16 files)
- npm run build → dist/assets/build/index-CBlM7aRo.js (730.57 kB, >500 kB chunk warning known)
- deploy:device --skip-build → device md5 == dist md5 (index.html 67a3142b…, bundle eaf9585d…)

## Fase 1 — baseline in LinkTok WebView (SceneWebViewActivity)
- canvas 360×820 full-bleed, dpr 2, buffer 450×1025
- load 679 ms; rAF ~59 fps (browser cadence); render loop capped 30 fps by quality tier (medium, fps:30)
- GPU Mali-G52 MC2; 14 actor rigs; cap 6; quality medium; mode OBSERVE/SERVE
- linkStatus "LinkTok :8080 tersambung"; AI health ready; speechSynthesis shim present
- localStorage only tokko.linktok.port; 0 console errors
- 8 device screenshots (adb screencap; page.screenshot() does NOT capture WebGL)
  → V2 parity visually confirmed (CAM 01 WIDE, CAM 07 PRODUK, signage, shelves, cashier, plaque)
- draw calls 33–373, triangles 9.7k–128k

## Fase 2 — LinkTok events → scene (through the real /live socket)
Accepted: room/join/like/gift/follow/share/comment.
- comment "jam buka?" → local answer + #storeInfo card with exact store.json data
  (Jalan Raya Gending 50 M Barat Pabrik Sasa…; 08.00–20.30 WIB; 082379790836)
- product card: name/pack/price/total/image; caption free of price notation
- budget comment "budget 50 ribu mau brownies keju" → budget_bundle answer
  "Dengan anggaran itu, pilihan yang pas: 2× Brownies Keju (Mini…)"
  card Brownies Keju Total Rp 44.000 · sisa Rp 6.000 (matches docs/06 golden)
- ambiguity "brownies keju" → both packs offered (mini-brownies-keju, regular-brownies-keju)
  "Brownies Keju ada dua kemasan, Kak: Mini Pack dan Regular Pack. Mau Mini atau Regular?"
- cart draft (basket) processed: cart_draft counter 2→10; #commerceCard showed
  pack prompt, "Produk ditambahkan…", "1 × Brownies Keju Mini Pack · Rp 22.000"
  Subtotal referensi Rp 22.000, "Keranjang simulasi dikosongkan.", "Cara pemesanan…admin"
  (exact DOM message reading after each command raced with the sim's background beats;
   the commands themselves were accepted and applied — see f2f2/f2f3)
- checkout → gated, no order; report has cart_draft but no order/GMV keys
- 0 console errors across the phase

## Fase 2b — AI Director via baked KiosAPI config
- AI active from import.meta.env: model solar-mini-4-5-free, session cap 60
- gateway calls climb; health ready; aiState "· Aktif · N/60" then "· Batas sesi tercapai · 60/60"
- an AI scene ran: sceneId kios-39-senyumlike (kios-<n>-<kind> prefix), plus
  directorActivity "Adegan diarahkan AI"
- 3-min sustained window: 22 scenes, 1 AI scene executed, 19 gateway calls,
  1 "[director] AI plan discarded (stale world state)", 0 recent-dialogue repeats,
  queue max 2, 0 console errors
- second 3-min window: no AI scene (cap reached 60/60), then fresh reload → 0 scene failures,
  26 calls in 4 min, no warning
- scene failures: 2 in the 5-min soak (see below) — same class as documented M3 note
  (`social-local-71 failed: step timeout`); structural cause: speak step timeout 6000–6500 ms
  while caption hold can be up to text.length*70 ms (max 12000) for lines ≥ ~100 chars

## Fase 2c — operator controls
- like → likePulse element visible (opacity ~0.69); gift → 🎁 pulse
- follow/share → interaction notice "Terima kasih sudah mendukung toko virtual."
  (only when queue is empty and no viewer service — by design)
- controls hidden by default; tapping the stage reveals #controls (class "hide" removed)
- pause button → mode PAUSED, sim clock frozen (811.94 → 811.94), label "Lanjut scene"
- resume → mode not PAUSED, label back
- takeover (Ambil alih) → body.clean, PAUSED, AI off
- panic → PAUSED, AI disabled

## Fase 2d — WebView background (KNOWN FINDING, reproduced)
- HOME → rAF stops completely (frames stuck 26433 for 12 s, simTime frozen at 884)
  while document.visibilityState stays "visible", loopActive true, WS open, reconnects 0
- resume → frames and simTime continue, no catch-up storm, 0 reconnects

## Fase 2e — LinkTok server stop/start
- stop server → /scene/ unreachable (HTTP 000); restart → 200 again
- my blind taps also toggled "Mode simulasi" off at one point (test-harness side effect);
  re-enabled simulation, server restarted, events flowed again (comment/gift/like)
- after reopening WebView: ws open, AI fresh (1/60 → …), events accepted
- one mis-tap opened Chrome (not the WebView) — closed immediately; user instruction is
  to use the WebView only

## Fase 3 — short soak (5 min, device WebView)
- 30 samples, duration 304 s
- fpsRecent 29.6–30.0 (tier cap 30), p95 frame 35 ms
- actors 2–6 (cap 6), queue max 2, reconnects 0, qualityDrops 0, throttled 0
- ws always open; modes OBSERVE/SERVE/UNKNOWN; shots wide/dialogue/cashier/product/door
- sceneFailures 2 (step timeouts), 0 console errors
- battery 95% → 95%, temp 41 °C → 43 °C
- exposure SKUs 11, report events 44

## Fase 2g — like/gift reaction + AI framing (after the reinstall, new LinkTok build)
Reload to reset the AI cap, then like ×3 / gift on the real /live socket:
- like → kasir rig pose **wave** within ~2 s (scene `kios-1-bagikan-salam`, AI-directed,
  shot "CAM · TRACKING" → AI framing). Badge "TOKO VIRTUAL · LINKTOK · AI".
- gift → kasir rig pose **nod** (scene `social-local-3`, shot dialogue/tracking)
- 0 console errors. Screenshots: device-20261221-f2g-like-wave.png, device-20261221-f2g-gift-nod.png
- first attempt failed only because the predicate looked for a "Reaksi kasir" label that
  does not exist (directorActivity only has 3 labels); reaction is detected via the rig pose.

## Fase 4a — quick re-baseline on the reinstalled LinkTok build (06:11)
- load 1831 ms (reload → load hidden), canvas 450×1025 (360×820 dpr 2), WS open,
  AI enabled fresh (4/60), actors 6/6, quality medium, fps 29.7, p95 35 ms,
  storage only tokko.linktok.port, 0 console errors
- comment "jam buka?" → #storeInfo card with exact hours/address/contact
- UI change in the new build: there is no separate "Buka di WebView" button anymore;
  "Buka halaman scene" now opens SceneWebViewActivity (no Chrome). "Mode simulasi" and
  "Mulai server" still exist; new "Editor scene", "Ganti HTML", "Kelola aset",
  "Hapus halaman scene" controls.
- behaviour of the scene runtime is the same as the tested build (same bundle
  index-CBlM7aRo.js, same data files).

## Not done
- full re-run of Fase 2/2b/2c/2d/2e/3 on the reinstalled LinkTok build (only a quick
  re-baseline + Fase 2g were done after the reinstall)
- Fase 4: PROGRESS.md entry (pending this write-up)

## Evidence files
Copied to evidence/m6-device-2026-12-21/ (device-20261220-*.png, device-20261221-*.png,
report-*.json, BLOCKER-linktok-reinstall.md, RESULTS.md). Harness outputs remain in .tmp-test/out/.
