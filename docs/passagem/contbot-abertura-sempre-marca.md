# Handoff: contbot-abertura-sempre-marca

Branch `t3/contbot-abertura-sempre-marca`, created from `origin/main`.

## Goal

Play the **"brand"** ("Moldura da marca", option 3) opening every time the desktop app launches, instead of switching to "daily" after the first opening of each version.

## Changes

- `apps/desktop/electron/main/cover.ts`: `introFor()` always returns `"brand"` without reading/writing the `intro` marker file; `revealed()` fallback defaults to `"brand"`.
- `apps/desktop/src/cover/main.ts`: `startOpening()` and the standalone browser fallback default to `"brand"`.
- `apps/desktop/electron/shared/cover-intro.ts`: comment updated to reflect that every launch plays `"brand"`.
- `apps/desktop/test/cover.test.ts`: updated to assert `"brand"` on every launch.
- Reloads and workspace switches keep the still horizontal row and plain fade (`FADE_MS`).
