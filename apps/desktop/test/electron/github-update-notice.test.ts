import { expect, test } from "bun:test";
import {
  buildingLabel,
  cachedUpdate,
  LOOK_EVERY_MS,
  readSavedLook,
  readUpdateNote,
  type SavedLook,
  shortChanges,
  type UpdateNote,
  updateNotice,
} from "../../electron/main/github-update-notice";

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
    detail: "Antes: 0.8.26.13566.\n\nNovidades:\n• Aviso de atualização\n• Números de versão",
  });
  expect(updateNotice({ ...note, changes: "" }, note.to)?.detail).toBe("Antes: 0.8.26.13566.");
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

test("the list of what changed stays short, without merges or work in progress", () => {
  const many = ["Merge branch 'x'", "wip: half done", "Um", "Dois", "Três", "Quatro", "Cinco", "Seis"].join("\n");
  expect(shortChanges(many)).toBe("• Um\n• Dois\n• Três\n• Quatro\n• Cinco");
  expect(shortChanges("\n  \n")).toBe("");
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
