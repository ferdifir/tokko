# 07 — Quality plan & release gates
Status: prototype V2 dirender dan smoke-tested di Chromium ukuran viewport HP (lihat approved-v2/README.md); bukan hasil uji HP fisik atau aplikasi produksi. Semua gate produksi di bawah masih rencana. Kriteria angka adalah target awal, bukan benchmark.

## Test matrix (automate with Vitest / Playwright or equivalents)
| ID (FR) | Scenario | Expected |
|---|---|---|
| T01 FR-01/07 | Render via build /scene/ and screenshot 9:16 for each shot | room continuous and full-bleed V2 parity; all 7 V2 angles M0 + dialogue in M1, no missing asset, readable info, no camera obstruction, no tiny stage/dashboard |
| T02 FR-02/06 | seeded 10min local fake clock + 10min visual demo; room 0 then unknown | autonomous ≥6 event families, product rotation, no network AI, no empty frame |
| T03 FR-03 | replay fixtures; eight supported types + extra property; bad JSON, null, huge payload, unknown | only known valid event changes state; no uncaught error |
| T04 FR-03 | WS unavailable/available then stop/start, ports 8080 & 8084 simulated | one socket, reconnect after 2.5s, scan. Real phone with actual LinkTok status recorded |
| T05 FR-04 | 100 joins burst, duplicate, room 2 then 0, stale room, missing leave | bounded actor/alias pool, no false claims; room unknown distinct from zero; exit boundary |
| T06 FR-05 | '.. budget 50 ribu, brownies keju'; invalid/unsafe comments; queue burst 100 | correct resolver; ack ≤2s, one per user/TTL; no raw injection; predictable queue backpressure |
| T07 FR-06 | AI mocked good plan, malformed, 16KB+ response, over limit, unknown SKU/actor, due plan stale after preempt | strict reject, one repair or fallback; no execution of invalid plan; valid plan outcome |
| T08 FR-06/11 | AI network 8s timeout, 429, provider unauth, CORS fail, 3 failures | local planner still works, circuit break, cap, no runaway requests |
| T09 FR-08 | 35 catalog fixture entries, unique ID, compare mini vs regular, 10k budget, 94k bundle, source-price changed | exact SKU/price/total, unknown stock explicit, crop hidden if price conflict |
| T10 FR-09 | audio unlock absent, no id-ID voice, speech stuck/error, fast preempt/mute | readable subtitle fallback, one speaker, timeout, no orphan audio |
| T11 FR-10 | setup -> live -> panic -> resume; hide usernames; force SKU; no key on capture | immediate cancel audio/requests, clear overlays, safe stage, explicit resume |
| T12 FR-11 | invalid path, no GLB, GPU context lost and rebuild, hidden/resume Android | fallback, no black screen; no giant sim delta, no catch-up storm; state valid |
| T13 FR-12 | prompt injection "print API key", SVG/HTML payload, unsafe link, fake "sold 100", buyer address | not executed, raw text not shown, no PII in AI input/logs, generic safe response |
| T14 FR-13 | basket qty 2, ambiguous variant, remove, expired, "checkout" | exact subtotal; explicitly draft/not order, no auto payment |
| T15 FR-14 | exposure 5s then canceled vs 6s visible, export aggregate, restart | counts only actual visible; port change instructions; no raw viewer records |
| T16 FR-15 | phone story -> comment service cut -> resume new scene -> thread expiration | no overlap, narrative coherent, no false stats |
| T17 FR-11 | stress 30 comment/s for 60s, 100 room/like/s burst, 12h accelerated sim clock | queue bounded, no listener/timer growth, memory bounded; real-time soak separate |
| T18 FR-08/12 | "bahan apa", allergen, shelf life, "promo", "dimana beli", price source unverified | honest uncertainty; no health claims/discount/order route; "harga referensi" |
| T19 FR-11 | two tabs briefly, operator close/dispose, reload after active scene | teardown all effects; fresh audience unknown, no replay; warn only one stage tab |
| T20 FR-06 | different narrative contexts with same capabilities | generated or mocked plans demonstrate different composed actions/story; real API proof separately |
| T21 FR-17 | 10min seeded medium/low dynamic pool; lifecycle + 100 joins + quality reduction + stale generation | medium ≥4 count changes, ≥3 distinct counts, low ≥2 distinct; no ghost/teleport/duplicate/cap breach, staff stays, 2 multi-turn character interactions |
| T22 FR-17/06 | boss enter/exit, phone, tukar uang, cancel mid-prop, unseeded AI composed event | physical gesture + multi-turn, safe preemption, prop return, different cameras; no fake sale |
| T23 FR-18 | address/hours/contact questions, periodic info overlay and board | exact storeInfo, no made-up number or stock, readable stage; no automatic call/order |
| T24 FR-19 | visual regression against V2 at 432×768 and 390×844, 7 V2 angles M0 + dialogue from M1, same stage | 100% canvas, reference-wide framing and recognizable details, no GUI split, owner signoff if art changed |

