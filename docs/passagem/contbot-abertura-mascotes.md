# Handoff: contbot-abertura-mascotes

Branch `t3/contbot-abertura-mascotes`, created from `origin/main` at `f73921b7e7`.

## Goal

Replace the desktop app's cover (the logo, the "ContBot" name and the text over a fixed `#0a0a0a` ground) with the mascots' opening that the Animator specified in `design/mascotes/especificacao-splash-opcoes-v1.md`. The prototype lived on `mascotes-fase-2` (commit `fd3afdda`).

## What came from `mascotes-fase-2` (no merge)

- `design/mascotes/especificacao-splash-opcoes-v1.md`.
- `circulo-mini.png`, `losango-mini.png` and `estrela-mini.png` (the other seven were already on `main`).
- Copies of the ten `-mini.png` files in `apps/desktop/src/cover/mascotes/<forma>.png`, packed with the app (684 KB). They stayed as 256 px PNGs, for two reasons: on Retina they are drawn at about 200 device px, where a 160 px file would look soft, and this machine has no WebP encoder (`sips` lists the format but doesn't write it). They load from the app's own files.
- The prototype's physics, ported to TypeScript in `apps/desktop/src/cover/mascots.ts`.

## How it works

- `apps/desktop/electron/shared/cover-intro.ts`: the times, shared by the shell and the page. Brand (option 3): plays 2.62 s, exits in 0.6 s. Daily (option 2): plays 1.08 s, exits in 0.67 s. With reduced motion: 750 + 220 ms and 450 + 180 ms.
- `electron/main/cover.ts`:
  - `introFor()` writes the app's version to the `intro` file in the config folder (next to `theme`). The first opening of each version plays "brand"; the rest play "daily". If the folder can't be written, it plays "daily".
  - `attach()` sets the cover's minimum to the opening's `settleMs`. If the server answers earlier, the animation still finishes its cycle, then exits in `exitMs`.
  - `revealed()` sends the opening's name to the page, as JSON.
  - Reduced motion comes from `systemPreferences.getAnimationSettings().prefersReducedMotion`.
  - The view's background before the page paints is `stageGround()` (`#1a1f24` / `#ffffff`).
  - A reload or a workspace switch shows the still row and leaves with a plain `FADE_MS` (260 ms) fade.
- `src/cover/mascots.ts`:
  - The world is plain data (`makeWorld`, `stepWorld`, `lookOf`, all tested).
  - Each step is at most 1/30 s, with 4 substeps.
  - Frames are requested only while something moves, and none while `document.hidden`. They stop when the mascots come to rest or the exit ends. No timers.
  - While the mascots are falling, `data-entering` hides the cover's text and buttons. Once they settle, "Iniciando o ContBot neste Mac…" (or whatever the cover has to say) appears under them.
- `src/cover/main.ts`: only the visual part changed. Reload, no connection, cache clearing, `page_ready`, `cover_check_page` and the logs work as before.
- `cover.css` / `cover.html`: ContBot design-system colors. Light: background `#ffffff`, ink `#0b3b3c`, muted `#52686a`, action `#0e7c7b`. Dark: background `#1a1f24`, ink `#e6eaee`, muted `#98a6ae`, action `#159a93`.

## Choices to confirm

- Daily: the mascots settle in a row just above the middle of the window, with the text under them. The prototype drops them to the bottom of the window. The spec doesn't fix the spot, and this way the text sits right below them.
- Brand: the prototype's subtitle "Orquestrador de times autônomos" was left out (it isn't in the spec). The name is the cover's own (Manrope, "**Cont**Bot").
- Reload and workspace switch (not covered by the spec): the still daily row, with no animation.
- The sleeping "z"s of the old cover (server out of reach) are gone. The mascots stay settled and the text explains.

## Checks

- `bun run typecheck` (desktop) and Biome on the changed files: OK. `check:boundaries`: OK. `check:invariants`: 31 proven, 0 counterexamples.
- Tests, one file at a time:
  - `cover-mascots` (11, new), `cover` (17), `mac-native-perf` (9), `electron/review-fixes` (19).
  - `setup-progress`, `electron/local-server-recovery`, `electron-security`.
  - `scripts/verify-invariants.test.ts`, `apps/web/test/boot-cover.test.ts`. The web boot screen didn't change: it is the site's skeleton, which comes after the cover.
- Captures of both openings in light and dark, plus reduced motion, taken from `cover.html` in Vite at 1280×800, frame by frame.

## Still to do

- Watch it on the Mac with the packaged app: the first opening after installing (brand) and the next ones (daily), plus macOS's "Reduce motion" setting.
- `scripts/smoke-boot.ts` now checks the mascot canvas. It needs Electron to run.
