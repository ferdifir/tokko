# Progress

| Tanggal | Tahap | Status | Bukti |
|---|---|---|---|
| 2026-12-18 | Handoff v0.1 | Superseded oleh v0.2 | 35 SKU transcribed, source crops; package/schema checks |
| 2026-12-18 | Prototype V2 | **Visual approved by owner** | Exact self-contained HTML bundled in assets/reference/approved-v2; Chromium portrait 432×768 & 390×844 smoke test; camera, info, motion, Brownies Keju Rp42.000, no external asset fetch. No actual HP test. |
| 2026-12-18 | Handoff v0.2 | Revised requirements & contracts | Visual locked to approved V2; docs/11 dynamic cast, multi-character events, store info, updated camera/fixture/schema; PASS tools/verify_package.py (stdlib + Draft202012 JSON Schema; contextual fixture checks), exact V2 SHA-256, zip integrity verified. |
| 2026-12-18 | M0 Foundation / visual parity | **Implemented; awaiting owner gate to M1** (no physical HP/LinkTok/capture test yet) | V2 ported to TS/Three modules, `/scene/` relative dist, LinkTok parser + ScenePlan v2 validator + LocalPlanner + executor; tsc clean, vitest 26/26, smoke 31/31, screenshot parity 14/14; ZIP `artifacts/tugu-malang-living-store-m0-dist.zip` |
| — | M1–M6 | Belum dimulai dalam handoff | Production features / AI / actual phone/LinkTok/capture not tested. |

## 2026-12-18 — M0 Foundation / visual parity (port V2 + runtime skeleton)

- Tanggal / commit / milestone: 2026-12-18, no git repo (files only), M0.
- Tujuan & perubahan (file):
  - Port mekanis prototype V2 (`assets/reference/approved-v2/Tugu-Malang-Living-Store-3D-Prototype.html`, SHA-256 `720936fa96f5b47d57d2271bff0f445aa7a901eb6675e1050e10bff3223698b7`, tidak diubah) ke TS/Three 0.160.1 + Vite 6 (`base:'./'`), visual & 8 kamera identik; teks `storeInfo` pada papan/plakat dibaca dari `data/store.json.storeInfo`, bukan hardcode.
  - `src/rendering/{kit,environment,characters,cameraRig,storeRenderer}.ts`, `src/world/{nav,actorController}.ts` (V2 interior, 2 pulau, rak belakang hijau, kasir, props, 11 rig karakter dewasa berartikulasi, ambient itinerary, 8 shot).
  - `src/config/{types,loadData,assets}.ts`, `src/commerce/catalog.ts` (35 SKU, `pickProduct` semantik V2, `resolveSkuOffer`, `resolveStoreInfo`), `src/security/sanitize.ts` (sanitasi, klasifikasi intent, guard klaim terlarang & notasi harga).
  - `src/linktok/{parser,client}.ts` (≤16KB, 8 tipe event, tolak unknown/`server`, gift tidak dikalikan; scan port 8080–8089, reconnect 2.5s, dedupe generation).
  - `src/core/reducer.ts` (single-writer, mode EMPTY/OBSERVE/SERVE/UNKNOWN/PAUSED, `AliasRegistry` max 300/TTL 90s, cooldown 10s, antrean komentar ≤20), `src/director/{sceneValidator,localPlanner}.ts` (validasi 3 tahap schema→semantic→policy, ScenePlan v2; LocalPlanner 8 jenis plan tanpa API key), `src/scene/actionExecutor.ts` (eksekusi semua action dengan timeout/abort/cleanup), `src/audio/speech.ts` (Web Speech id-ID + caption), `src/operator/ui.ts` (DOM V2, kontrol tersembunyi sampai tap), `src/main.ts` (Runtime, loop, hook `window.__livingStore`, error WebGL).
  - `index.html` (markup/CSS V2 + favicon data:), `public/data/*.json`, `public/assets/products/*.webp` (35).
  - `tests/unit/{parser,validator,reducer,catalog}.test.ts`, `tests/integration/executor.test.ts` (26 test).
  - `scripts/{server-lib,serve,screenshots,smoke,package,compare}.py|mjs`; `evidence/*`; `artifacts/tugu-malang-living-store-m0-dist.zip` + `.sha256`.