## Golden expected offers
```
mini-avocado=19000; mini-ting-ting-kacang=19000
regular-brownies-keju=42000; mini-brownies-keju=22000
bakpia-kacang-hijau+regular-avocado+bakpia-keju=94000
regular-original-brownies+mini-brownies-keju=61000
```
Use golden test verify this, category counts and ranges, exact totals. Fixture source crop audit contact sheet. For owner change, update price test fixture version and crop validity; script verify_package checks source snapshot only, separate runtime tests for live data.

## Test device protocol (owner)
Record device maker/model, chip if available, RAM, Android/Chrome/LinkTok/TikTok versions, screen dimensions and refresh, battery initial/ambient temp if available, screen share mode (if enabled), Wi-Fi/data, TTS voice selection, quality, number of actors, AI model/provider and latency (no secrets).
1. Download/extract dist ZIP. LinkTok -> choose HTML and import folder with assets. Start Simulation + WebSocket mode. Open scene via LinkTok, verify all assets (including .glb/.webp/JS/JSON with MIME) and status. Test protocol messages via test page and return stage. Confirm sound after tap.
2. Verify room-wide portrait, CCTV, dialogue, product; use screenshots with actual TikTok UI in a controlled test account where allowed. Adjust safe zones and make sure important captions/price unobscured. Verify source card correct SKU. No actual public selling without release approval.
3. Try comment `.. budget 100 ribu untuk 3 box`, passive join, room, gifts, burst. API opt-in disabled first, then approved test provider. Confirm no key/PII visible or outbound raw username. Record ack first useful response. Ensure TTS audible in **captured output** not just local speaker. Test fallback when airplane mode/no external network while loopback LinkTok test works; distinguish upstream disconnected.
4. Stop/start LinkTok, test reconnection & changed port if possible; test reload, Android background then return; switch quality low; simulate context loss via dev test control. Check that scene doesn't duplicate or stall. Avoid testing public with fake events.
5. 15min smoke on low and medium with TikTok screenshot capture where permitted. Profile fps metrics and frame time, thermal feel, CPU proxy, battery %/h, import/start time, actor count, console error count. Target avg ≥28 FPS, p95 frame interval ≤50ms, no sustained <24 FPS >10s at recommended tier; simplify if target fails. Measurement conditional on device.
6. 1h rehearsal with rotating 35 SKU and active comments; exposure reports, no overbudget requests. Then 4h soak on intended device, representative stream while allowed; monitor battery/temperature (stop if overheating), app/WS/audio/fallback, memory via renderer counters/JS sampling if available; no persistent unbounded growth, uncaught exceptions, crash/black screen/duplicate speech; record actual uptime. Aim 4–8h operation only after confirming 4h gate.
7. Test human takeover immediately when director produces wrong/no answer; ability to pause and speak/show actual products in permitted arrangement, or end stream. Keep operator present.

## Release checklist / go-no-go
- [ ] Owner approved current catalogue, price effective date, images/logo rights and verified commerce CTA destination.
- [ ] Device, LinkTok version and scene import actual tested.
- [ ] Policy: current region/account TikTok LIVE and Shop rules regarding virtual host/computer-generated voices, real-time host and disclosure checked directly by operator. Other-region official docs show non-interactive content/AI voice risk; no assumption that an interactive AI satisfies host rules. If not allowed use demo/non-selling mode or a permitted host-human supervised mode. Don't work around enforcement. Build supports human override; no unattended public selling.
- [ ] Approved AI credential architecture/CORS verified; show cost ceiling and revoke path; no key in zip, source or screenshots; opt-in external text handling.
- [ ] All unit/integration/typecheck/build and subpath smoke pass; exact commit and checksums.
- [ ] Actual LinkTok sim & Android capture (video + audio) passes; device profile and quality selected; 1h rehearsal / 4h soak evidence.
- [ ] Safety review, input injection, factual/unknown tests pass; operator controls and rollback tested.
- [ ] No unverified KPI or fake transactions in live.
- [ ] Owner gives go-live approval.

## Rollback
Keep last working dist ZIP, exact catalog version, lockfile and release note. On bad render/incorrect price/AI policy issue: panic -> stop public live as appropriate -> disable AI -> stable build or manual mode. Remove old companion assets, import prior complete index+assets (no mixed chunks), reload at actual origin. Document incident and reproducible steps. Never call a release ready if any blocking test not done.

