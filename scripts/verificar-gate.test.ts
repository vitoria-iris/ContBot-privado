import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { $ } from "bun";

// O gate inteiro num repositório de mentira: o que ele existe para barrar tem que sair com 1, com qualquer número de vagas.
setDefaultTimeout(90_000);

const root = mkdtempSync(join(tmpdir(), "gate-de-mentira-"));
const put = (file: string, text: string) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
};
const git = (...args: string[]) =>
  $`git -C ${root} -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false ${args}`.quiet();
const works = 'import { expect, test } from "bun:test";\ntest("vale", () => expect(1).toBe(1));\n';
const breaks = (name: string) =>
  `import { expect, test } from "bun:test";\ntest("${name}", () => expect(1).toBe(2));\n`;

/** Um `tsc` de mentira: cada linha de `src/a.ts` com `ERRO <algo>` é um erro, no formato do de verdade. */
const TSC = `const text = await Bun.file("src/a.ts").text();
const found = [...text.matchAll(/ERRO (\\w+)/g)];
for (const m of found) console.log("src/a.ts(1,1): error TS1: " + m[1]);
process.exit(found.length ? 1 : 0);
`;

async function gate(slots: number) {
  const r =
    await $`bun ${join(import.meta.dir, "verificar-pr.ts")} --repo ${root} --base main --sem-fetch --vagas ${slots}`
      .env({ ...process.env, TMPDIR: root.concat("-tmp") })
      .nothrow()
      .quiet();
  return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
}

beforeAll(async () => {
  mkdirSync(`${root}-tmp`);
  put(
    "package.json",
    JSON.stringify({
      name: "x",
      private: true,
      workspaces: ["packages/*"],
      scripts: { "check:boundaries": "bun scripts/fronteira.ts" },
    }),
  );
  put("scripts/fronteira.ts", 'console.log("boundaries ok");\n');
  mkdirSync(join(root, "apps"));
  put(
    "packages/a/package.json",
    JSON.stringify({ name: "a", version: "0.0.0", scripts: { typecheck: "bun ../../scripts/tsc.ts" } }),
  );
  put("scripts/tsc.ts", TSC);
  put("packages/a/src/a.ts", "// ERRO antigo\n");
  put("packages/a/test/bom.test.ts", works);
  put("packages/a/test/velho.test.ts", breaks("quebrado na main"));
  put(".gitignore", "node_modules\n");
  await $`bun install`.cwd(root).quiet();
  await git("init", "-q", "-b", "main");
  await git("add", "-A");
  await git("commit", "-qm", "main");
  await git("switch", "-qc", "branch");
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(`${root}-tmp`, { recursive: true, force: true });
});

for (const slots of [1, 3]) {
  test(`${slots} vaga(s): o que já falhava na main passa; um teste e um erro de tipo plantados reprovam`, async () => {
    await git("checkout", "-q", "main", "--", ".");
    // Só mexe nos arquivos, sem mudar o resultado: os dois vermelhos da main continuam sendo dela.
    put("packages/a/test/bom.test.ts", `${works}// tocado\n`);
    put("packages/a/test/velho.test.ts", `${breaks("quebrado na main")}// tocado\n`);
    const old = await gate(slots);
    expect(old.out).toContain("2 já falhavam na main, 0 regressões");
    expect(old.code).toBe(0);

    put("packages/a/test/bom.test.ts", breaks("plantado"));
    const badTest = await gate(slots);
    expect(badTest.out).toMatch(/bom\.test\.ts\s+REGRESSÃO/);
    expect(badTest.out).toContain("2 já falhavam na main, 1 regressões");
    expect(badTest.code).toBe(1);

    put("packages/a/test/bom.test.ts", works);
    put("packages/a/src/a.ts", "// ERRO antigo\n// ERRO plantado\n");
    const badType = await gate(slots);
    expect(badType.out).toMatch(/packages\/a\s+REGRESSÃO\s+2 erros; 1 a mais/);
    expect(badType.out).toContain("src/a.ts: TS1 plantado");
    expect(badType.code).toBe(1);

    // Nenhuma worktree temporária fica para trás.
    expect((await git("worktree", "list")).stdout.toString().trim().split("\n")).toHaveLength(1);
  });
}