- Command yang benar-benar dijalankan dan hasil:
  - `npx tsc --noEmit` → bersih (0 error).
  - `npx vitest run` → 5 file, 26/26 test lulus.
  - `npx vite build` → sukses; `dist/index.html` 8.991 B, `dist/assets/build/index-CUfS4DhH.js` 590.022 B, 35 webp, 4 json; total dist ±1,08 MB.
  - `node scripts/screenshots.mjs` → "Captured 2 viewports × 7 V2 shots (+dialogue candidate). PASS: full-bleed canvas, no external asset fetch, no console errors." (`evidence/screenshot-report.json`, 0 consoleErrors, 0 externalRequests; canvas bbox == stage == viewport di 432×768 dan 390×844 untuk reference & candidate).
  - `python3 scripts/compare.py` → 14 side-by-side + `evidence/comparison/metrics.json` (mean abs diff 0–255): 432×768 wide 0.36, cctv 0.57, cashier 3.06, shelf 1.74, door 0.23, storage 0.09, product 0.56; 390×844 wide 0.76, cctv 1.40, cashier 1.83, shelf 6.22, door 0.84, storage 0.05, product 0.57.
  - `node scripts/smoke.mjs` → 31/31 lulus (`evidence/smoke-report.json`): canvas penuh 432×768; kartu storeInfo (alamat/jam/kontak persis `store.json`); promo `brownies keju` → "Brownies Keju Regular Pack Rp42.000" + gambar lokal; komentar `.. alamat toko dan jam buka?` → kartu info persis; pause → "Lanjut scene"/PAUSED; sound → "Suara aktif" + caption "Selamat datang"; event room/join/gift diterima, unknown/malformed ditolak, roomCount 5/OBSERVE; menu → `[data-shot="cctv"]` → label "CAM 02 · CCTV", MANUAL; stats calls 239 / triangles 85.438 / actors 10; replayFixture 13 baris tanpa error, WS putus → roomCount null; 0 console error.
  - `python3 tools/verify_package.py` → PASS (fixtures kontekstual v0.2, storeInfo, 8 camera ID, cast caps, event seeds, SHA-256 V2, 35 SKU, graph, docs, 8 tipe LinkTok); JSON Schema ekstra SKIP (jsonschema tidak terpasang).
  - `npm run package:zip` → `artifacts/tugu-malang-living-store-m0-dist.zip`, 613.555 B, 45 file, SHA-256 `d4a86674b8451e004bf566c67e82390b362b0e6034e4080998bfe0cddc622cc4` (`artifacts/tugu-malang-living-store-m0-dist.zip.sha256`).
- Screenshot V2 vs candidate 432x768, 390x844; actual device/capture profile & metrik:
  - `evidence/reference/ref-*.png` (14), `evidence/candidate/cand-*.png` (16, termasuk `dialogue`), `evidence/comparison/<vp>-<shot>-side-by-side.png` (14) + `metrics.json`.
  - Profil uji: desktop headless Chrome 156 (SwiftShader software WebGL), viewport 432×768 & 390×844, DPR 1. BUKAN bukti HP fisik; tidak ada capture TikTok/LinkTok nyata.
- Keputusan / asumsi baru:
  - Port dipertahankan sebagai modul TS terpisah; `window.__livingStore` dipakai untuk test/evidence; `onExposure` baru hook (pencatatan paparan M2); LocalPlanner dipakai untuk semua plan tanpa AI key; `dialogue` shot tersedia di candidate (prototype tidak punya capture pembanding untuk shot ini).
  - `scripts/compare.py` ditambahkan agar metrik visual dapat direproduksi.
