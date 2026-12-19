# 05 — Integrasi LinkTok dan kontrak event

Sumber kebenaran: project LinkTok Bab 1/Cara Kerja, Bab 4/Rakit Uji, Lampiran A–E (salinan di assets/reference/). Dokumen Master Prompt untuk scene sederhana membatasi single HTML/offline/no API, **bukan batasan protokol; proyek ini eksplisit memerlukan modular build/API AI**. Source guide says 8080–8089, reconnect 2.5s, HTML max 5MB; test actual version. Jangan mengubah aplikasi LinkTok.

## Endpoint
- Server files: `http://127.0.0.1:<port>/scene/`, port sesuai status LinkTok; trailing slash.
- WS: `ws://127.0.0.1:<port>/live`; root test page `http://127.0.0.1:<port>/`.
- Mode WebSocket atau Keduanya; rekomendasi WebSocket untuk menghindari overlay LinkTok ganda.
- Satu object JSON per pesan. Tidak ada event leave, transaksi, order, checkout, klik produk, inventory, pin API, jumlah unique viewer, profil foto terjamin. Jangan mengarang.

## Payload
```json
{"type":"join","username":"@dewi","ts":1797337187288}
{"type":"comment","username":"@e","message":".. budget 50 ribu untuk pacar","ts":1797337187288}
{"type":"gift","username":"@budi","giftName":"Rose","count":1,"coins":1,"ts":1797337187288}
{"type":"like","username":"@ani","count":5,"ts":1797337187288}
{"type":"follow","username":"@budi","ts":1797337187288}
{"type":"share","username":"@ani","ts":1797337187288}
{"type":"room","count":120,"ts":1797337187288}
{"type":"status","state":"connected","message":"..."}
```
Field ts optional (ms); receive time used for TTL/deadlines; status has ts optional but not required. Username usually starts @. `gift.coins` is total coins for event, not per unit; **never multiply by count again**. Like count typically 1–5 but parser accepts nonnegative integers within reasonable bounds. `status.state` string; interpret connected/disconnected if explicitly documented/recognized, unknown -> unknown; WS connected is not TikTok connected. Internal `server` type ready/stopped may appear: ignore gracefully (unknown event). Schema in contracts/linktok-event.schema.json allows extras to be forward-compatible; unknown type ignored separately before validation.

## Connection lifecycle
1. Candidate order: same origin loopback port if 8080–8089, last successful endpoint stored scoped to origin (if valid), then remaining ascending 8080..8089. Unique, no arbitrary hosts. In development mock transport selectable. Default 127.0.0.1.
2. One socket/probe at once, timeout ~1.5s, close failed before next. On open set ws state, never send arbitrary commands. Store port only after open. On close/error deduplicate callbacks using generation ID; next attempt after 2.5s with cycle/backoff allowed if all ports unavailable; stop on operator disabled. On reconnect reset audience room/presence freshness; don't replay events. If server moves port while scene currently loaded, loaded runtime may continue WS via new port (old origin assets may fail on reload) — operator reopen scene on new port. Persistence is origin scoped: export/import config sans key.
3. Validate raw message size ≤16KB, JSON object, known type fields, limit username display 24 characters, sanitized message 240, normalize whitespace/NFKC/control chars; reject invalid value types/coerce nothing unsafe; textContent. Validate allowed event before queue. Parse malformed input without crash, log aggregate reason. Filter comments within scene; LinkTok Alert pack filtering affects overlay only, not WS.
4. On status disconnect, no room count claim; stage remains autonomous. Unknown/stale is not 0. Local simulator separately marked DEMO, no fake viewer metric.

