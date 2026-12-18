# Progress

| Tanggal | Tahap | Status | Bukti |
|---|---|---|---|
| 2026-12-18 | Handoff v0.1 | Superseded oleh v0.2 | 35 SKU transcribed, source crops; package/schema checks |
| 2026-12-18 | Prototype V2 | **Visual approved by owner** | Exact self-contained HTML bundled in assets/reference/approved-v2; Chromium portrait 432×768 & 390×844 smoke test; camera, info, motion, Brownies Keju Rp42.000, no external asset fetch. No actual HP test. |
| 2026-12-18 | Handoff v0.2 | Revised requirements & contracts | Visual locked to approved V2; docs/11 dynamic cast, multi-character events, store info, updated camera/fixture/schema; PASS tools/verify_package.py (stdlib + Draft202012 JSON Schema; contextual fixture checks), exact V2 SHA-256, zip integrity verified. |
| 2026-12-18 | M0 Foundation / visual parity | **Implemented; awaiting owner gate to M1** (no physical HP/LinkTok/capture test yet) | V2 ported to TS/Three modules, `/scene/` relative dist, LinkTok parser + ScenePlan v2 validator + LocalPlanner + executor; tsc clean, vitest 26/26, smoke 31/31, screenshot parity 14/14; ZIP `artifacts/tugu-malang-living-store-m0-dist.zip` |
| 2026-12-18 | M1 Living world | **Implemented + diuji di HP LinkTok nyata; gate tinggal review owner** | Population controller + reducer lifecycle, seeded scheduler 10 family, 6 event baru, proxy viewer ≤4; tsc clean, vitest 33/33, smoke 31/31, screenshot parity 14/14, simulasi seeded 10 menit lulus; HP TECNO LH6n: 59,2 fps, 10 family, occupancy 3–6, proxy aktif, komentar `/live` dilayani, 0 console error; ZIP `artifacts/tugu-malang-living-store-m1-dist.zip` (SHA-256 `e7177b20…`) |
| 2026-12-19 | M2 Commerce & presentation | **Implemented + evidence lokal; uji HP M2 & gate belum** | Resolver deterministik 35 SKU (budget bundler, compare, theme, unknown-fact jujur), exposure debt ≥6s, 7 build theme, reporting 8 event, storeInfo berkala 2–4 menit + cadence promo 60–90s; tsc clean, vitest 62/62, smoke 35/35, screenshot parity 14/14, simulasi 60 menit 35/35 SKU; ZIP `artifacts/tugu-malang-living-store-m2-dist.zip` (SHA-256 `38bbc490…`) |
| — | M3–M6 | Belum dimulai | Production features / AI / actual phone/LinkTok/capture not tested. |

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

## 2026-12-18 — M1 Living world (population controller, scheduler, event families)

