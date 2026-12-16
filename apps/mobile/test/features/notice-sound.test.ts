import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = (path: string) => readFileSync(join(import.meta.dir, "../../src", path), "utf8");

test("the phone's new notifications ask their own switch before a sound, and only they do", () => {
  expect(src("features/shared/userEvents.ts")).toContain(
    'noticeSound() ? soundForEvent(event, AppState.currentState !== "active") : null',
  );
  // On unless switched off here, and never read by the player every other sound goes through.
  const sounds = src("lib/sounds.ts");
  expect(sounds).toContain('let notices = readValueSync(STORED.noticeSound) !== "off";');
  const player = sounds.slice(sounds.indexOf("function play(name"), sounds.indexOf("function warm("));
  expect(player).toContain('if (choice === "off") return;');
  expect(player).not.toContain("notices");
});

test("Sons shows the switch only while the app's sounds are on", () => {
  expect(src("features/me/PreferencePages.tsx")).toMatch(
    /sounds !== "off" && \(\s*<GroupedRow\s*label=\{t\("noticePrefs\.sound"\)\}/,
  );
});