## Viewer representation algorithm (MVP defaults)
- `room.count` is only aggregate. Last receive time fresh ≤30s (tune based actual room event cadence). Fresh zero -> EMPTY; positive -> OBSERVE; unknown/stale with recent join/comment ≤30s -> OBSERVE with inferred activity, count hidden; else UNKNOWN. SERVE can overlay if valid comment pending while upstream available; fictional dummy in DEMO.
- Join is observed, not membership roster. Keep one ephemeral alias (default anonymized e.g. Pengunjung #12), TTL 90s since last activity, max pool 4 visitors (shared nonstaff slots; total actor limit depending tier). If full, sample new joins or represent aggregate only, never claim full roster. Fresh count smaller than represented, retire oldest illustrative avatars through path to exit at boundary, not state that person actually left; count zero retire all viewer proxies at boundary, leaving fictional NPC/staff independent. Positive count without join uses only fictional NPC scenes; do not assign identities. If join duplicate refresh TTL, avoid new actor. Comment from unrepresented -> assign pool or serve anonymous slot. Missing leave handled naturally. No actual movement inference from passive user, avatar is illustration; no attributed speech/action purchase unless comment intent supports it.
- Room count 0 with known contradictory recent event: prefer latest received valid room snapshot for passive count; accepted comment still gets response. Stale/dropped room -> no count shown.
- Prefix `..` only for active interaction default; non-prefixed comments count as activity (not automatic dialogue or API). Operator may choose all safe comments with throttling after M3; prefix shown briefly in safe zone; product, budget, location/hour/contact and social intent all supported.

## Event behavior
| Event | Action | Limits |
|---|---|---|
| join | admit bounded illustrative avatar through door, browsing/observation CCTV when apt | TTL 90s, max tier; no user sentiment or order |
| room | update aggregate & presence mode | coalesce; no avatar per count |
| comment | parse `..`, moderate, ack, queue, serve | 20 queue, ≤1 pending/user, cooldown 10s, stale 90s |
| gift | optional polite thank-you + small visual, no SKU purchase | coalesce ≤1 thanks/10s; coins sum only, no paid priority |
| like | aggregated ambiance tiny reaction | window 5s, never spawn actor per like |
| follow/share | thank-you optional, avoid interrupting service | ≤1 thanks/10s combined |
| status | WS upstream state update/unknown/error, fallback | no raw status message shown; not authoritative count |
| unknown/malformed | ignore with counter | no crash, no API |

## Simulasi & fixture
Built-in mode: event input through same parser/reducer as real. Store seeded fictional event sequences in fixtures/linktok-events.jsonl. In LinkTok test mode / actual mode supported per docs, manual commands:
```json
{"action":"test","type":"comment","message":".. budget 100 ribu buat tiga orang"}
{"action":"test","type":"join"}
{"action":"test","type":"room"}
```
Use test commands only on explicit operator/test button, never on live automatically. LinkTok generates test identity/count as documented; no unsupported custom fields. QA sample unknown status, malformed, burst and duplicate; replay fixture in local demo deterministic timestamps. Test actual reconnect by stop/start LinkTok and observe browser. See docs/07.

## Population controller link
Presence adapter only submits normalized facts/requests. It never creates mesh or tells AI what a viewer physically did. docs/11 controls cast movement, entry/exit, occupancy, distinct NPC roles and generation. No fabricated event types; population fixture domain controls are QA-only, not LinkTok messages.


## Operasi M3 di HP

1. Ekstrak ZIP M3 dan impor `index.html`, `assets/`, dan `data/` sebagai satu build. Buka `/scene/` pada port aktual LinkTok, lalu pilih mode WebSocket di LinkTok.
2. Ketuk panggung, buka menu **Kamera ☰**, lalu pilih **LinkTok: hubungkan**. Label **LINKTOK** berarti mode koneksi aktif. Label **LIVE LINKTOK** tampil setelah LinkTok mengirim status upstream `connected`. Saat belum ada room yang baru, panel menampilkan **belum diketahui**.
3. Uji delapan tipe event dari halaman uji LinkTok. Coba room nol dan positif, join berulang, komentar dengan dan tanpa awalan `..`, lalu putuskan dan jalankan ulang server. Panggung tetap berjalan saat sambungan hilang. Jika port berubah dan perlu memuat ulang halaman, buka URL scene pada port baru.
4. Untuk mengambil alih, pilih **Hentikan panggung** agar adegan, audio, overlay, dan antrean langsung berhenti. **Lanjut scene** mengaktifkan adegan kembali. Suara diaktifkan secara terpisah. Operator juga bisa melewati satu adegan, mengosongkan antrean, atau memilih SKU yang tepat dari katalog. Nama akun tidak ditampilkan.
5. Mode **DEMO** menyediakan uji komentar lokal saat LinkTok dimatikan. Tombol demo disembunyikan saat mode LinkTok aktif. Rekam bukti portrait, audio, serta skenario reconnect di perangkat sesuai [protokol QA](07-TEST-RELEASE.md).

## Hasil uji perangkat M3 (2026-12-19)

Perangkat TECNO LH6n (Android 14), build M3 di folder scene LinkTok, diuji lewat Chrome HP dan WebView internal LinkTok (`android-overlay`).

| Skenario | Hasil |
|---|---|
| 7 event lewat aksi `test` LinkTok `/live` (comment, join, follow, gift, share, like, room) | Diterima scene; room `56` → OBSERVE; notice agregat tampil; WS tetap `open`; tanpa error console. Bukan event TikTok LIVE nyata; `status` upstream belum teruji (`up` tetap `unknown`). |
| Stop/start server LinkTok dari UI | Stop → WS `connecting`, simulasi tetap maju (1,1 dtk); start ulang → reconnect ke 8080 dalam 116 ms; event pasca-reconnect diterima. |
| Failover port (8080 tidak tersedia) | LinkTok pindah ke 8081; scene reconnect 3,19 dtk; event `room:60` + `join` diterima; kembali ke 8080 reconnect 3,43 dtk. |
| Burst 100 join + 101 comment | 201/201 broadcast diterima dalam 1,54 dtk; antrean puncak 5 (≤20); 14 aktor; WS tetap `open`; tanpa crash. |
| WebView internal LinkTok (**Buka di WebView**, opsi tambahan di samping Chrome) | Scene M3 full-bleed portrait; `localStorage` + WS `/live` tersambung (`LinkTok :8080 tersambung`); like menaikkan agregat Suka 18 → 23; shim `speechSynthesis`/`SpeechSynthesisUtterance` id-ID memanggil Google TTS native (callback `start`→`end` ±3,2 dtk); fullscreen API masuk/keluar via Back; tanpa crash. |

Catatan: 1 warning `social-local-71 failed: step timeout` tercatat selama sesi; `cached_apps_freezer` sempat diubah sementara saat investigasi dan dikembalikan ke `device_default` sebelum uji WebView. Gate yang belum lulus: event TikTok LIVE nyata, `status` upstream, capture portrait + audio TikTok LIVE, TTS audible (baru log engine + callback), menu editor **Buka di WebView** (belum ditap terpisah), soak 1–4 jam, dan uji bebas-freeze jangka panjang.

Bukti: `evidence/device/m3-phone-*.png`, `evidence/m3/device-{events,stopstart,port,burst}-report.json`.