- Tanggal / commit / milestone: 2026-12-18, diimplementasikan di atas commit M0 `726ccc0` (M1 di-commit terpisah setelah entri ini), M1. Owner memerintahkan mulai M1 setelah review M0; gate M0 HP/LinkTok belum ditutup penuh, sehingga M1 dianggap implementasi lokal + bukti desktop, belum gate lulus.
- Tujuan & perubahan (file):
  - `src/config/types.ts`: `ActorState` + `dwellUntil`, `facing`, `proxySeenAt`; `PopulationState` (cap, targetNonStaff, nextArrivalAt, reservedSlots, nextRecomputeAt, rngState, moving); `PopulationEvent` (`pop_enter`/`pop_exit`/`pop_move`); `WorldState.population`, `active.actors`.
  - `src/world/population.ts` (baru): controller populasi murni — `BROWSE_SPOTS` (13 spot berdampingan unik dengan facing), `STAFF_ROLES`, `EXITABLE_ROLES`, `createPopulationState`, `createProxyActors` (`visitor-1..4`, role `viewer_proxy`), `populationTick`: presence mapping (room fresh/zero, alias proxySlot TTL), admission/exit/move, recompute target 12–25s, dwell 25–120s, arrival cooldown 4–12s, satu transisi batas per waktu, tidak ada transisi saat `active` scene berjalan; RNG seeded (FNV-1a + LCG).
  - `src/core/reducer.ts`: `createInitialState` membatasi aktor awal sesuai cap quality (4/6/8), menyemai spot unik npc-1..4 + proxy; `ReducerEnv` + `characters`; action `tick.simTimeMs`, `start_scene.actors`, `actor_patch.generation`, `pop_done` (`arrived|moved|left`); join/comment melampirkan alias ke slot proxy (`attachProxyAlias`); generation naik saat reuse/exit, generation stale diabaikan, lifecycle `leaving`→`inactive` lewat `pop_done`.
  - `src/director/localPlanner.ts`: family baru `bos`, `tukar_uang`, `dua_pengunjung`, `salah_label`, `toko_tenang`, `browse`; helper `canBuild`, kapasitas/spot bebas, keluar NPC bila penuh; multi-turn dialog + gesture + kamera `dialogue`; data harga/storeInfo tetap dari resolver katalog/store.
  - `src/director/localScheduler.ts` (baru): `LocalScheduler` seeded bag 10 family (bukan playlist tetap), tanpa repeat langsung, filter `canBuild`, cadence info toko ≥100s / promo ≥55s / family sama ≥22s, `noteFinished` gap 4–6s.
  - `src/world/nav.ts`: node `staff_station` staff-only. `src/world/actorController.ts`: rig proxy `Pengunjung #1..4` + `browseAt(actorId, spotId, simTime)` pose browse 6s menghadap spot. `src/director/sceneValidator.ts`: hitung `reserved/entering/active/leaving` ke kapasitas, izinkan aktor `reserved` masuk tanpa double-count. `src/scene/actionExecutor.ts`: hook `onActorLifecycle` + waypoint.
  - `src/main.ts`: scheduler menggantikan PLAYLIST tetap; `handlePopulationEvent` (pop_enter→`actors.enter`→`browseAt`→`pop_done arrived`; pop_move→`moveTo`→browse→`pop_done moved`; pop_exit→`actors.exit`→`pop_done left`) dengan cek generation + cleanup error; hook `window.__livingStore` + `startEvent`, `setRoom`, `setQuality`, `schedulerHistory`.
  - `tests/unit/population.test.ts` (baru, 4 test): staff persisten/cap/spot unik/drain quality 6→4 + generation; presence burst 100 join + duplikat + room 50 → proxy ≤4 + room 0 → proxy keluar via `pop_exit`; stale generation ditolak; determinisme seed sama/beda.
  - `tests/integration/m1-simulation.test.ts` (baru, 3 test): simulasi seeded 10 menit (medium, low, quality 6→4) memakai reducer + validator + planner + scheduler asli.
  - `scripts/package.mjs`: arg versi ZIP (`m1` default) agar artefak M0 tetap utuh; `package.json`/`package-lock.json` versi `0.2.0-m1`.
- Command yang benar-benar dijalankan dan hasil:
  - `npx tsc --noEmit` → bersih (0 error).
  - `npx vitest run` → 7 file, **33/33 lulus** (termasuk 3 simulasi 10 menit seeded dan 4 test population).
    - Simulasi medium: 0 plan invalid, 0 cap breach, 0 spot duplikat, 0 teleport, occupancy mencakup 2 / 3–4 / 5–6, ≥6 family (store_info, promo, toko_tenang, ≥3 dari phone/bos/tukar_uang/dua_pengunjung/delivery), ≥2 multi-turn, ≥4 shot termasuk dialogue, ≥2 pop_enter & ≥2 pop_exit, staff tetap aktif. Low: occupancy ≤4 dan ≥2 distinct. Quality 6→4: tersisa ≤4 aktor, staff tetap.
  - `npx vite build` → sukses; `dist/index.html` 8.991 B, `dist/assets/build/index-C1Ut4QDd.js` 609.440 B (gzip 164.92 kB).
  - `node scripts/screenshots.mjs` → "Captured 2 viewports × 7 V2 shots (+dialogue candidate). PASS: full-bleed canvas, no external asset fetch, no console errors." (`evidence/screenshot-report.json`, 0 error, 0 external request).
  - `python3 scripts/compare.py` → 14 side-by-side; mean abs diff 432×768: wide 4.36, cctv 1.96, cashier 3.11, shelf 5.57, door 1.66, storage 0.09, product 0.66; 390×844: wide 0.64, cctv 1.36, cashier 3.01, shelf 5.53, door 0.72, storage 0.09, product 0.50. Tidak ada downgrade terlihat; perbedaan kecil akibat aktor/proxy dinamis di scene (V2 reference statis).
  - `node scripts/smoke.mjs` → 31/31 lulus (`evidence/smoke-report.json`): canvas penuh, storeInfo exact, promo Brownies Keju Rp42.000, komentar info toko, pause, TTS unlock, event LinkTok, menu kamera, fixture replay; stats calls 239 / triangles 85.438 / actors 14 (sebelumnya 10, kini termasuk 4 rig proxy); 0 console error.
  - Runtime browser headless (Chrome SwiftShader, 216×384, `setQuality('low')` setelah t≈4s): scheduler memilih `store_info` pada simTime 12,03s dan selesai tanpa error; saat quality turun 6→4 satu NPC fiksi memasuki lifecycle `leaving` via `pop_exit` dengan rig aktif; 0 console/page error. Catatan: software rendering sangat lambat (±0,1× real-time), jadi simulasi waktu panjang dibuktikan lewat test seeded, bukan wall-clock browser.
  - `node scripts/package.mjs m1` → `artifacts/tugu-malang-living-store-m1-dist.zip`, 618.836 B, 45 file, SHA-256 `dcf89699243e8b2610af062c1b080d926cc6320ce5b410bee544c374d74cb401` (+ `.sha256`).
  - `python3 tools/verify_package.py` → PASS (fixtures kontekstual, storeInfo, 8 camera ID, cast caps, event seeds, SHA-256 V2, 35 SKU, docs, 8 tipe LinkTok).
