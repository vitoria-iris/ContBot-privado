import { expect, test } from "bun:test";
import {
  buildingLabel,
  cachedUpdate,
  LOOK_EVERY_MS,
  noticeLanguage,
  readSavedLook,
  readUpdateNote,
  type SavedLook,
  type UpdateNote,
  updateNotice,
  updateOffer,
} from "../../electron/main/github-update-notice";
import { registerHooks, resetHooks } from "../../electron/main/hooks";

const note: UpdateNote = {
  from: "a".repeat(40),
  to: "b".repeat(40),
  fromLabel: "0.8.26.13566",
  toLabel: "0.8.26.13570",
  changes: "Aviso de atualização\nNúmeros de versão",
};

test("the app opened on the new version says so, with what changed", () => {
  expect(updateNotice(note, note.to)).toEqual({
    message: "ContoBot atualizado para a versão 0.8.26.13570",
    detail: "Versão anterior · 0.8.26.13566\n\n• Aviso de atualização\n• Números de versão",
  });
  expect(updateNotice({ ...note, changes: "" }, note.to)?.detail).toBe("Versão anterior · 0.8.26.13566");
});

test("put back on the old version, it says the update didn't finish", () => {
  expect(updateNotice(note, note.from)?.message).toBe("A atualização não foi concluída");
});

test("a note for another version says nothing", () => {
  expect(updateNotice(note, "c".repeat(40))).toBeNull();
});

test("only a whole note is read", () => {
  expect(readUpdateNote(JSON.stringify(note))).toEqual(note);
  expect(readUpdateNote(JSON.stringify({ ...note, toLabel: 3 }))).toBeNull();
  expect(readUpdateNote("not json")).toBeNull();
});

test("the manual check and next launch show identical highlights for every length and locale", () => {
  const bullets = (text?: string) => text?.split("\n").filter((line) => line.startsWith("• "));
  for (const language of ["pt-BR", "en", "es"]) {
    for (const changes of [
      "",
      "feat: busca nas conversas",
      "ci: run build",
      ["test: runner", "feat: busca nas conversas", "fix: arquivos", "feat: reuniões", "Mais uma"].join("\n"),
    ]) {
      const offer = updateOffer({
        from: note.fromLabel,
        to: note.toLabel,
        changes,
        language,
        warned: false,
        advice: null,
      });
      const saved = readUpdateNote(JSON.stringify({ ...note, changes, language }));
      expect(saved?.changes).toBe(changes);
      const installed = saved && updateNotice(saved, note.to);
      expect(installed?.message).toContain(note.toLabel);
      expect(offer.detail).toContain(note.toLabel);
      expect(bullets(offer.detail)).toEqual(bullets(installed?.detail));
      expect(bullets(offer.detail)).toHaveLength(changes ? (changes.includes("\n") ? 3 : 1) : 0);
      expect(offer.detail).not.toMatch(/runner|feat:|ci:|fix:/);
    }
  }
});

test("a saved language survives restart, a newer preference wins and Keychain advice stays separate", () => {
  expect(readUpdateNote(JSON.stringify({ ...note, language: true }))).toBeNull();
  expect(noticeLanguage("es")).toBe("es");
  try {
    registerHooks({ menuLabels: () => ({ language: "en" }) });
    expect(noticeLanguage("es")).toBe("en");
    expect(updateNotice({ ...note, language: "es" }, note.to)?.message).toContain("se actualizó");
    expect(updateNotice({ ...note, language: "en" }, note.from)?.detail).toContain("went back");
    const offer = updateOffer({
      from: note.fromLabel,
      to: note.toLabel,
      changes: "feat: Faster search",
      language: "en",
      warned: true,
      advice: { message: "Keychain", detail: "Keep this advice" },
    });
    expect(offer.buttons).toEqual(["Cancel", "Update anyway"]);
    expect(offer.detail).toContain("• Faster search");
    expect(offer.detail).toEndWith("Keep this advice");
  } finally {
    resetHooks();
  }
});

test("GitHub is looked at once a day, even across revisions", () => {
  const look: SavedLook = { at: 1_000, running: note.from, update: { version: "0.8.26.13570" } };
  expect(LOOK_EVERY_MS).toBe(86_400_000);
  expect(cachedUpdate(look, note.from, 1_000 + LOOK_EVERY_MS - 1)).toEqual(look.update);
  expect(cachedUpdate(look, note.from, 1_000 + LOOK_EVERY_MS)).toBeUndefined();
  expect(cachedUpdate(look, note.to, 2_000)).toBeNull();
  expect(cachedUpdate(look, note.from, 500)).toBeUndefined();
  expect(cachedUpdate(null, note.from, 2_000)).toBeUndefined();
});

test("only a whole saved look is read", () => {
  const look: SavedLook = { at: 1, running: note.from, update: null };
  expect(readSavedLook(JSON.stringify(look))).toEqual(look);
  expect(readSavedLook(JSON.stringify({ ...look, update: { version: "x" } }))?.update).toEqual({ version: "x" });
  expect(readSavedLook(JSON.stringify({ ...look, at: "1" }))).toBeNull();
  expect(readSavedLook(JSON.stringify({ ...look, update: { version: 2 } }))).toBeNull();
  expect(readSavedLook("{")).toBeNull();
});

test("the menu item says the build's percent once it is known", () => {
  expect(buildingLabel(null)).toBe("Montando a atualização…");
  expect(buildingLabel(42)).toBe("Montando a atualização… 42%");
});
