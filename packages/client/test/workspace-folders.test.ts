import { describe, expect, test } from "bun:test";
import {
  folderDepth,
  folderOfItem,
  holdsSubfolder,
  itemsOf,
  movesUnder,
  subfoldersOf,
  type WorkspaceFolderTree,
  withFolderChanged,
  withItemPlaced,
} from "../src/workspace-folders";

// A QG with a folder in it with one more in it, and a second QG (docs/adr/doug-0172-workspace-folders.md).
const tree: WorkspaceFolderTree = {
  folders: [
    { id: "design", parentId: null, name: "QG Design", color: null, position: 0 },
    { id: "mascotes", parentId: "design", name: "Mascotes", color: null, position: 0 },
    { id: "rascunhos", parentId: "mascotes", name: "Rascunhos", color: null, position: 0 },
    { id: "codigo", parentId: null, name: "QG Código", color: null, position: 1 },
  ],
  items: [
    { kind: "agent", itemId: "theo", folderId: "design", position: 0 },
    { kind: "agent", itemId: "caio", folderId: "design", position: 1 },
  ],
};

describe("the QG tree's rules", () => {
  test("depth counts from the top", () => {
    expect(folderDepth(tree, "design")).toBe(1);
    expect(folderDepth(tree, "rascunhos")).toBe(3);
    expect(holdsSubfolder(tree, "mascotes")).toBe(true);
    expect(holdsSubfolder(tree, "rascunhos")).toBe(false);
    expect(holdsSubfolder(tree, null)).toBe(true);
  });

  test("a folder never goes into itself, below itself or past three levels", () => {
    expect(movesUnder(tree, "design", "mascotes")).toBe(false);
    expect(movesUnder(tree, "design", "design")).toBe(false);
    expect(movesUnder(tree, "mascotes", "codigo")).toBe(true);
    expect(movesUnder(tree, "design", "codigo")).toBe(false);
    expect(movesUnder(tree, "codigo", "mascotes")).toBe(true);
    expect(movesUnder(tree, "codigo", "rascunhos")).toBe(false);
    expect(movesUnder(tree, "mascotes", null)).toBe(true);
  });

  test("a conversation moves at once to its place, and out of every folder", () => {
    const first = withItemPlaced(tree, { kind: "agent", itemId: "caio", folderId: "design", position: 0 });
    expect(itemsOf(first, "design").map((i) => i.itemId)).toEqual(["caio", "theo"]);
    const moved = withItemPlaced(tree, { kind: "channel", itemId: "geral", folderId: "codigo" });
    expect(folderOfItem(moved, "channel", "geral")?.id).toBe("codigo");
    expect(itemsOf(moved, "codigo").map((i) => i.itemId)).toEqual(["geral"]);
    const out = withItemPlaced(tree, { kind: "agent", itemId: "theo", folderId: null });
    expect(folderOfItem(out, "agent", "theo")).toBeNull();
    expect(itemsOf(out, "design").map((i) => i.itemId)).toEqual(["caio"]);
  });

  test("a folder changes its name, its place among its siblings and its parent", () => {
    const renamed = withFolderChanged(tree, "codigo", { name: "QG Dev", color: "#2d7ae6" });
    expect(renamed.folders.find((f) => f.id === "codigo")).toMatchObject({ name: "QG Dev", color: "#2d7ae6" });
    const first = withFolderChanged(tree, "codigo", { parentId: null, position: 0 });
    expect(subfoldersOf(first, null).map((f) => f.id)).toEqual(["codigo", "design"]);
    const inside = withFolderChanged(tree, "codigo", { parentId: "design" });
    expect(subfoldersOf(inside, "design").map((f) => f.id)).toEqual(["mascotes", "codigo"]);
    expect(subfoldersOf(inside, null).map((f) => f.id)).toEqual(["design"]);
  });
});