- Screenshot V2 vs candidate 432x768, 390x844; actual device/capture profile & metrik:
  - `evidence/reference/ref-*.png` (14), `evidence/candidate/cand-*.png` (16 termasuk `dialogue`), `evidence/comparison/*` (14) + `metrics.json`. Profil tetap desktop headless Chrome SwiftShader, DPR 1 — bukan bukti HP.
  - Bukti runtime M1 tambahan: `/tmp/m1-runtime.json` (di luar repo; ringkasan di atas). Tidak ada screenshot HP M1, tidak ada capture TikTok/LinkTok M1.
- Keputusan / asumsi baru:
  - Population controller murni di reducer (single-writer) agar deterministik dan dapat diuji seeded; transisi aktual (enter/move/exit) dijalankan `main.ts` lewat ActionExecutor/ActorController dan dikonfirmasi `pop_done` dengan generation.
  - Proxy viewer hanya lahir dari alias join/comment (bukan dari room count saja) dan dibatasi `maxViewerProxies=4`, alias `Pengunjung #N`, TTL 90s; room 0 mengakhiri proxy lewat exit lifecycle.
  - Scheduler seeded bag menggantikan PLAYLIST tetap; `store_info`/`promo` tetap punya cadence minimum; `startEvent` manual tetap tersedia untuk QA/operator.
  - Spot browse unik + node `staff_station` staff-only; aktor `reserved` dihitung sekali di validator.
- Bug / risiko / gate belum lulus:
  - **Gate M1 belum lulus penuh**: acceptance docs/11 mensyaratkan uji room 0→positive silent→comment→0→unknown, preemption saat actor masuk/telepon/prop, queue/paths penuh, dan bukti di HP/LinkTok nyata. Yang sudah otomatis: burst 100 join + repeat + room 0 + proxy cap/TTL registry, stale generation, quality 6→4, no cap/spot/teleport di simulasi 10 menit, multi-turn/dialogue. Belum diuji khusus: preemption actor saat plan aktif, jalur penuh/path collision nyata, dan seluruh siklus di perangkat fisik.
  - Runtime browser hanya membuktikan awal `pop_exit` (aktor `leaving`) dan pemilihan scheduler; penyelesaian `pop_done left`/`arrived`/`moved` di rig nyata belum teramati dalam wall-clock karena SwiftShader lambat — perlu uji HP (59,6 fps) atau sesi lebih panjang.
  - Visual V2 tetap; proxy/tambahan aktor dapat menambah draw call (smoke 239 vs 222 calls di HP M0) — perlu cek performa HP setelah update LinkTok.
  - Belum ada uji HP M1, TTS audible, capture, 4 jam soak; LinkTok di HP masih berisi dist M0.
- Build ZIP / checksum / langkah verifikasi:
  - ZIP M1: `artifacts/tugu-malang-living-store-m1-dist.zip` (618.836 B, 45 file, root `index.html`, `assets/`, `data/`), SHA-256 di atas; M0 ZIP tetap disimpan.
  - Langkah uji HP M1: impor/ekstrak ZIP M1 ke folder scene LinkTok (ganti `index.html`+`assets/`+`data/`), buka `/scene/` di Chrome HP, biarkan AUTO ±2–3 menit untuk melihat pergantian populasi & family lokal (telepon/bos/tukar uang/dua pengunjung/salah label/toko tenang), kirim komentar `..` via simulasi LinkTok, uji room 0/positive, tombol manual, lalu catat hasil di PROGRESS. Pastikan LinkTok tidak di-freeze OS saat Chrome foreground (temuan M0).
