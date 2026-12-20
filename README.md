# Tugu Malang — AI Living Store
**Paket handoff Codex v0.2 · 18 Desember 2026 · visual V2 approved**

Aplikasi interactive live commerce 3D seluruh ruangan toko, menghibur sambil mempromosikan produk dan memasarkan toko oleh-oleh. Target runtime satu HP Android: LinkTok + browser + TikTok screen share. AI Director proaktif, population dinamis, scene dan kamera mengikuti aktivitas.

## Wajib dibuka pertama
- **assets/reference/approved-v2/Tugu-Malang-Living-Store-3D-Prototype.html** — HTML 3D V2 persis yang sudah owner setujui. Full-bleed portrait, seluruh toko, seven angles, karakter, info lokasi/jam/kontak. Buka langsung untuk memahami visual; **jangan redesign**. Ini demo visual lokal, bukan runtime final.
- assets/reference/approved-v2/mockup-03-quality-target.png — mockup ketiga, aspirasi detail.
- [AGENTS.md](AGENTS.md) dan [START_CODEX.md](START_CODEX.md) — prompt utama dan aturan.

## Baca dokumentasi
1. [PRD](docs/01-PRD.md) — produk, kebutuhan, acceptance.
2. [Arsitektur](docs/02-ARCHITECTURE.md) — static build, reducer, scheduler, pooling, renderer/audio/commerce.
3. [AI Director](docs/03-AI-DIRECTOR.md) — heartbeat, plan v2, prompt, state/memory, fallback.
4. [Visual lock](docs/04-VISUAL-ASSETS.md) — **priority reference, framing, camera, art, asset plans, fidelity QA**.
5. [LinkTok](docs/05-LINKTOK.md) — actual protocol, reconnect, fixtures.
6. [Commerce](docs/06-COMMERCE.md) — 35 SKUs, budget/price, storeInfo, CTA.
7. [QA](docs/07-TEST-RELEASE.md) — test matrix, device and release gates.
8. [Roadmap](docs/08-ROADMAP.md) — M0 starts V2 visual parity, milestones.
9. [Keputusan](docs/09-DECISIONS.md) — confirmed/default/open.
10. [Referensi](docs/10-REFERENCES.md) — primary sources and prior research.
11. [Living world](docs/11-LIVING-WORLD.md) — **dynamic cast, lifecycle, idle/passive/active scene, varied events and acceptance**.
12. [Progress](PROGRESS.md) — handoff & ongoing actual results.

## Coba interaksi di panggung

Buka **Kamera → Demo Kejadian** untuk memasukkan pengunjung, memberi suka, atau mengirim komentar. Pada LinkTok, reaksi berasal dari event `/live`. Panel **AI Director** menampilkan apakah adegan disusun AI atau berjalan lokal. Untuk mengaktifkan AI, gunakan gateway HTTPS dengan token sesi. Repo menyediakan adapter OpenAI-compatible untuk dihoskan terpisah. [Panduan gateway dan framing](docs/03-AI-DIRECTOR.md#director-interaksi-live)

## Isi
- data/catalog.json: 35 SKU dari 3 pricelist, harga sumber belum dikonfirmasi final.
- data/store.json: blocking/cameras seed V2, info toko owner, quality/population/config; coordinates must be validated against actual mesh before use.
- data/characters.json & scene-seeds.json: distinct actor roles, reusable pool, story inspirations, not a fixed event list.
- contracts/: original LinkTok schema plus ScenePlan v2 (new enter/exit/face/store_info/SFX/phone_voice, actorGenerations), catalog.
- fixtures/: valid and rejected plans, LinkTok event stream, population scenario; tools/verify_package.py checks package/data references/schema; not production tests.
- assets/products: crop 35 produk. assets/reference: original images/brand, source LinkTok, updated floorplan as seed, approved V2 HTML & mockup.
- tools/build_catalog.py regenerates original catalog; don't run after owner edits without migration.

## Start Codex
Extract ZIP -> open folder as root -> paste prompt in START_CODEX.md. If prior repo exists, inspect/migrate, avoid reset. M0 first with complete V2 visual parity and compatible import; then M1 dynamic population etc. Current docs supersede v0.1. Prototype and mockup stay in reference folder, not bundled as production app. Validation is local package/schema + prior desktop/mobile-viewport smoke, not real phone/AI/live. Provider credentials, exact device, performance targets, commerce verification, platform policy and release approvals remain open. User authorizes project concept and visual baseline; do not assume all numerical engineering defaults approved.
