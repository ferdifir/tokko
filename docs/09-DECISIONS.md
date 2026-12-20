# 09 — Keputusan, asumsi, risiko

## Confirmed from discussion
1. Product purpose prioritizes marketing/sales, entertainment supportive.
2. Entire room storefront visual, autonomous even idle, CCTV observation passive viewers, active viewer dialogue.
3. Random events beyond fixed list; AI Director with heartbeat, memory/world state, not only comment replies.
4. Full HP Android operational target using LinkTok; no PC as runtime.
5. Develop in stages via Codex; user requested handoff docs and assets. API AI usage allowed; no claim LinkTok prohibits API.
6. Owner approved V2 immersive portrait prototype as baseline: full-screen 3D store, seven angle, material/character/art composition and info signage. No redesign or visual regression.
7. Owner wants actor number variable, autonomous random multi-character interactions and events beyond examples; see docs/11. Address, hours, phone supplied by owner stored canonically.

## Proposed defaults, not owner-approved choices
| Decision | Default recommendation | Alternative/trigger |
|---|---|---|
| Name | Tugu Malang AI Living Store | owner branding |
| Stack | TS/Vite/Three WebGL | test M0; if module MIME problem, IIFE/static bundling; consider alternatives only if actual device incompatible |
| Look | preserve V2 approved stylized human rigs/interior; improve detail when feasible | visual comparison every milestone; owner approval for material change |
| Layout | V2 fictional store (~8.9×12m), 7 built-in shots + dialogue extension | adjust framing and nav without redesign; physical store not replicated |
| Comments | plain chat enters heartbeat moderation | legacy `..` accepted |
| Operator | human supervises; override/panic | permitted manual host-assist mode; no unattended public sale assumed |
| AI calls | local heartbeat 1s; adaptive calls 20–45s; cap 60/h | latency, cost, provider constraints |
| Provider | demo lokal dulu; build M4 memakai gateway HTTPS dengan token sesi dalam memori; probe KiosAPI menjadi acuan pilihan model di gateway | provider browser-scoped auth/gateway terkelola; owner approve biaya, privasi, dan kebijakan; tanpa API key tetap `LocalPlanner` |
| Audio | local Android Web Speech TTS + captions | approved cloud TTS only if capture/device fails or better quality needed |
| Quality | medium cap 6 (2 persistent staff + 0–4 nonstaff), low 4 high 8; variable occupancy, 30fps goal | actual benchmark / adaptive cap |
| CTA | disabled or reference ask-admin mode until configured | verify official seller listing/manual pin/approved channel |
| Catalog | supplied three posters, source status unverified | owner validates price dates, photos, stock & official details |
| Visitor | bounded visual proxies with a sanitized username HUD and 90s presence TTL | internal alias stays separate from the on-screen label |
| Commerce | basket simulation, no payment/transact | later verified API separate project |
| Reuse | modular catalog/branding, Tugu first | full multi-tenant engine deferred |
| Runtime limits | 4h soak gate, initial ≤25 MB dist | adjust to device/import results |

## Open questions (blocking milestone indicated)
- M0: exact Android device(s), RAM/chip/OS and versions, screen-share eligibility, LinkTok actual imported folder/MIME/size support; owner test.
- M1/M2: approved V2 layout/style fixed; real shop photos, logo vector, clean product photos/rights or licensed rig/audio only if needed for fidelity.
- M4: AI vendor/model, per-session spend limit, latency tolerance, credential flow and approved data sharing. Sudah diprobe 2026-12-19 (lihat `docs/03-AI-DIRECTOR.md` dan `evidence/m4/provider-probe.json`): KiosAPI `https://kiosapi.com/v1/chat/completions`, CORS `*`, 15/18 model hidup, rantai fallback `laguna-xs-2.1` → `solar-mini-4-5-free` → `nemotron-3-nano-omni-30b-a3b-reasoning` → `subq-savant-1.4-free` → `deepseek-v4.1-flash-1214-free` → `LocalPlanner`. Build M4 menerima token sesi gateway lewat modal dan tidak menyimpannya setelah sesi berakhir. Owner tetap perlu menetapkan hard cap nominal per sesi dan menguji gateway dengan provider dari perangkat Android. Tanpa token sesi, `LocalPlanner` tetap penuh.
- M5/M6: current SKU prices, variants, pack count, shelf life/ingredients, inventory, formal permitted checkout/pin/route, contact/purchase route confirmation (phone already owner-supplied; not verified checkout), seller platform status. Who moderates/owns public stream? Actual policy for Indonesia/selected account.
- M6: target device performance, audio capture, thermal safety, acceptance.
If not blocking current milestone, use documented defaults and note assumptions. Ask only the needed question when gate arrives.

## Risk register
| Risk | Impact | Mitigation/gate |
|---|---|---|
| TikTok Shop AI/virtual-host/non-interactive restriction | high, account/product visibility | do not assume autonomous sales allowed; validate current policy with account/region, operator present, transparent label, manual host-assisted alternative or demo; stop if noncompliant |
| GPU/heat while TikTok captures | high | M0 actual phone, simple geometry, quality tiers, 4h soak; terminate overheated test |
| CORS/API auth/cost | high | external opt-in secure scoped auth/gateway; no master key front-end; budget/circuit fallback; re-evaluate after M0 |
| No leave/unique membership/transactions | high for data correctness | aggregate/TTL illustration, no inferred order or sales |
| Product facts/price stale | high | actual source + review flow, resolve locally, image price mismatch guard, no unsupported info |
| TTS capture unavailable | medium/high | real recording test, subtitles, manual host/approved voice option |
| Model plan invalid/hallucinates/spam | high | strict schema + semantic guards, curated commercial templates, preemption, fallback, prompt injection tests |
| Asset import limits/MIME | medium/high | self-contained static, relative paths, minimal formats, M0 spike, IIFE alternative |
| Long streams state leak | medium/high | one loop/planner, bounded queues/pools, cleanup, context handling, metrics/soak |
| Privacy/chat abuse | high | moderation, redaction, pseudonyms, no raw logs, opt-in external text, operator mute/panic |
| Art/brand copyright | high | owner authorization, reference only until approved, original 3D or documented licensed assets |
| Scope creep | high | one milestone/gate, no premature multi-brand/physics/payment, version progress |

ScenePlan v2 and store config schemaVersion 2 supersede old handoff v0.1; no client production repo exists in handoff. If Codex already developed v0.1, inspect repo and migrate incrementally, not destructive reset; never retain obsolete visual layout or fixed character roster.