- Next action (satu milestone):
  - Minta review owner atas bukti M1 lokal (test 33/33, simulasi 10 menit, screenshot parity, runtime headless) dan lakukan uji HP/LinkTok M1 untuk menutup gate M1; setelah gate disetujui, lanjut **M2 (commerce & presentation)** tanpa mengubah visual V2.

## 2026-12-18 — Uji dist M1 di HP fisik + LinkTok nyata (TECNO LH6n)

- Perangkat/metode: TECNO LH6n Android 14, Chrome 159.0.8154.58 (viewport 360×728, DPR 2, buffer 450×910), `adb` lokal + CDP (`/tmp/cdp.mjs`) + WS host ke `/live`; tanpa Artemis. Dist M1 diekstrak ke `files/scene` LinkTok via `run-as com.ferdifir.linktok tar`, LinkTok Mode simulasi ON + server port 8080, `/scene/` dan `/live` diuji via `adb forward`.
- Bug nyata yang ditemukan di HP dan diperbaiki:
  1. **Aktor tidak pernah "sampai" tujuan**: `ActorController.update` memanggil `updateCharacterRig` tanpa memberi tahu `arrivalWaiters`, sehingga `enter/move/exit` promise menggantung; akibatnya aktor bisa `leaving` selamanya dan `pop_done` tidak pernah dikirim. Fix: `update()` melacak `wasWalking && !rig.target` lalu `resolveArrival(id)` (`src/world/actorController.ts`).
  2. **Timeout langkah gerak terlalu pendek**: kecepatan jalan 0,83 unit/detik, jarak gudang→pintu 13,38 m (≈16 detik) sedangkan timeout exit 9 detik → scene `bos`/`delivery` gagal `step timeout` (terlihat di log HP `[scene] story-local-2 failed: step timeout`, `[scene] delivery-local-8 failed: step timeout`). Fix: kecepatan non-staf 1,15 (`src/rendering/characters.ts`), timeout move/enter/exit disesuaikan (move 12000, enter 10000, exit 14000 ms; tetap ≤15000 dan total ≤45s), dan saat kapasitas penuh planner **defer** (bukan memaksa exit di dalam plan) agar total timeout tetap valid.
- Hasil uji akhir di HP (build `index-PclIW3rD.js`):
  - Load halaman `/scene/` dari LinkTok loopback: title "Tugu Malang — Living Store 3D", canvas 360×728 = viewport penuh, DOM 835 ms / load 856 ms, semua resource dari `/scene/`, **59,2 fps** (rAF 3 detik), 14 aktor (2 staf + 4 NPC + 2 special + 4 proxy), cap medium 6.
  - WS LinkTok: tombol `LinkTok: hubungkan` → `ws=open`, mode OBSERVE; `/live` menerima handshake dan event simulasi; komentar nyata `{action:"test",type:"comment",message:".. alamat toko dan jam buka?"}` dari host → scene menjalankan `service-local-5`, shot `door`, caption alamat lengkap, kartu Info Toko tampil (`infoVis=true`), 0 error.
  - Presence: 4 join (`@viewer1..4`) → alias `Pengunjung #N`, proxy `visitor-1..4` masuk `active_browse` (maks teramati 3), room 0 via `setRoom(0)` → mode EMPTY dan proxy keluar, `setRoom(8)` → OBSERVE.
  - Populasi & scheduler: occupancy berubah mencakup **3, 4, 5, 6**; NPC keluar/masuk dengan generation naik (npc-2/3/4 `inactive:g2`), tidak ada aktor macet `leaving`; 8–10 family berbeda muncul otomatis dalam 2–4 menit (`phone`, `delivery`, `toko_tenang`, `tukar_uang`, `store_info`, `browse`, `promo`, `dua_pengunjung`, `salah_label`, `bos`), shot bervariasi (`wide`, `shelf`, `cashier`, `door`, `dialogue`, `product`), **0 warning/error console** setelah perbaikan.
  - Bukti screenshot HP: `evidence/device/m1-phone-wide.png`, `m1-phone-dialogue.png`, `m1-phone-proxies.png`, `m1-phone-service.png`; data sampel `/tmp/phone-m1-watch3.json` (di luar repo).
