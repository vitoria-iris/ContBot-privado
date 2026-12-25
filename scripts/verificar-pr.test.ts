import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  affectedPackages,
  affectedTests,
  biomeErrors,
  classify,
  comparesWithParent,
  failedTests,
  markdownReport,
  newKeys,
  packageOf,
  run,
  tscErrors,
} from "./verificar-pr";

describe("leitura das saídas", () => {
  test("tsc: os dois formatos, sem linha e coluna", () => {
    const out = [
      "src/a.ts(10,5): error TS2322: Type 'string' is not assignable to type 'number'.",
      "src/b.ts:3:1 - error TS2304: Cannot find name 'x'.",
      "Found 2 errors.",
    ].join("\n");
    expect(tscErrors(out)).toEqual([
      "src/a.ts: TS2322 Type 'string' is not assignable to type 'number'.",
      "src/b.ts: TS2304 Cannot find name 'x'.",
    ]);
  });

  test("biome: só os erros do formato do GitHub", () => {
    const out = [
      "::error title=lint/style/useConst,file=src/a.ts,line=1,endLine=1,col=1,endColumn=4::This let is never reassigned.",
      "::warning title=lint/suspicious/noExplicitAny,file=src/a.ts,line=2,endLine=2,col=1,endColumn=4::Unexpected any.",
    ].join("\n");
    expect(biomeErrors(out)).toEqual(["src/a.ts: lint/style/useConst This let is never reassigned."]);
  });

  test("bun test: o nome de cada falha, sem o tempo", () => {
    const out = "(pass) soma [1.2ms]\n(fail) grupo > divide por zero [3.40ms]\n(fail) sem tempo\n";
    expect(failedTests(out)).toEqual(["grupo > divide por zero", "sem tempo"]);
  });
});

describe("comparação com a main", () => {
  test("conta repetidos", () => {
    expect(newKeys(["a", "a", "b"], ["a", "b"])).toEqual(["a"]);
    expect(newKeys(["a"], ["a", "a"])).toEqual([]);
  });

  test("passou na branch: ok, sem olhar a main", () => {
    expect(classify({ failed: false, keys: [] }, null).status).toBe("ok");
  });

  test("falha só na branch, ou alvo que a main não tem: regressão", () => {
    expect(classify({ failed: true, keys: ["x"] }, { failed: false, keys: [] }).status).toBe("regressao");
    expect(classify({ failed: true, keys: ["x"] }, null)).toEqual({ status: "regressao", lines: ["x"] });
  });

  test("os mesmos erros na main: já falhava; um erro a mais: regressão", () => {
    expect(classify({ failed: true, keys: ["x"] }, { failed: true, keys: ["x", "y"] }).status).toBe("ja-falhava");
    expect(classify({ failed: true, keys: ["x", "z"] }, { failed: true, keys: ["x"] })).toEqual({
      status: "regressao",
      lines: ["z"],
    });
  });

  test("morreu nos dois lados (memória, tempo): inconclusivo; só na branch: regressão", () => {
    const dead = { failed: true, broken: true, keys: ["(processo morto)"] };
    expect(classify(dead, dead).status).toBe("inconclusivo");
    expect(classify(dead, { failed: false, keys: [] }).status).toBe("regressao");
  });

  test("falha sem erros listados dos dois lados: já falhava", () => {
    expect(classify({ failed: true, keys: [] }, { failed: true, keys: [] }).status).toBe("ja-falhava");
  });
});

test("na main logo depois de um merge, compara com o commit de antes; com --base, respeita a escolha", () => {
  expect(comparesWithParent({ head: "abc", mergeBase: "abc", baseGiven: false })).toBe(true);
  expect(comparesWithParent({ head: "abc", mergeBase: "abc", baseGiven: true })).toBe(false);
  expect(comparesWithParent({ head: "abc", mergeBase: "def", baseGiven: false })).toBe(false);
});

