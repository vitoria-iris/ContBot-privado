# Handoff: contbot-abertura-duracao

Branch `t3/contbot-abertura-duracao`, created from `origin/main` at `c25a47141a` (after PR #10 merged).

## Problem

On the Mac, the mascots' opening felt too fast and needed to last longer. Three things caused it:

1. **Both openings cut off mid-bounce with no hold:**
   - In `daily`, `settleMs` was `1080 ms` while the last mascots didn't finish bouncing until `1.40 s` and only came to rest at `1.62 s` (at 1280×800), with heavy `3200 px/s²` gravity and `0.042 s` stagger.
   - In `brand`, `settleMs` was `2620 ms` while the framing mascots didn't finish bouncing until `2.83 s` and rested at `2.92 s`.
2. **Exit curves were hardcoded to the old short lengths** (`0.58 s` / `0.46 s`), and `daily`'s gather-to-sidebar exponential decay finished in under `0.2 s`.
3. **Early `page_ready` / late module load could shave time off the opening:**
   - If `hide()` ran before `revealed()`, updating `shown.since.at` in `revealed()` did not reschedule the pending `setTimeout`.
   - If `revealed()` executed before `main.ts` registered `window.__coverStart`, the call was dropped until the 1 s `unasked` fallback.

## Changes

- `apps/desktop/electron/shared/cover-intro.ts`:
  - `daily` (motion): `settleMs: 2800`, `exitMs: 800` (total `3.6 s`, up from `1.75 s`).
  - `brand` (motion): `settleMs: 3900`, `exitMs: 800` (total `4.7 s`, up from `3.22 s`).
  - Reduced-motion timings unchanged (`450 + 180 ms`, `750 + 220 ms`).
- `apps/desktop/src/cover/mascots.ts`:
  - `daily` physics softened to `g = 2150 px/s²`, `floor = 0.50`, `vy = 80`, `delay = i * 0.068` so the cascade reads clearly and finishes resting at `~2.0 s`, leaving `~0.8 s` of hold before exiting.
  - `brand` keeps `g = 2150 px/s²` (rests at `~2.9 s`), now followed by `~1.0 s` of editorial hold before exiting.
  - Exit fades and `daily`'s glide toward the sidebar scale proportionally to `world.exitFor`.
- `apps/desktop/electron/main/cover.ts` & `apps/desktop/src/cover/main.ts`:
  - `CoverView` tracks its pending `hideTimer`; `revealed()` reschedules it if `hide()` was already requested before the window became visible.
  - `revealed()` also stores `window.__coverPendingIntro`, which `main.ts` consumes on load if the script ran after `dom-ready`.
- Tests updated: `cover-mascots.test.ts` (now asserts `resting(world)` at `settleMs` for both openings), `mac-native-perf.test.ts`, and `electron/review-fixes.test.ts` (adds a test for early `hide()` before `revealed()`).