- Command verifikasi setelah fix: `npx tsc --noEmit` bersih; `npx vitest run` **33/33 lulus**; `npx vite build` sukses (`dist/assets/build/index-PclIW3rD.js` 608.951 B); `node scripts/package.mjs m1` → `artifacts/tugu-malang-living-store-m1-dist.zip` 618.712 B, 45 file, SHA-256 `e7177b20bbc032c0e4da65da123b62a6cc6493291988b3035f5fedf37c94e189`; `python3 tools/verify_package.py` PASS.
- Catatan/risiko tersisa: pada HP, curl host ke `/scene/` bisa hang saat proses LinkTok di-freeze OS di background (temuan M0 tetap berlaku; membawa LinkTok ke foreground lalu kembali ke Chrome memulihkan sesi tanpa reload). Perubahan kecepatan jalan non-staf 0,83→1,15 hanya memengaruhi animasi gerak (shot statis V2 tidak berubah); screenshot desktop/compare tidak diulang setelah perubahan ini. Uji 4 jam, TTS audible, dan capture TikTok belum dilakukan.
- Next action: review owner bukti M1 (HP + test 33/33 + ZIP baru); setelah gate M1 disetujui lanjut M2.

## 2026-12-18 — Perbaikan overlap karakter & dialog terpotong (temuan owner di HP)

- Masalah yang dilaporkan owner: (1) karakter bisa berhenti di titik yang sama sehingga tampak menyatu; (2) saat suara aktif, penjelasan terpotong diganti dialog/suara lain sebelum selesai.
- Perubahan:
  - `src/director/localPlanner.ts`: helper `spotTaken`/`pickSpot` — `tukar_uang`, `dua_pengunjung`, `visitor` memilih spot kosong (tidak menimpa aktor lain); `finish()` menghitung timeout bicara dari panjang teks (`100 ms/char + 600`, clamp 2500–14000) sehingga selaras dengan TTS HP (~97 ms/char); total tetap ≤45s (enter 9000, move gudang 11000, exit tukar/bos 8000–9000, store_info 15000).
  - `src/audio/speech.ts`: `speak()` kini mengembalikan Promise yang resolve saat `utterance.onend/onerror` (atau durasi caption saat suara mati); teks >110 karakter memakai rate minimal 1.4; `cancel()` menyelesaikan promise pending.
  - `src/scene/actionExecutor.ts`: step `speak`, `phone_voice`, `store_info` menunggu speech selesai sebelum lanjut/clear kartu; tidak ada lagi batas holdMs tetap yang memotong kalimat.
  - `src/main.ts`: tombol suara tidak memutar sapaan pembuka jika scene sedang aktif (tidak memotong dialog berjalan).
  - `src/world/actorController.ts`: soft separation antar aktor aktif (min 0.5 unit, kasir anchored) dan pramuniaga tidak memilih node itinerary yang sedang ditempati aktor lain.
- Verifikasi aktual:
  - `npx tsc --noEmit` bersih; `npx vitest run` **33/33 lulus**; `npx vite build` sukses (`index-BOx-OiRI.js`).
  - Uji HP (TECNO LH6n, Chrome, build `index-BOx-OiRI.js`): `store_info` dengan suara aktif — kalimat pembuka + info toko berjalan penuh; caption & kartu Info Toko bertahan ±14,6 detik sampai TTS selesai (sebelumnya terpotong ±6,9 detik), scene selesai setelah suara habis, tidak ada dialog lain menimpa.
  - Uji HP 90 detik dengan trigger `tukar_uang`, `dua_pengunjung`, `bos`, `salah_label`, `promo`: jarak minimum antar aktor aktif **0,486 unit** (ambang 0,5), 0 sampel pasangan <0,35, 0 duplikat waypoint non-staf, 0 error.
  - ZIP diperbarui: `artifacts/tugu-malang-living-store-m1-dist.zip` 619.439 B, 45 file, SHA-256 `867b3a6aa5a8989b69dc59c3373d74116b20d4c7c624326d21d7e57fc5c25cba`.
- Catatan: perubahan rate bicara hanya untuk teks panjang (>110 karakter, minimal 1,4) agar penjelasan panjang selesai dalam batas 15 detik per step; belum diuji pada perangkat TTS lain.

## 2026-12-19 — M2 Commerce & presentation (resolver, exposure, themes, reporting, storeInfo cadence)

