# CHANGELOG & VERSION NOTES — PIM : th3v4ult

All notable advancements, architectural updates, features, and resolved trials & errors are documented in this log.

---

## [v2.6.0] - 2026-12-20

### 🚀 Shipped since v2.5.0 (October–December 2026)

- **Deluxe charts for all 365 days** baked (Nov 1), with Deluxe score listings; Deluxe opens at ≥97% (Prophecy tier) or by owning the day's Deluxe card.
- **Waifu dress-up** with front/back views, colour pickers and the **Real Mode** base-layer toggle (UI label "Real mode", Off/On; code `Outfit.realMode`), merged Nov 2–4.
- **Bonus claw machine**: its own page and full-screen cinematic event, server-rolled prizes, persistent per-account request UUIDs so a lost response retries without another debit (Nov 4).
- **Audius Weekly contest** (Nov 9): weekly top 5 locked in as playable `aud-<trackId>` songs, week-scoped contest cards claimed on clear, claw-pull prizes; Beyond 365 Audius tracks playable with leaderboards. Audius song names fixed in live activity and the play log (PR #291, Dec 18; migration `20261217170000_audius_activity_labels.sql`).
- **Run rewards saved-then-claimed** against a submitted run (PR #247, Nov 6); verified rewards skip shop daily caps. Reward tiers: ≥97% prophecy / ≥93% alpha / ≥80% special_picks / ≥60% taste; medals at 40 / 60 / 80 / 93%.
- **Vault settlement cutover** (PR #257, Dec 13): run rewards, Stripe purchases and claw pulls settle atomically through the unified `vault_fulfillments` ledger; double fulfillment closed. See `docs/reward-payment-rollout.md`.
- **Slash-to-rip pack opening** (Dec 15) and on-track lyrics / Poetic Lines colour pass (`src/pages/GamePlay/trackLyrics.ts`, Dec 12).
- **VR mode** (PRs #283–#284, Dec 16): WebXR at `/vr` reusing Chart Master v6 charts, timing and lyrics; controller mallets, bare-hand tracking and the Rush ride (`src/pages/VRPage.tsx`, `src/xr/`).
- **Echo/prophecy guards** (PR #285, Dec 16): echoes kept out of Prophecy and Bombshell packs, unreleased songs cannot become echoes or reach a pack, Special Picks odds corrected, Prophecy closes on day 365.
- **Email-code + passkey sign-in** (PR #286, Dec 17): one sign-in window (email code or passkey); wallet sign-in remains for existing wallet players.
- **After day 365** (PR #287, Dec 17): daily cards and limits keep working past the finale; released content stops at day 365 and the free daily card cycles back to day 1.
- **Player invites** (PR #290, Dec 17): invite links pay bonus claw pulls (authenticated-only invite functions; migration `20261217160000_player_invites.sql`), with branded sign-in/invite emails.
- **Rights & takedowns contact** added to the legal page (PR #289, Dec 20).
- Gen1 remaster audio repointed and charts re-baked across the catalog (Dec 6).

Cards and V⚡ remain game-database entries; nothing is deployed onchain. Pack sales are $0 to date; only revenue so far is $0.09 in Playgama ads. Playgama/Klyo chapter builds do not sell packs. Donation card + donor marquee are designed, not wired or live yet.

---

## [v2.5.0] - 2026-10-11

### 🚀 Chart Master (v6) — audio-driven chart generation

New default chart edition for all players (`songs_variants/v6_master`), generated from each song's actual audio by `src/game/chartMaster/`:

- **Analysis** (`analysis.ts`): 3-band SuperFlux onset detection (low → lane 0, mid → lane 1, high → lane 2), spectral centroid for melodic contour, and a median-filtered harmonic layer so sustained vocals/chords read as holds even over busy drums.
- **Beat tracking** (`beats.ts`): tempo estimated from the audio (catalog BPMs proved unreliable — often a few % off, which drifts a full beat over a song, and sometimes plain wrong), then a dynamic-programming beat tracker that follows small drifts.
- **Structure** (`structure.ts`): bar-level novelty and repetition detection; the 5 stage boundaries are placed on real phrase starts, with **stage 3 and stage 5 (the POV switches) steered onto the biggest energy lifts** so the camera warp lands on the drop.
- **Composer** (`compose.ts`): density and spacing in seconds by stage × difficulty × musical activity; ergonomic lane choice (no fast jacks / jumps); holds from real sustain, slides from pitch glides, hold-swipes on release accents; repeated sections replay the pattern learned the first time and get embellished in later stages; a clear runway + entrance accent around each POV warp.
- **Validation** (`validate.ts`): every baked chart is checked (sorting, lanes, stage tags, hold collisions, clear POV runways) and scored for sync — share of notes on a strong onset.
- **Results**: across all 365 songs, **92% of v6 notes land on a strong onset vs 40% for the previous v1 default and 36% for random placement** (v6 ahead on every song; lowest v6 score 67%). Zero same-lane jacks or hold collisions.

### ⚙️ Engine
- Stage progression (and therefore the stage-3/5 POV switch, stage stingers and HUD markers) now follows the chart's own `stages` times instead of a fixed 15/35/60/80% split; charts without a valid stage table keep the old split (`pages/GamePlay/stageTimeline.ts`).
- Audio-duration sync no longer re-stageifies Chart Master charts (it only trims notes past the real audio end).
- Runtime fallback for songs without a chart now runs Chart Master in the browser (replaces the energy-threshold Audio Forge).
- Chart edition resolution centralised in `lib/chartVariant.ts`; v6 is the default, v1 remains available to everyone as "Classic"; stored `v1_gimmicks` values from the old forced default only count once a player picks an edition.
- Direct links / refreshes into gameplay wait for the collection to load before the card-ownership gate, instead of locking owned cards.

### 🧰 Tooling
- `node scripts/bake_master_charts.ts [days…] [--force] [--jobs N] [--local <365-releases dir>] [--keep]` bakes v6 charts (Node 22.6+, ffmpeg). Downloads are deleted after decoding unless `--keep`. Writes a manifest with per-song tempo, POV times, note mix and sync scores.

---

## [v2.4.0] - 2026-08-04

### 🚀 Major Advancements & Features

#### 1. 3D Cyber Tunnel POV Perspective Engine
- **Full-Screen 360° Cylindrical Tunnel**: Rendered complete 360-degree cylindrical tunnel depth rings and 12 longitudinal perspective wall ribs converging at the horizon vanishing point (`vanishingY = hitY * 0.28`).
- **Rotational Vortex Swirl**: Added continuous angular swirl rotation (`swirlAngle = t * 0.9 * speedMult`) to tunnel rings and perspective wall ribs.
- **Stage 4 & Stage 5 Dynamic Stage Warp**:
  - **Stage 4 (Hyperspace Void Plunge)**: Tunnel cylinder & background completely vanish (`opacity: 0`), creating a dark void where only glowing neon rails and notes stream through space.
  - **Stage 5 (Overdrive Return)**: Tunnel environment returns **TWICE AS FAST** (`swirlSpeedMult: 2.4`) with double-speed swirl rotation and high-frequency neon light pulses.
- **3D Circular Target Strike Zones**: Rendered 3D circular target rings sitting flat at the perspective baseline for lanes 0, 1, and 2 with outer glowing neon borders, inner target circles, metallic rim drop shadows, and center pulse dots.

#### 2. Volumetric 3D Laser Hold Ribbons
- **Perspective Z-Depth Trajectory Alignment**: Updated hold note trails, slides, and terminus blocks to match 3D Tunnel Perspective ratios (`topRatio: 0.18`, `botRatio: 0.86`).
- **Volumetric Laser Core & Neon Energy Edges**: Rendered dual glowing 3D neon edges (`shadowBlur = 16`, `lineWidth = 3`), translucent plasma fills, and scrolling z-axis plasma gridlines.
- **Active 3D Circular Target Ring Exposition**: Animated electrical plasma arcs encircling the baseline circular strike targets during active holds with real-time percentage completion text and sizzling spark particles.

#### 3. POV Shift Controls & HUD Toast Notification System
- **Hotkeys & UI Controls**: Wired **`V`** and **`P`** hotkeys and a glassmorphic HUD switch pill in the bottom right corner.
- **Cyber POV Toast Overlay**: Added an animated glassmorphic HUD toast banner (`[ CAMERA PERSPECTIVE: 3D CYBER TUNNEL VORTEX ]`) with neon ping indicators and audio confirmation (`menu_confirm`).
- **Track Cache Auto-Reset**: Resetting `offscreenCanvasRef.current = null` on POV mode changes so offscreen static track geometry regenerates with matching perspective parameters.

#### 4. Mobile Layout & Bottom Navigation Optimization
- **Removed 130px Top Padding Block**: Removed `<div className="h-[130px] md:hidden" />` in `Navbar.tsx` that was creating a massive blank gap at the top of pages on mobile devices.
#### 5. Perspective Lock & Custom Post-Gameplay Hub Choice SVGs
- **HUD Perspective Lock Toggle (`🔒 / 🔓`)**: Integrated a POV lock button right beside the HUD POV switch pill in `GamePlay.tsx`. Toggling lock prevents automatic stage-based camera transitions from overriding the player's chosen perspective. Persisted in `localStorage` (`opt_povLocked`).
#### 6. 365-Day Card Cover Variants & Pack Image Overlay System
- **Deterministic Cover Variant Engine (`cardVariants.ts`)**: Built a seed-based generator (`get365CardVariantStyle`) mapping each of the original 365 days of light and dark to cover variant styles (`dimmed`, `dark`, `light`, `vivid`), blown-up centered scaling (`scale-110`..`scale-140`), and custom contrast gradients.
- **Direct Image & Emblem Overlay (`PackShop.tsx` & `PackContainer.tsx`)**: Rendered background cover artwork directly on pack/song cards with the spinning `365` emblem (`PackEmblem`), price stamp, card count tag, and side vertical banner displayed directly overlayed on top.

---

### 🛠️ Log of Trials, Errors & Bug Fixes

1. **Duplicate Babel Identifier Declaration** (`VideoExportModal.tsx`):
   - *Error*: `[plugin:vite:react-babel] VideoExportModal.tsx: Identifier 'cleanTitle' has already been declared.`
   - *Fix*: Removed duplicate `cleanTitle` declaration in `VideoExportModal.tsx`.

2. **Runtime `ReferenceError`** (`GamePlay.tsx`):
   - *Error*: `ReferenceError: Can't find variable: activeKeysRef`.
   - *Fix*: Updated line 3454 in `GamePlay.tsx` to reference `laneRef.current[lane]?.pressed`.

3. **Blob URL CORS Audio Security Error** (`GamePlay.tsx`):
   - *Error*: Setting `crossOrigin = "anonymous"` on `blob:` URLs caused HTMLMediaElement to fail with CORS security error.
   - *Fix*: Added `const isBlobUrl = audio.src.startsWith("blob:");` check before assigning `crossOrigin`. Added fallback to standard audio streaming if Blob URL fails.

4. **Vite Unmounted Drive `EPERM` Execution Issue**:
   - *Error*: Node `fs` stream error accessing `/Volumes/extremeUno/...` when external drive is unmounted.
   - *Fix*: Handled local file resolution fallbacks safely and ran unsandboxed dev server.

5. **Audio Forge Daemon Probe Spam** (`HomePage.tsx`):
   - *Fix*: Defaulted `setAudioForgeOnline(false)` in dev environment to prevent unnecessary console error logs when Audio Forge daemon is offline.

6. **Large File Audio Streaming Control Flow** (`GamePlay.tsx`):
   - *Issue*: `throw new Error("Large file — use streaming")` inside `try` block caused `console.warn` stack trace logging for files > 10MB.
   - *Fix*: Refactored large file detection to bypass `Blob` fetching cleanly without throwing synthetic errors or spamming warnings.

---

### 📦 File Modification Summary
- `artifacts/beatstar-vault/src/pages/GamePlay.tsx` — 3D Cyber Tunnel POV engine, rotational swirl, 3D target strike rings, 3D laser hold ribbons, POV Toast, CORS/Blob audio fallback.
- `artifacts/beatstar-vault/src/components/Navbar.tsx` — Removed 130px top padding spacer; added safe-area bottom nav padding.
- `artifacts/beatstar-vault/src/components/OptionsModal.tsx` — Camera POV Engine cards & Stage POV transitions toggle.
- `artifacts/beatstar-vault/src/components/ui/VideoExportModal.tsx` — Fixed duplicate `cleanTitle` variable.
- `artifacts/beatstar-vault/src/lib/options.ts` — Added `povMode` and `stagePovSwitch` options.
- `artifacts/beatstar-vault/src/store/useVaultStore.ts` — Added `povMode` and `stagePovSwitch` profile settings & sync.
- `artifacts/beatstar-vault/src/pages/HomePage.tsx` — Mobile bottom clearance & Audio Forge probe optimization.
- `artifacts/beatstar-vault/src/pages/SongSelect.tsx` — Mobile bottom clearance for stage cards.
- `artifacts/beatstar-vault/src/pages/CollectionPage.tsx` — Mobile top & bottom padding adjustments.
- `artifacts/beatstar-vault/src/pages/ForgePage.tsx` — Mobile top & bottom padding adjustments.
- `artifacts/beatstar-vault/src/pages/LeaderboardPage.tsx` — Mobile top & bottom padding adjustments.
- `artifacts/beatstar-vault/src/pages/EarnPage.tsx` — Mobile bottom clearance.
- `artifacts/beatstar-vault/src/pages/ClaimPage.tsx` — Mobile top & bottom padding adjustments.