describe("o que a mudança afeta", () => {
  const graph = new Map([
    ["packages/db", { name: "@x/db", deps: [], typecheck: true }],
    ["packages/engine", { name: "@x/engine", deps: ["@x/db"], typecheck: true }],
    ["apps/server", { name: "@x/server", deps: ["@x/engine"], typecheck: true }],
    ["apps/web", { name: "@x/web", deps: [], typecheck: true }],
  ]);

  test("o pacote de um arquivo", () => {
    expect(packageOf("packages/engine/src/a.ts")).toBe("packages/engine");
    expect(packageOf("clients/000-exemplo/client.ts")).toBe("clients");
    expect(packageOf("scripts/i18n.ts")).toBeNull();
  });

  test("um pacote alterado leva junto quem depende dele", () => {
    expect(affectedPackages(["packages/db/src/x.ts"], graph)).toEqual([
      "apps/server",
      "packages/db",
      "packages/engine",
    ]);
    expect(affectedPackages(["apps/web/src/x.tsx"], graph)).toEqual(["apps/web"]);
    expect(affectedPackages(["docs/a.md"], graph)).toEqual([]);
  });

  test("o lockfile leva todos", () => {
    expect(affectedPackages(["bun.lock"], graph)).toHaveLength(4);
  });

  test("testes: os alterados e os que importam ou levam o nome de um arquivo alterado", () => {
    const root = mkdtempSync(join(tmpdir(), "verificar-pr-teste-"));
    try {
      mkdirSync(join(root, "packages/engine/test"), { recursive: true });
      mkdirSync(join(root, "packages/engine/src"), { recursive: true });
      writeFileSync(join(root, "packages/engine/test/gateway.test.ts"), "");
      writeFileSync(join(root, "packages/engine/test/gateway-caps.test.ts"), "");
      writeFileSync(join(root, "packages/engine/test/uses.test.ts"), 'import { x } from "../src/gateway";');
      writeFileSync(join(root, "packages/engine/test/other.test.ts"), 'import { y } from "../src/gateway-two";');
      writeFileSync(join(root, "packages/engine/test/novo.test.ts"), "");
      expect(affectedTests(root, ["packages/engine/src/gateway.ts", "packages/engine/test/novo.test.ts"])).toEqual({
        tests: [
          "packages/engine/test/gateway-caps.test.ts",
          "packages/engine/test/gateway.test.ts",
          "packages/engine/test/novo.test.ts",
          "packages/engine/test/uses.test.ts",
        ],
        hubs: [],
      });
      // Importado por mais testes que o limite: não expande, volta como hub.
      writeFileSync(join(root, "packages/engine/test/uses-2.test.ts"), 'import { x } from "../src/gateway.ts";');
      expect(affectedTests(root, ["packages/engine/src/gateway.ts"], 1)).toEqual({
        tests: ["packages/engine/test/gateway-caps.test.ts", "packages/engine/test/gateway.test.ts"],
        hubs: [["packages/engine/src/gateway.ts", 2]],
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

test("markdown: aprovado, o que passou numa linha por checagem e falhas antigas na tabela", () => {
  const md = markdownReport({
    branch: "b",
    head: "abc",
    base: "origin/main",
    baseSha: "def",
    mergeBase: "def",
    changed: 2,
    deleted: 0,
    pkgSummary: [],
    testsRun: 2,
    testsTotal: 2,
    hubs: [],
    logs: null,
    rows: [
      { check: "typecheck", target: "packages/engine", status: "ok", detail: "", lines: [] },
      { check: "teste", target: "a.test.ts", status: "ok", detail: "3 passaram", lines: [] },
      { check: "teste", target: "b.test.ts", status: "ja-falhava", detail: "1 falharam", lines: [] },
    ],
  });
  expect(md).toContain("**APROVADO (nenhuma regressão).** 2 ok, 1 já falhavam na main, 0 regressões.");
  expect(md).toContain("| typecheck | `packages/engine` | ok |  |");
  expect(md).toContain("| teste | 1 arquivos | ok | |");
  expect(md).toContain("| teste | `b.test.ts` | já falhava na main | 1 falharam |");
  expect(md).toContain("O que já falhava na main não foi corrigido aqui.");
  expect(md).not.toContain("### Regressões");
});

describe("o limite de tempo", () => {
  test("vale também para quem ignora o SIGTERM, como o tsc nativo, e não deixa processo solto", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gate-limite-"));
    try {
      const stubborn = `trap '' TERM; echo $$; while :; do sleep 0.1; done`;
      const started = performance.now();
      const r = await run(dir, ["bash", "-c", stubborn], 1, dir, 1);
      expect(performance.now() - started).toBeLessThan(10_000);
      expect(r).toMatchObject({ timedOut: true, broken: true });
      expect(() => process.kill(Number(r.out.trim().split("\n")[0]), 0)).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