- Tanggal / commit / milestone: 2026-12-19, working tree di atas `89a0c15` (M1 tip), milestone **M2 Commerce & presentation** (docs/06 + docs/11 info/cadence). Versi `0.2.0-m2`.
- Tujuan & perubahan (file):
  - `src/commerce/resolver.ts` (baru): `CommerceResolver` deterministik — `extractSignals` (budget/token/category/quantity/peopleHint/variety), `matchProductsByName` (pack/type gating agar "keju" bakpia tidak mencuri "brownies keju", alias coklat/cokelat, ting ting), `parseBudget` (Rp50.000 titik-ribuan, N ribu/rb/k, "rp/budget NNNN"), `bundleWithinBudget` (enumerasi multiset qty 1–10 per SKU ≤10 kotak, budget ≤ cap 200k langkah; ranking: flavour diminta → purePhrase → relevansi → variasi (bila diminta) → total terdekat ≤ budget → distinct → kotak/ item lebih sedikit → key stabil), jawaban `unknown_sku` (daftar alternatif), `ambiguous_pack` (Mini+Regular), compare mini vs regular, detail, rekomendasi, order_help, greeting/social/clarify, **fakta tak diketahui**: alergen/bahan, umur simpan, stok → "cek ketersediaan saat memesan" (tanpa "ready stock"), "Alergi kacang" tidak menyatakan aman, "Tahan berapa hari?" jujur belum ada data, "untuk N orang" → klarifikasi `quantity_clarify` + catatan kotak bukan porsi (tidak memaksa N kotak). **Teks bicara tanpa notasi harga** (harga hanya di kartu); `extraLines` untuk baris lanjutan (alternatif, catatan porsi, status harga referensi).
  - `src/commerce/exposure.ts` (baru): `EXPOSURE_MIN_VISIBLE_MS=6000`, `ExposureTracker` (`record` hanya ≥6s, `debtScore` = 100/(1+count) + waktu sejak tampil + kategori belum terwakili + tiebreak seeded, `ranked`, `topDebt`, `coverage`, `missing`, `absorb`).
  - `src/commerce/themes.ts` (baru): 7 build theme (`budget_mini`, `regular_gift`, `bakpia_variety`, `compare_pack`, `occasion`, `pair_complement`, `choose_yourself`), `pickThemeForDebt` (tema sesuai kategori SKU ber-debt tertinggi, seeded, tanpa ulang tema sama; `choose_yourself` tidak pernah mendahului forced product), `composeTheme` memutar SKU yang belum pernah tampil lebih dulu (coverage).
  - `src/commerce/reporting.ts` (baru): `ReportingLog` 8 event docs/06 (`offer_resolved`, `product_exposure_started`, `product_exposed`, `service_ack`, `service_completed`, `cta_displayed`, `cart_draft`, `ai_fallback`) berisi sessionId, skuIds, intentClass, durationMs; tanpa teks mentah; `aggregate()` mencatat `cta_displayed` bukan click/order/GMV.
  - `src/core/reducer.ts`: action `exposure_record` (satu-satunya penulis `WorldState.exposure`, abaikan <6000 ms).
  - `src/scene/actionExecutor.ts`: `offer` memegang kartu 7000 ms, `onExposureStart` (render terkonfirmasi) dan `onExposure` (min(hold,6000)) setelah hold selesai; `showProduct(hero, offer)`; `resolveOffer` untuk path `offerId`.
  - `src/operator/ui.ts` + `index.html`: kartu produk hero kini `#productTotal` (Total Rp … · sisa Rp … untuk multi-item/budget), `#productMore` (baris item tambahan), `productBaseLabel` (label referensi pricelist, disembunyikan saat total tampil), `productLookup`.
  - `src/director/localPlanner.ts`: `resolveIntent`, `buildService`, `buildTheme(state, requestId, themeId?)`, `debtOrder`, `buildPromo` query → resolver (promo ambiguitas pakai hero Regular, ucapan tetap sebut Mini & Regular), `buildStoreInfo(topic)`, baris `extraLines` jadi step `speak` terpisah (maks 2 bila ada offer, total ≤45s), `startPlan` publik.
  - `src/director/localScheduler.ts`: forced product beat saat ≥60s tanpa produk (tanpa throttle promo/store_info), prompt ask-help `choose_yourself` saat ≥60s tanpa promo/layanan, info toko periodik `showInfoIntervalMs` (2–4 menit, jitter seeded) saat tidak dilayani; forced beat tetap menghormati `pendingComments` (antrean layanan).
  - `src/main.ts`: `ExposureTracker` + `ReportingLog` wired (sessionId `session-<ts>`, `service_ack`, `offer_resolved`, `service_completed`, `product_exposure_started`, `product_exposed`), `resolvedOffers` map (cap 24), `productLookup`, API window `reporting()/reportAggregate()/resetReport()/startTheme()/exposure()`, `ui.showProduct(product, offer)`, kartu info periodik 2–4 menit.
  - `src/config/types.ts`: `ResolvedOffer{remainderIDR?, style?, label?}`, `ServiceDraft{extraLines?}`, `SanitizedIntent.service`.
  - `src/security/sanitize.ts`: `parseBudget` menerima `Rp50.000`.
  - Test: `tests/unit/commerce.test.ts` (16 golden docs/06: 35 SKU integer, alias, ambiguitas pak, budget 100k 3 box variety, 65k 2 box, 50k prefer brownies keju (2× mini 44k / regular 42k), 10k, "untuk 3 orang", alergi, umur simpan, stok, compare, unknown SKU, speech tanpa notasi harga, classifyIntent, available=false dihormati, promo ambiguitas → hero Regular); `tests/unit/reporting.test.ts` (6: exposure ≥6s, rotasi debt, kategori, coverage, 8 event + agregat tanpa klik/order, reset); `tests/integration/m2-simulation.test.ts` (5: 30–60 menit simulasi deterministik — 0 plan invalid, 0 speech berharga, 0 forbidden claim, semua **35 SKU** ter-cover, max gap produk ≤90s, cadence promo 60–90s & info 2–4 menit, intent layanan tervalidasi); `tests/integration/executor.test.ts` tambah 2 test (bundle card menyimpan `offer` + total, exposure hanya setelah 6s; cancel dini tidak dihitung).
  - `scripts/m2-evidence.mjs` (baru) + `evidence/m2/*.png` + `m2-evidence-report.json`; `scripts/smoke.mjs` tambah 4 check M2; `package.json`/`package-lock.json` → `0.2.0-m2`.
