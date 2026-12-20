import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { contrastRatio } from "@contobot/ui/sky/math";

const ROOT = join(import.meta.dir, "../../..");
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");

// Rules 54 to 56 of ui-polish: the phone's browser.
describe("the phone's browser", () => {
  test("a conversation's name is dropped for a narrow header only beside a docked pane on a wide window", () => {
    const lab = read("apps/web/src/lab.css");
    const at = lab.indexOf("@container lab-head (max-width: 400px)");
    expect(at).toBeGreaterThan(0);
    expect(lab.slice(0, at).trimEnd()).toEndWith("@media (min-width: 761px) {");
    // On a phone the name wraps in its pill.
    expect(lab).toMatch(/\.lab-head__name \{[^}]*white-space: normal;/);
  });

  test("the tab bar's end places stand 8 inside its round caps, the pill under the chosen one with them", () => {
    const vidro = read("packages/ui/src/styles/vidro.css");
    expect(vidro).toMatch(/\n\.ac-tabbar__capsule \{[^}]*padding: 4px var\(--space-2\);/);
    expect(vidro).toMatch(/\n\.ac-tabbar__indicator \{[^}]*left: var\(--space-2\);/);
    expect(vidro).toContain("width: calc((100% - 2 * var(--space-2)) / var(--tab-count, 5));");
  });

  test("the installed conversations header clears the top inset without moving other pages", () => {
    expect(read("apps/web/src/responsive.css")).toMatch(
      /@media \(display-mode: standalone\) \{\s*\.shell:has\(\.lab-home\) \.shell__bar--brand \{\s*padding-top: calc\(env\(safe-area-inset-top, 0px\) \+ clamp\(/,
    );
  });

  test("phone tabs center the icon and label together and use the button palette at AA contrast", () => {
    const vidro = read("packages/ui/src/styles/vidro.css");
    expect(vidro).toMatch(/\.ac-tabbar__label \{[^}]*flex: none;/);
    expect(vidro).toMatch(
      /\.ac-tabbar__indicator \{[^}]*background: var\(--cb-primaria-suave\);[^}]*var\(--cb-primaria\)/,
    );
    expect(vidro).toMatch(/\.ac-tabbar__item\[aria-current="page"\] \{[^}]*color: var\(--cb-primaria-forte\);/);
    const tokens = read("packages/ui/src/styles/contobot-tokens.css");
    for (const theme of ["light", "dark"]) {
      const block = tokens.split(`[data-theme="${theme}"] {`)[1]?.split("}")[0] ?? "";
      const primary = (tone: string) => block.split(`--cb-primaria-${tone}: `)[1]?.split(";")[0] ?? "";
      expect(contrastRatio(primary("forte"), primary("suave"))).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("a live file's page ends above the tab bar, its versions' Salvar versão with it", () => {
    const vidro = read("packages/ui/src/styles/vidro.css");
    expect(vidro).toMatch(
      /\n {2}\[data-theme\] \.shell:has\(\.vd-tabbar\) \.shell__main:is\(:not\(\.shell__main--chat\), \.lf-main\) \{\s*padding-bottom: var\(--vd-tabbar-room\);/,
    );
    expect(read("apps/web/src/routes/org.$orgId.drive_.$fileId.tsx")).toContain("shell__main--chat lf-main");
  });

  test("a panel's page puts its head's controls before the ×", () => {
    const threads = read("apps/web/src/components/threads/threads.css");
    expect(threads).toMatch(/\.thread-panel--wide :is\(\.lab-prof__acts, \.agf-top\) \{\s*margin-inline-end:/);
  });
});