- Bug / risiko / gate belum lulus:
  - **Gate M0 belum lulus penuh**: belum ada uji di Android fisik dengan LinkTok (import ZIP, `/scene/`, WebSocket loopback, TikTok screen share), belum ada uji capture; belum ada API AI/gateway (di luar M0); angka timing load 19,5s / kartu promo 5,7s / info 5,0s dan 239 draw calls / 85k triangle adalah angka SwiftShader desktop, bukan benchmark HP; belum uji 4 jam; belum ada git commit.
  - Perbaikan selama M0: `npc-5/6` sempat tampil di awal (kini hanya kasir, pramuniaga, npc-1..4 aktif); favicon 404; spasi jam pada kartu storeInfo; tombol suara/menu terhalang canvas sebelum tap (test tap dulu); `classifyIntent` membuang prefix `..`.
- Build ZIP / checksum / langkah verifikasi:
  - ZIP: `artifacts/tugu-malang-living-store-m0-dist.zip` (613.555 B, 45 file, root `index.html`, `assets/`, `data/`), SHA-256 di atas.
  - Langkah uji HP (belum dieksekusi): (1) salin ZIP ke HP, ekstrak ke folder mis. `tugu-scene/` (pastikan `index.html` di root folder); (2) buka LinkTok → pilih/import folder `index.html` sebagai halaman scene; (3) pastikan LinkTok melayani `/scene/` di loopback dan aktifkan WebSocket loopback (port 8080–8089); (4) buka halaman scene di browser HP, tap layar untuk memunculkan kontrol, uji `Suara aktif`, `Kamera`, `MANUAL`, tombol promo/info/telepon/kurir/pengunjung; (5) uji komentar `.. halo` dari LIVE dan cek label `CAM 0x` serta caption; (6) cek layar penuh portrait tanpa letterbox dan tanpa fetch eksternal (mode pesawat + Wi-Fi lokal); (7) catat device, Android/Chrome version, FPS, hasil ke PROGRESS.
- Next action (satu milestone):
  - M0 → minta owner review bukti (screenshots, smoke, ZIP) dan uji HP/LinkTok; setelah gate M0 disetujui, mulai **M1 (world dinamis: pool/populasi variabel, siklus masuk/keluar, interaksi multi-turn NPC, event family, acceptance 10 menit docs/11)** tanpa mengubah visual V2 dan tanpa mengubah scope/teknologi kecuali blocker nyata dilaporkan dulu.

## 2026-12-18 — Uji HP fisik (TECNO LH6n, Android 14) via adb lokal

