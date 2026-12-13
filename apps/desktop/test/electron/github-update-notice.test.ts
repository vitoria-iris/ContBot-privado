import { expect, test } from "bun:test";
import { readUpdateNote, type UpdateNote, updateNotice } from "../../electron/main/github-update-notice";

const note: UpdateNote = {
  from: "a".repeat(40),
  to: "b".repeat(40),
  fromLabel: "0.8.26 (13566)",
  toLabel: "0.8.26 (13570)",
  changes: "Aviso de atualização\nNúmeros de versão",
};

test("the app opened on the new version says so, with what changed", () => {
  expect(updateNotice(note, note.to)).toEqual({
    message: "ContBot atualizado para a versão 0.8.26 (13570)",
    detail: "Antes: 0.8.26 (13566).\n\nNovidades:\nAviso de atualização\nNúmeros de versão",
  });
  expect(updateNotice({ ...note, changes: "" }, note.to)?.detail).toBe("Antes: 0.8.26 (13566).");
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