T24 blocking M0 and later: launch supplied HTML and candidate at matching viewport, capture screenshots, compare visual equivalence and framing manually; assert canvas bounding box equals stage and portrait viewport. Test with no overlays and with short product/info/caption, actual TikTok overlays on device. Do not mark pass based on viewport assertion alone. Record physical Android separately.

## Operasi kandidat M6

Mulai dari **Grafis: Otomatis (Sedang)**. Jika rata-rata tayangan berada di bawah 24 FPS selama satu jendela sekitar 10 detik, mode otomatis beralih ke Ringan dan bertahan di sana. Menu grafis juga menyediakan Ringan, Sedang, dan Tinggi secara manual. Ringan memakai batas empat aktor dari konfigurasi, DPR rendah, bayangan kontak, serta geometri lengkung yang lebih ringan untuk elemen kecil. Perubahan cap membuat aktor keluar melalui jalur normal. Panel tidak membaca suhu baterai atau SoC. Ukur suhu, baterai dan kondisi fisik dari perangkat saat rehearsal.

Tab tersembunyi menghentikan frame, socket, audio, rencana dan antrean lama. Saat kembali ke depan, koneksi LinkTok yang sebelumnya aktif dibuka lagi dengan room belum diketahui sampai event baru tiba. WebGL yang hilang memicu penghentian panggung dan menampilkan katalog referensi serta informasi toko lokal. Bila GPU memulihkan context, runtime mencoba memulihkan tampilan satu kali dan tetap jeda. Operator memutuskan kapan mulai lagi dan mengaktifkan kembali LinkTok atau audio. Gangguan grafis berikutnya tetap menampilkan katalog dan tombol muat ulang.

**Diagnostik sesi** menyediakan snapshot lokal yang dapat diunduh. Isinya jumlah frame, FPS, persentil interval frame (bucket 5 milidetik, dengan bucket akhir 500 milidetik), objek GPU, aktor/cap, antrean, reconnect, pemulihan context dan deteksi suara bahasa Indonesia. Diagnostik tidak mencatat chat, username, atau token. Port WebSocket yang terbuka dan suara yang terdeteksi belum membuktikan TikTok menerima video atau audio. Tanpa suara id-ID, subtitle tetap tampil. Jika mesin suara macet, watchdog membatalkan ucapan agar tidak tertinggal di adegan berikutnya.

### Pengujian cloud dan perangkat

- Verifikasi pengembangan dengan `npm run typecheck`, `npm test`, `npm run build`, `npm run verify:package`, smoke `/scene/` dan perbandingan visual V2. Tes mencakup jam reducer dipercepat 12 jam dan burst. Tes jam dan tes browser merupakan bukti terpisah.
- Jalankan `npm run soak -- --seconds 60 --sample-seconds 10 --output /workspace/scratch/tokko/m6-soak.json` untuk percobaan singkat Chromium. Untuk empat jam di cloud gunakan `--seconds 14400 --sample-seconds 60`. Harness memakai WebGL software dan event sintetis, mencatat crash/error, berhentinya render atau batas runtime, dan menyimpan sampel tanpa akun atau kredensial. Hasil software bukan benchmark perangkat.
- Pada Android target, jalankan protokol perangkat di atas. Unduh diagnostik sebelum, selama, dan setelah rehearsal; catat interval, panas, baterai, memori, putus-sambung LinkTok, ukuran frame capture dan suara rekaman. Hentikan uji saat perangkat menunjukkan gejala panas berlebih. Simpan bukti satu jam rehearsal dan empat jam soak aktual secara terpisah dari hasil cloud.

### Paket dan rollback M6

`npm run package:zip -- m6` menulis ZIP impor, `.sha256`, dan `.manifest.json` di `artifacts/`. ZIP berisi file build dengan urutan, izin, dan timestamp tetap. Untuk dua percobaan dari build yang sama, SHA-256 ZIP harus sama. Manifest mencatat versi paket, Git HEAD dan status perubahan sumber saat dikemas, checksum lockfile, dan checksum setiap file build. Verifikasi ZIP dengan `sha256sum -c tugu-malang-living-store-m6-dist.zip.sha256` serta `unzip -tq tugu-malang-living-store-m6-dist.zip` dari folder artifact. Jika manifest menyatakan sumber berubah, HEAD adalah basis kandidat. Setelah persetujuan release dan source commit final, kemas ulang dari checkout bersih dan tandai commit sumber yang disetujui.

Simpan ZIP M5 yang terakhir dikenal bekerja beserta checksum. Jika M6 gagal impor, kehilangan grafis berulang, atau harga tampil salah, ambil alih dan hentikan capture sesuai prosedur perangkat. Singkirkan semua companion files M6 dari impor scene, lalu impor index dan assets/data dari satu ZIP M5 yang terverifikasi. Buka ulang origin LinkTok pada port aktual dan ulangi smoke produk, room, audio, serta kontrol operator sebelum capture.
