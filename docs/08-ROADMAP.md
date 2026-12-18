# 08 — Roadmap Codex v0.2 (session-based gates)

**M0 tidak lagi room primitive.** V2 yang disetujui adalah starting point. Buka referensi HTML dan port/pertahankan implementasi scene-nya sebelum menambah fitur. Jika repository sudah ada, assessment dan migration; jangan reset buta.

| Milestone | Vertikal slice | Exit gate |
|---|---|---|
| M0 Foundation + visual parity | Audit repo, TS/Vite/Three modular, port seluruh approved V2 (interior, articulated characters, 7 camera, signage/info, event demo), static /scene/, WebSocket parser/fixture, TTS baseline | screenshot V2 vs candidate 432×768 + 390×844 dan all 7 existing shots; canvas full portrait + visual parity; build/lockfile/typecheck/test/subpath/import ZIP, actual Android test owner (atau status blocked) |
| M1 Living world | actor pool, variable population/dwell/arrival/departure, path occupancy, gestures/prop/state, 8 shot incl dialogue, local autonomous scheduler, interaksi antar karakter; scene telepon/bos/tukar uang dan keluarga event berbeda | seeded 10min: 4+ count changes, ≥3 distinct medium occupancy, ≥6 event family, ≥2 multi-turn NPC interactions; no collision/teleport, actor generation/cancel tests, room mode fixtures; no visual downgrade |
| M2 Commerce & presentation | 35 SKU resolver, proper hero product, signage/card/storeInfo resolver, voice/subtitles, exposure debt, theme/promo and budget/compare | catalog golden, info exact, 30min local demo, exposure correctness, all shots clean and comparable V2, phone performance evidence |
| M3 Live interaction LinkTok | actual protocol ports/reconnect; room/presence/join TTL proxies; comment queue all intent types; active service, passive CCTV; rate-limited gift/like/follow/share, operator controls | real LinkTok simulation on HP with 8 events and burst/reconnect/room 0/positive/unknown, no fake membership/order, actual portrait/audio capture evidence |
| M4 AI Director | provider strategy approved, heartbeat + memory, validated composable ScenePlan v2 including enter/exit/face/store_info/phone_voice; active input and autonomous events, preemption/fallback/budget | mocked + opt-in approved real API, novel event not fixed seed across contexts; stale generation/reservation/timeout/injection tests; no fixed playlist, factual resolver, demo offline intact |
| M5 Conversion & robustness | simulated basket no order, approved CTA settings, info/price control, human takeover, metrics and persistence, brand safety | owner price/CTA, 1h rehearsal, factual golden & policy check; no public selling pending gates |
| M6 Optimization/release | LOD/adaptive actor cap, memory/thermal/context loss, audio/capture, four-hour soak, build/release/rollback | docs/07 complete + owner approval; tagged source/versioned import ZIP; no claim untested |

## Immediate ticket M0 (do this, not all milestones)
1. Read AGENTS/README/docs/04/11. Run supplied prototype in desktop browser with mobile viewport; use matching screenshot for baseline. Inspect existing repo (if present); create separate source branch only as appropriate. Keep supplied reference immutable with checksum. Confirm actual renderer dimensions in portrait and camera positions.
2. Prefer porting reference world/character/camera source directly into modules over hand rebuilding. Pin toolchain/dependencies; relative Vite base './' or proven compatible IIFE fallback. Keep all seven V2 camera angles, auto/local demo, owner info in world/card, complete interior, comparable characters and lighting, TTS unlock, 35 source-product images. If GPU heavy, measure and work on instancing/LOD/shared atlas/quality mode while retaining framing. No single walking cube demo.
3. Typed parser using original LinkTok schema; scene language v2 and store config as inputs; fixture mode local. Add single-writer reducer + teardown seams. No need to wire real AI yet. Preserve simulator buttons and silent/idle stage so owner can see world.
4. Run typecheck/test/build and /scene/ smoke with actual MIME, screenshot 432x768 & 390x844 reference vs candidate; compare wide and every V2 angle. All scene width/height filled; no dashboard; capture screenshots and app behavior. Validate no remote asset fetch. Actual WebGL performance on HP separate; don't mark phone gate based on desktop.
5. Package dist root index.html and assets/data relative folders as import zip, no HTML >5MB; provide checksum, simple phone steps: select HTML, import companion folder, service WebSocket, open /scene/, test events/audio. If incompatible diagnose actual path/MIME/import; propose IIFE if needed. Do not require PC at live runtime.
6. Update PROGRESS.md with actual evidence, next gate. At owner request demonstrate actual device when available; M1 gate pending unless owner accepts remaining risk explicitly.

## M1 implementation order
1. Geometry collision/nav: seed store graph against actual V2 furniture, staff-only aisle; occupancy reservations, walk/turn/browse and arrival/exit.
2. Two persistent staff, pooled distinct NPC roles and viewer-proxy slots, generation and lifecycle. Local demo variable count, entry/exit visible. Implement population scenarios and simulated modes, camera selection by action.
3. Schedule multi-character dialogue, props, SFX, gestures, local events (owner examples + varied additional events), preemption/safe boundaries. Extend camera director to two-shot (dialogue) and avoid fixed camera list sequence.
4. Run docs/11 and T21/T22 tests before moving to M2. User-approved V2 art retained; do not downgrade when adding actors.

## Every session artifacts
- commit/lockfile/versioned dist ZIP with checksum (if repo supports Git)
- actual automated results and visual screenshots vs V2; device status explicit
- change log, known issues, gate passed/pending, next one milestone
- never include long-lived credentials/remote fetchable image assets or misleading real sales in build.
