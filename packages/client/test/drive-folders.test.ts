import { expect, test } from "bun:test";
import { folderFilter, folderTotals, LOOSE_FOLDER } from "../src/lib/drive-folders";

const folder = (id: string, parentId: string | null, files: number) => ({ id, parentId, name: id, files });

test("a folder's count takes in the files of every folder under it", () => {
  const totals = folderTotals([
    folder("clientes", null, 3),
    folder("design", "clientes", 3),
    folder("rascunhos", "design", 19),
    folder("projetos", null, 0),
    folder("aurora", "projetos", 2),
    folder("fotos", null, 0),
  ]);
  expect(Object.fromEntries(totals.map((f) => [f.id, f.files]))).toEqual({
    clientes: 25,
    design: 22,
    rascunhos: 19,
    projetos: 2,
    aurora: 2,
    fotos: 0,
  });
});

test("the list takes in every file under the folder open; 'Sem pasta' only those in none", () => {
  expect(folderFilter(null)).toEqual({ id: null, deep: true });
  expect(folderFilter("projetos")).toEqual({ id: "projetos", deep: true });
  expect(folderFilter(LOOSE_FOLDER)).toEqual({ id: null, deep: false });
});
