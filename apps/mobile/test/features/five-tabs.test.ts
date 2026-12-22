import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PLACES, searchTabShown } from "../../src/features/shell/places";
import { translator } from "./fixtures";

const app = join(import.meta.dir, "../..");
const src = (path: string) => readFileSync(join(app, "src", path), "utf8");

describe("five tabs: Início, Conversas, Gestão, Revisão, Ferramentas", () => {
  test("the bar has exactly those five places, Início first", async () => {
    expect(PLACES.map((p) => p.place)).toEqual(["home", "chats", "portal", "review", "tools"]);
    const t = await translator("pt-BR");
    expect(t("home.start.home")).toBe("Início");
    expect(t("mobile.vidro.place.chats")).toBe("Conversas");
    expect(searchTabShown(true, PLACES.length)).toBe(false);
  });

  test("Início is `/` and shows the summary; Conversas is `/chats` with folders, loose agents and groups", () => {
    expect(existsSync(join(app, "app/(app)/(tabs)/(home)/index.tsx"))).toBe(true);
    expect(existsSync(join(app, "app/(app)/(tabs)/chats/index.tsx"))).toBe(true);
    expect(readFileSync(join(app, "app/(app)/(tabs)/(home)/index.tsx"), "utf8")).toContain('pane="summary"');
    expect(readFileSync(join(app, "app/(app)/(tabs)/chats/index.tsx"), "utf8")).toContain('pane="chats"');
    const chats = src("features/chats/ChatsScreen.tsx");
    expect(chats).toContain('pane?: "summary" | "chats"');
    expect(chats).toContain("mobile.home.greeting");
    expect(chats).toContain('t("home.customize.button")');
    expect(chats).toContain('t("mobile.vidro.home.widget")');
    expect(chats).toContain("<TodayStrip />");
    expect(chats).toContain("summaryRoster");
    expect(chats).toContain("tree?.folders.map(folderView)");
    expect(chats).toContain("looseAgents");
    expect(chats).toContain('t("shell.channels")');
    expect(chats).toContain("cleanView");
    expect(chats).toContain("FavoritesStrip");
  });
});