- Perangkat: TECNO LH6n (TECNO-LH6n), Android 14, layar 720×1640, density 320 (viewport CSS Chrome 360×728 karena address bar), Chrome 159.0.8154.58, GPU ANGLE (ARM, Mali-G52 MC2, OpenGL ES 3.2). LinkTok `com.ferdifir.linktok` terpasang.
- Metode: tanpa Artemis; `adb` lokal + `adb forward` + CDP Chrome (`/tmp/cdp.mjs`) + WS host ke `/live`. Dist M0 dipasang ke folder scene LinkTok via `run-as com.ferdifir.linktok` (setara import; scene lama `scene-test.html` 740.500 B di-backup ke `/tmp/linktok-scene-backup.tar`, lalu diganti `index.html` 8.991 B + `assets/` + `data/`).
- Hasil yang terverifikasi (bukti di `evidence/device/`):
  - LinkTok server aktif di `127.0.0.1:8080` (mode simulasi ON). Via `adb forward tcp:18080 tcp:8080`: `/scene/` → 200 `text/html` 8.991 B; `assets/build/index-CUfS4DhH.js` → 200 590.022 B; `data/store.json` → 200; `assets/products/regular-brownies-keju.webp` → 200 `image/webp`; `/live` → 101 upgrade (WS dari host: `OPEN`, menerima `{"type":"room",...,"count":54}`).
  - Chrome HP membuka `http://127.0.0.1:8080/scene/`: judul "Tugu Malang — Living Store 3D", canvas 360×728 CSS = viewport penuh (x0 y0), DPR 2, drawing buffer 450×910, DOMContentLoaded 608 ms / load 612 ms, **59,6 fps** (179 frame / 3.003 ms rAF), stats 222 draw calls / 76.688 triangle, semua resource dari `/scene/` (tanpa fetch eksternal). Screenshot: `chrome-load-12s.png`.
  - Kartu Info Toko tampil di HP dengan alamat/jam/kontak persis `store.json`; caption Mbak Nara jawaban lengkap. Screenshot: `phone-storeinfo-card.png` (CAM 05 · PINTU).
  - Scene dinamis berjalan di HP: promosi "Special Edition Bakpia" (CAM 03 · KASIR, kartu produk + gambar lokal), "Telepon · Manajer fiktif" (Nara memegang telepon), auto director berganti shot. Screenshot: `phone-comment-storeinfo.png`, `phone-controls-visible.png`.
  - Tap layar HP memunculkan kontrol (AUTO, Suara mati, Kamera ☰): `controls.className` berubah `hide` → `""`; screenshot `phone-controls-visible.png`.
  - WS LinkTok end-to-end di HP: setelah `#wsBtn` ditekan → status "Terhubung ke LinkTok :8080 • simulasi visual", `connection.ws=open`, mode OBSERVE. Event `{"action":"test","type":"comment","message":".. alamat toko dan jam buka?"}` dikirim host → LinkTok broadcast `{"type":"comment","username":"@sari","message":".. alamat toko dan jam buka?"}` → scene menerima & melayani (`service-local-11`, CAM PINTU, caption "MBAK NARA | Toko kami di Jalan Raya Gending, 50 M Barat Pabrik Sasa, pas depan Puskesmas Gending, selatan jalan. Buka Setiap Hari 08.00–20.30 WIB…", kartu Info Toko tampil).
- Temuan / blocker dari HP:
  - **Freezer OS (HiOS/TECNO)**: saat Chrome di foreground, proses LinkTok masuk cgroup `5:freezer:/frozen`; HTTP `/scene/` dan `/live` berhenti merespons (koneksi menggantung) sampai LinkTok dibawa ke foreground. Whitelist `dumpsys deviceidle whitelist +com.ferdifir.linktok` + appops background allow belum mencegah. Untuk live nyata perlu autostart + battery unrestricted + kunci di recent apps (sesuai peringatan footer LinkTok), atau uji mekanisme lain; ini risiko operasional nyata.
  - Address bar Chrome memakan ±96 px atas layar (viewport 360×728 dari 720×1640); canvas memenuhi viewport web, bukan seluruh layar fisik. Tombol Fullscreen belum teruji via sentuhan.
  - Menu "Kamera ☰" belum berhasil dibuka lewat `adb shell input tap` otomatis (kontrol sempat auto-hide); verifikasi buka panel kamera via sentuhan masih perlu manual/ulang.
  - Web Speech/TTS belum diverifikasi audible di HP; belum ada uji TikTok LIVE screen share/capture nyata; belum uji 4 jam.
  - Catatan desain: `mode` tetap OBSERVE saat scene hasil komentar sedang berjalan (pendingComments sudah dikonsumsi); kandidat penyempurnaan M1.
- Next action: owner putuskan gate M0 (bukti visual + smoke + uji HP di atas); lanjut M1 setelah gate.

## Template catatan sesi (append)
- Tanggal / commit / milestone:
- Tujuan & perubahan (file):
- Command yang benar-benar dijalankan dan hasil:
- Screenshot V2 vs candidate 432x768, 390x844; actual device/capture profile & metrik:
- Keputusan / asumsi baru:
- Bug / risiko / gate belum lulus:
- Build ZIP / checksum / langkah verifikasi:
- Next action (satu milestone):