- Command yang benar-benar dijalankan dan hasil:
  - `npx tsc --noEmit` → bersih (exit 0).
  - `npx vitest run` → **10 file, 62/62 test lulus** (sebelumnya 33; +16 commerce, +6 reporting, +5 m2-simulation, +2 executor).
  - `npx vite build` → sukses; `dist/index.html` 9.259 B, `dist/assets/build/index-a18j8Whp.js` 643.089 B (gzip 175 kB), 35 webp, 4 json.
  - `node scripts/smoke.mjs` → **35/35 lulus** (`evidence/smoke-report.json`): 31 check M0/M1 tetap + 4 M2 (kartu bundle multi-item dengan baris Total/sisa, klarifikasi "untuk 3 orang" di caption, speech tanpa notasi harga, `reportAggregate` merekam offer_resolved & product_exposure_started); timing desktop SwiftShader load 17,5 s / kartu promo 10,9 s / info 4,2 s; stats 239 calls / 85.438 triangle / 14 aktor; 0 console error.
  - `node scripts/screenshots.mjs` → "Captured 2 viewports × 7 V2 shots (+dialogue candidate). PASS: full-bleed canvas, no external asset fetch, no console errors."
  - `python3 scripts/compare.py` → 14 side-by-side + `evidence/comparison/metrics.json` mean abs diff (0–255): **432×768** wide 0.51, cctv 1.07, cashier 2.61, shelf 4.90, door 0.45, storage 0.06, product 0.60; **390×844** wide 0.30, cctv 0.91, cashier 1.99, shelf 3.66, door 0.64, storage 0.05, product 0.50 — semua ≤ metrik M1 (tidak ada regresi visual; baseline V2 tidak diubah).
  - `node scripts/m2-evidence.mjs` → **12/12 lulus** (`evidence/m2/m2-evidence-report.json`): kartu bundle 100k 3 box variety (3 SKU, baris Total), ambiguitas Brownies Keju (Mini+Rp22.000 & Regular Rp42.000, ucapan "Mau Mini atau Regular?"), compare brownies keju, budget 10k tanpa kartu + ucapan jujur tanpa "diskon", info toko persis, exposure hanya setelah ≥6s (started 1 → exposed 1 durationMs 6000), `offer_resolved` membawa SKU array. Screenshot: `evidence/m2/offer-budget-100k-3box-variety.png`, `offer-ambiguous-brownies-keju.png`, `offer-compare-brownies-keju.png`.
  - `node scripts/package.mjs m2` → `artifacts/tugu-malang-living-store-m2-dist.zip` **629.375 B**, 45 file, index 9.259 B (<5 MB), SHA-256 `38bbc490dd287470e1d6481c9041c435141c97cf473cd7318ad1e3cd9409eebc` (`.sha256` tertulis).
  - `python3 tools/verify_package.py` → PASS (contextual fixtures v0.2, storeInfo, 8 camera, cast caps, event seeds, SHA-256 V2 exact, 35 SKU/range/image/bundle 94k-61k/graph/docs/8 tipe LinkTok); JSON Schema ekstra SKIP (jsonschema tidak terpasang).
- Screenshot V2 vs candidate 432x768, 390x844; actual device/capture profile & metrik:
  - `evidence/reference/ref-*.png` (14), `evidence/candidate/cand-*.png` (16), `evidence/comparison/*-side-by-side.png` (14) + `metrics.json` — profil tetap desktop headless Chrome (SwiftShader, DPR 1), **bukan bukti HP**.
  - Bukti fungsional M2 (kartu offer) di `evidence/m2/` (desktop 432×768) — belum ada screenshot M2 dari HP/TECNO.
- Keputusan / asumsi baru:
  - Ucapan **tidak pernah memuat angka harga** (policy validator `hasPriceNotation`); harga hanya di kartu offer. Jawaban panjang dipecah jadi beberapa step `speak` ≤160 char lewat `extraLines`.
  - Ranking bundler mengutamakan total **terdekat ke budget** (bukan contoh ilustratif docs): 100k 3 box variety → 100k exact (3 bakpia berbeda, distinct=3); 65k 2 box → 65k exact; 50k prefer brownies keju → 2× Mini Keju 44k top, alternatif 1× Regular Keju 42k & 1× Mini. Contoh docs (94k/61k) tetap valid secara aturan (≤budget, rakitan benar) tetapi bukan hasil ranking (peringkat "terdekat ke budget" dipilih agar tidak memberi sisa besar tanpa alasan).
  - `choose_yourself` ("Mau pilih sendiri?") hanya dipakai sebagai prompt ask-help (cadence 60–90s), bukan preamp forced product beat (kalau tidak, syarat produk 60–90s bisa terlewat).
  - Forced product beat mengabaikan throttle promo/store_info tetapi tetap menghormati `pendingComments` (antrean layanan penuh).
  - `cta_displayed` bukan click/order/GMV; agregat hanya hitungan event/sesi/SKU.
  - `exposure_record` reducer = single writer; `ExposureTracker` hanya mirror untuk debt (nilai sama lewat `absorb`).
- Bug / risiko / gate belum lulus:
  - **Gate M2 belum lulus penuh**: belum ada uji HP M2 (profil performa 30 menit, TTS audible, screenshot HP offer card/compare, LinkTok nyata — dist M2 belum dimuat ke HP), belum ada capture TikTok; bukti desktop/headless.
  - Koverensi 35 SKU teruji pada simulasi terkompresi (1800–3600 detik logis, 1 detik/tick, tanpa wall-clock browser); di HP nyata kecepatan scene (TTS ~97 ms/char) memperlambat siklus sehingga target "rolling 60 menit" perlu diverifikasi pada putaran nyata.
  - Contoh docs (94k/61k) tidak persis sama dengan output ranking — dicatat sebagai perbedaan keputusan (lihat di atas), bukan bug.
  - Risiko M0/M1 tetap: LinkTok freeze di background pada TECNO; belum ada 4 jam soak; TTS audible belum diverifikasi; capture TikTok belum ada.
  - `product_exposure_started` hanya dikirim saat kartu benar-benar dirender (`onExposureStart`); `product_exposed` hanya setelah 6s penuh — cancel/timeout dini tidak dihitung (diuji executor).
- Build ZIP / checksum / langkah verifikasi:
  - ZIP M2: `artifacts/tugu-malang-living-store-m2-dist.zip` 629.375 B, 45 file (root `index.html`, `assets/`, `data/`), SHA-256 di atas; ZIP M0/M1 tetap disimpan.
  - Langkah uji HP M2 (belum dieksekusi): ekstrak ZIP M2 ke folder scene LinkTok (ganti `index.html`+`assets/`+`data/`), buka `/scene/` di Chrome HP, biarkan AUTO ±2–3 menit (cek forced product beat & tema berganti), kirim komentar `.. budget 100 ribu 3 box variety`, `.. brownies keju`, `.. budget 10 ribu`, `.. alergi kacang`, `.. tahan berapa hari?` via simulasi LinkTok; lihat kartu offer (gambar+nama+pack+harga+Total), uji tombol `Promosi` (query kosong → tema) dan `Info Toko`, catat FPS, hasil, dan screenshot di PROGRESS.
- Next action (satu milestone):
  - Minta owner review bukti M2 lokal (test 62/62, smoke 35/35, screenshot parity 14/14, m2-evidence 12/12, ZIP M2) dan lakukan uji HP M2 untuk menutup gate M2; setelah gate M2 disetujui lanjut **M3 (LinkTok/ops)** sesuai docs/08 tanpa mengubah visual V2.

## Template catatan sesi (append)
- Tanggal / commit / milestone:
- Tujuan & perubahan (file):
- Command yang benar-benar dijalankan dan hasil:
- Screenshot V2 vs candidate 432x768, 390x844; actual device/capture profile & metrik:
- Keputusan / asumsi baru:
- Bug / risiko / gate belum lulus:
- Build ZIP / checksum / langkah verifikasi:
- Next action (satu milestone):
