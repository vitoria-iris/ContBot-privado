#!/usr/bin/env bun
/**
 * Gate local de um pull request: substitui a checagem de CI do GitHub, desligada neste fork por custo.
 *
 * Compara a branch atual com `origin/main` (pelo merge-base) e roda, só no que a branch mudou:
 *   - typecheck dos pacotes alterados e dos que dependem deles (`cd <pacote> && timeout 300 bun run typecheck`);
 *   - lint (Biome, a ferramenta de `bun run lint`) nos arquivos alterados;
 *   - `bun run check:boundaries`;
 *   - `bun run i18n:missing <idioma>` para cada idioma, quando a branch mexe em textos;
 *   - os arquivos de teste alterados e os que importam um arquivo alterado, cada um no seu processo.
 * As checagens andam ao mesmo tempo, até `--vagas` por vez e só enquanto a memória livre cobre a próxima
 * (`verificar-fila.ts`); a mais demorada começa primeiro. Um teste que falha assim roda de novo depois, sozinho.
 * Cada falha roda de novo em `origin/main`, numa worktree temporária limpa, e sai como "regressão" (só a branch
 * falha, ou falha com erros a mais) ou "já falhava na main" (os mesmos erros lá). Falhas da main não são corrigidas
 * aqui, e a suíte inteira nunca roda.
 *
 * Rodado na própria `main` logo depois de um merge (o commit já é o de `origin/main`, nada a comparar), compara com a
 * `main` de antes dele, o primeiro pai do commit: testa o que o merge trouxe, junto com o que já estava na `main`.
 *
 * Uso: bun run verificar [--repo <worktree>] [--base origin/main] [--markdown [arquivo]] [--max-testes N]
 *                        [--todos-testes] [--sem-fetch] [--manter-logs] [--vagas N]
 * --todos-testes inclui os testes de quem importa um arquivo muito usado (um `index.ts`, as fixtures comuns).
 * --vagas muda quantas checagens andam ao mesmo tempo (o padrão são os núcleos menos um, até 3; 1 é uma por vez).
 * Sai com 1 só quando há regressão; 2 quando o próprio gate não pôde rodar.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, normalize } from "node:path";
import { $ } from "bun";
import { cgroupLimitMb, defaultSlots, runQueue } from "./verificar-fila";

export type Status = "ok" | "ja-falhava" | "regressao" | "inconclusivo";

export interface Row {
  check: string;
  target: string;
  status: Status;
  detail: string;
  /** As linhas de erro novas (ou todas, quando a main nem tem o alvo), para o relatório. */
  lines: string[];
}

/** Uma execução: o código de saída, a saída inteira e se não chegou ao fim (tempo esgotado ou processo morto). */
interface Run {
  code: number;
  out: string;
  timedOut: boolean;
  broken: boolean;
}

/** O que um alvo deu numa árvore. `broken`: a ferramenta não terminou, então os erros listados não dizem tudo. */
export interface Outcome {
  failed: boolean;
  keys: string[];
  broken?: boolean;
}

const TYPECHECK_SECONDS = 300;
const TEST_SECONDS = 300;
/** Acima de quantos testes importadores um arquivo alterado deixa de puxar os testes dele (ver `affectedTests`). */
const HUB_LIMIT = 30;
const LINT_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".jsonc", ".css"]);

/** Onde ficam os textos de cada idioma: uma mudança aqui faz o gate rodar `i18n:missing` (scripts/i18n.ts). */
export const I18N_PATHS = [
  "packages/i18n/",
  "apps/mobile/src/i18n/",
  "apps/mobile/src/features/i18n/",
  "apps/desktop/src/i18n/",
  "packages/engine/src/email/words",
  "packages/engine/src/push/messages",
  "scripts/i18n.ts",
];

/** Mudanças que valem para todos os pacotes: o typecheck roda em todos. */
const EVERYTHING = ["package.json", "bun.lock", "bunfig.toml", "tsconfig.json", "tsconfig.base.json"];

// ---------------------------------------------------------------------------------------------------------------
// Leitura das saídas: cada ferramenta vira uma lista de chaves comparáveis entre a branch e a main. As chaves
// deixam de fora linha e coluna, que mudam quando a branch só empurra o código para baixo.

/** Erros do `tsc`: arquivo, código e mensagem. Aceita o formato clássico e o "bonito". */
export function tscErrors(out: string): string[] {
  const keys: string[] = [];
  for (const line of out.split("\n")) {
    const m =
      line.match(/^(.+?)\(\d+,\d+\): error (TS\d+): (.*)$/) ?? line.match(/^(.+?):\d+:\d+ - error (TS\d+): (.*)$/);
    if (m) keys.push(`${m[1]?.trim()}: ${m[2]} ${m[3]?.trim()}`);
  }
  return keys;
}

/** Erros do Biome no formato `--reporter=github`: arquivo, regra e mensagem. Avisos ficam de fora. */
export function biomeErrors(out: string): string[] {
  const keys: string[] = [];
  for (const line of out.split("\n")) {
    const m = line.match(/^::error (.*?)::(.*)$/);
    if (!m) continue;
    const props = Object.fromEntries(
      (m[1] ?? "").split(",").map((p) => {
        const i = p.indexOf("=");
        return [p.slice(0, i), p.slice(i + 1)];
      }),
    );
    keys.push(`${props.file ?? "?"}: ${props.title ?? "?"} ${(m[2] ?? "").trim()}`);
  }
  return keys;
}

/** Testes que falharam num `bun test`: o nome de cada `(fail)`, sem o tempo. */
export function failedTests(out: string): string[] {
  const keys: string[] = [];
  for (const line of out.split("\n")) {
    const m = line.match(/^\s*\(fail\) (.*?)(?: \[[\d.]+m?s\])?\s*$/);
    if (m?.[1]) keys.push(m[1]);
  }
  return keys;
}

/** As linhas que a branch tem a mais que a main, contando repetidas (dois erros iguais na branch e um na main: um novo). */
export function newKeys(branch: string[], main: string[]): string[] {
  const left = new Map<string, number>();
  for (const k of main) left.set(k, (left.get(k) ?? 0) + 1);
  const extra: string[] = [];
  for (const k of branch) {
    const n = left.get(k) ?? 0;
    if (n > 0) left.set(k, n - 1);
    else extra.push(k);
  }
  return extra;
}

/**
 * Classifica uma falha da branch pelo que a main deu no mesmo alvo. `branchKeys` vazio com falha quer dizer que a
 * ferramenta caiu antes de listar erros (um import quebrado, o tempo): conta como uma falha só, `"(o alvo falhou)"`.
 */
export function classify(branch: Outcome, main: Outcome | null): { status: Status; lines: string[] } {
  if (!branch.failed) return { status: "ok", lines: [] };
  // Os dois lados morreram (memória, tempo): não dá para saber se a branch piorou.
  if (branch.broken && main?.broken) return { status: "inconclusivo", lines: [] };
  const mine = branch.keys.length > 0 ? branch.keys : ["(o alvo falhou)"];
  if (main === null || !main.failed) return { status: "regressao", lines: mine };
  const theirs = main.keys.length > 0 ? main.keys : ["(o alvo falhou)"];
  const extra = newKeys(mine, theirs);
  return extra.length > 0 ? { status: "regressao", lines: extra } : { status: "ja-falhava", lines: [] };
}

// ---------------------------------------------------------------------------------------------------------------
// O que a branch mudou e o que isso afeta.

/** O pacote de um arquivo: `apps/<x>`, `packages/<x>` ou `clients`; `null` para o resto do repositório. */
export function packageOf(file: string): string | null {
  const m = file.match(/^(apps|packages)\/([^/]+)\//);
  if (m) return `${m[1]}/${m[2]}`;
  return file.startsWith("clients/") ? "clients" : null;
}

export const isTestFile = (file: string) => /\.test\.(ts|tsx|js|jsx)$/.test(file);

/** Os pacotes do monorepo com `typecheck` e, para cada um, os pacotes do workspace de que ele depende. */
function workspaceGraph(root: string): Map<string, { name: string; deps: string[]; typecheck: boolean }> {
  const dirs: string[] = [];
  for (const top of ["apps", "packages"]) {
    for (const d of readdirSync(join(root, top)))
      if (existsSync(join(root, top, d, "package.json"))) dirs.push(`${top}/${d}`);
  }
  if (existsSync(join(root, "clients/package.json"))) dirs.push("clients");
  const graph = new Map<string, { name: string; deps: string[]; typecheck: boolean }>();
  for (const dir of dirs) {
    const pkg = JSON.parse(readFileSync(join(root, dir, "package.json"), "utf8"));
    const all = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies };
    const deps = Object.entries(all)
      .filter(([, v]) => String(v).startsWith("workspace:"))
      .map(([k]) => k);
    graph.set(dir, { name: pkg.name, deps, typecheck: Boolean(pkg.scripts?.typecheck) });
  }
  return graph;
}

/** Pacotes a checar: os alterados e todos os que dependem deles, direta ou indiretamente. */
export function affectedPackages(
  changed: string[],
  graph: Map<string, { name: string; deps: string[]; typecheck: boolean }>,
): string[] {
  const everything = changed.some((f) => EVERYTHING.includes(f));
  const hit = new Set<string>();
  if (everything) for (const dir of graph.keys()) hit.add(dir);
  for (const f of changed) {
    const p = packageOf(f);
    if (p && graph.has(p)) hit.add(p);
  }
  const byName = new Map([...graph].map(([dir, p]) => [p.name, dir]));
  let grew = true;
  while (grew) {
    grew = false;
    for (const [dir, p] of graph) {
      if (hit.has(dir)) continue;
      if (p.deps.some((d) => hit.has(byName.get(d) ?? ""))) {
        hit.add(dir);
        grew = true;
      }
    }
  }
  return [...hit].filter((d) => graph.get(d)?.typecheck).sort();
}

/** Os arquivos de teste de um diretório, sem `node_modules` nem saídas de build. */
function testFilesUnder(root: string, dir: string): string[] {
  const glob = new Bun.Glob("**/*.test.{ts,tsx,js,jsx}");
  const files: string[] = [];
  if (!existsSync(join(root, dir))) return files;
  for (const f of glob.scanSync({ cwd: join(root, dir) })) {
    if (/(^|\/)(node_modules|dist|out|release)\//.test(f)) continue;
    files.push(join(dir, f));
  }
  return files.sort();
}

/** Os caminhos que um import relativo pode ser: o arquivo com cada extensão, ou o `index` da pasta. */
function candidatesOf(base: string): string[] {
  const exts = [".ts", ".tsx", ".js", ".jsx", ".mjs"];
  const noExt = base.replace(/\.(m?js|jsx?|tsx?)$/, "");
  return [base, ...exts.map((e) => noExt + e), ...exts.map((e) => `${noExt}/index${e}`)];
}

/** Os imports relativos de um arquivo, já como caminhos do repositório. */
export function relativeImports(file: string, text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(
    /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\bmock\.module\(\s*)["'](\.{1,2}\/[^"']+)["']/g,
  )) {
    const spec = m[1];
    if (spec) out.push(normalize(join(dirname(file), spec)));
  }
  return out;
}

/**
 * Os testes de uma mudança: cada arquivo de teste alterado e os testes do mesmo pacote (ou da mesma pasta de topo,
 * como `scripts/` e `deploy/`) que importam um arquivo alterado por caminho relativo, ou que levam o nome dele
 * (`gateway.ts` → `gateway.test.ts`, `gateway-caps.test.ts`). Imports pelo nome do pacote (`@contobot/engine`) não
 * contam: levariam a suíte inteira. Um arquivo importado por mais de `hubLimit` testes (um `index.ts` que reexporta
 * tudo, as fixtures comuns) não expande: volta em `hubs`, com quantos testes o importam, e o typecheck cobre a mudança.
 */
export function affectedTests(
  root: string,
  changed: string[],
  hubLimit = HUB_LIMIT,
): { tests: string[]; hubs: [string, number][] } {
  const tests = new Set<string>();
  const hubs: [string, number][] = [];
  const scopes = new Map<string, string[]>();
  for (const f of changed) {
    if (isTestFile(f)) {
      if (existsSync(join(root, f))) tests.add(f);
      continue;
    }
    if (!/\.(ts|tsx|js|jsx|mjs)$/.test(f)) continue;
    const scope = packageOf(f) ?? f.split("/")[0] ?? "";
    if (!scope || scope === f) continue;
    const list = scopes.get(scope) ?? [];
    list.push(f);
    scopes.set(scope, list);
  }
  for (const [scope, files] of scopes) {
    const all = testFilesUnder(root, scope).map((t) => ({
      t,
      name: basename(t).replace(/\.test\.[jt]sx?$/, ""),
      imports: new Set(relativeImports(t, readFileSync(join(root, t), "utf8"))),
    }));
    for (const f of files) {
      const stem = basename(f, extname(f));
      for (const x of all) if (stem !== "index" && (x.name === stem || x.name.startsWith(`${stem}-`))) tests.add(x.t);
      const users = all.filter((x) => [...x.imports].some((i) => candidatesOf(i).includes(f)));
      if (hubLimit > 0 && users.length > hubLimit) hubs.push([f, users.length]);
      else for (const x of users) tests.add(x.t);
    }
  }
  return { tests: [...tests].sort(), hubs: hubs.sort((a, b) => b[1] - a[1]) };
}

// ---------------------------------------------------------------------------------------------------------------
// Execução.

/** O que está rodando agora, para um Ctrl-C não deixar processo solto (o `timeout` repassa o sinal ao comando). */
const running = new Set<Bun.Subprocess>();
let stopping = false;

/**
 * Roda um comando com limite de tempo. O `tsc` nativo ignora o SIGTERM do `timeout` e, com a máquina na troca, seguia
 * por dezenas de minutos; `-k` mata o grupo inteiro `grace` segundos depois do limite (ou de um Ctrl-C). Os caminhos absolutos da árvore saem da saída, para a branch e a main baterem. */
export async function run(cwd: string, command: string[], seconds: number, root = cwd, grace = 10): Promise<Run> {
  if (stopping) throw new Error("interrompido");
  const started = performance.now();
  const proc = Bun.spawn(["timeout", "-k", String(grace), String(seconds), ...command], {
    cwd,
    env: { ...process.env, CI: "true", FORCE_COLOR: "0", NO_COLOR: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  running.add(proc);
  const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  const code = await proc.exited;
  running.delete(proc);
  const out = `${stdout}\n${stderr}`.replaceAll(`${root}/`, "");
  const killed = code === 137 || /terminated by signal SIG(KILL|SEGV|ABRT)/.test(out);
  // Morto pelo `-k`, o `timeout` sai com 137, como quem ficou sem memória: o relógio diz qual dos dois foi.
  const timedOut = code === 124 || (killed && performance.now() - started >= seconds * 1000);
  return { code, out, timedOut, broken: timedOut || killed };
}

/** Uma árvore onde os alvos rodam: a da branch e, sob demanda, a worktree temporária da main. */
interface Tree {
  root: string;
  label: string;
}

function parseArgs(argv: string[]) {
  const opts = {
    repo: "",
    base: "origin/main",
    baseGiven: false,
    markdown: null as string | null,
    maxTests: 0,
    allTests: false,
    fetch: true,
    keepLogs: false,
    slots: defaultSlots(),
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} precisa de um valor`);
      return v;
    };
    if (a === "--repo") opts.repo = next();
    else if (a === "--base") {
      opts.base = next();
      opts.baseGiven = true;
    } else if (a === "--markdown") opts.markdown = argv[i + 1] && !argv[i + 1]?.startsWith("--") ? next() : "-";
    else if (a === "--max-testes") opts.maxTests = Number(next());
    else if (a === "--todos-testes") opts.allTests = true;
    else if (a === "--sem-fetch") opts.fetch = false;
    else if (a === "--manter-logs") opts.keepLogs = true;
    else if (a === "--vagas") {
      opts.slots = Number(next());
      if (!Number.isInteger(opts.slots) || opts.slots < 1)
        throw new Error("--vagas precisa de um número a partir de 1");
    } else if (a === "-h" || a === "--help") {
      const doc = readFileSync(import.meta.path, "utf8").split("*/")[0] ?? "";
      console.log(doc.replace(/^#!.*\n\/\*\*\n?/, "").replace(/^ \* ?/gm, ""));
      process.exit(0);
    } else throw new Error(`opção desconhecida: ${a}`);
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const start = opts.repo || process.cwd();
  const root = (await $`git -C ${start} rev-parse --show-toplevel`.text()).trim();
  const logs = mkdtempSync(join(tmpdir(), "verificar-pr-"));
  const say = (s: string) => console.error(s);

  if (opts.fetch && opts.base.startsWith("origin/")) {
    say(`buscando ${opts.base}…`);
    await $`git -C ${root} fetch --quiet origin ${opts.base.slice("origin/".length)}`.nothrow();
  }
  const head = (await $`git -C ${root} rev-parse --short HEAD`.text()).trim();
  const branch = (await $`git -C ${root} rev-parse --abbrev-ref HEAD`.text()).trim();
  let mergeBase = (await $`git -C ${root} merge-base HEAD ${opts.base}`.nothrow().text()).trim();
  if (!mergeBase) throw new Error(`sem merge-base entre HEAD e ${opts.base}`);
  const headSha = (await $`git -C ${root} rev-parse HEAD`.text()).trim();
  if (comparesWithParent({ head: headSha, mergeBase, baseGiven: opts.baseGiven })) {
    const parent = (await $`git -C ${root} rev-parse HEAD^1`.nothrow().text()).trim();
    if (!parent) throw new Error("HEAD já é a base e não tem commit anterior para comparar");
    say(`HEAD já é ${opts.base}: comparando com o commit de antes dele (${parent.slice(0, 9)}), o que o merge trouxe`);
    // "HEAD^1" no relatório diz de onde a base veio; o hash curto vai ao lado.
    opts.base = "HEAD^1";
    mergeBase = parent;
  }
  const baseSha = (await $`git -C ${root} rev-parse --short ${opts.base}`.text()).trim();

  // O que mudou desde o merge-base: commits, mudanças ainda não commitadas e arquivos novos fora do Git.
  const diff = (await $`git -C ${root} diff --name-only --diff-filter=d ${mergeBase}`.text()).split("\n");
  const untracked = (await $`git -C ${root} ls-files --others --exclude-standard`.text()).split("\n");
  const changed = [...new Set([...diff, ...untracked].map((s) => s.trim()).filter(Boolean))].sort();
  const deleted = (await $`git -C ${root} diff --name-only --diff-filter=D ${mergeBase}`.text())
    .split("\n")
    .filter(Boolean);

  say(`branch ${branch} (${head}) contra ${opts.base} (${baseSha}), merge-base ${mergeBase.slice(0, 9)}`);
  say(`${changed.length} arquivos alterados, ${deleted.length} apagados`);

  if (!existsSync(join(root, "node_modules"))) {
    say("instalando dependências na branch (bun install --frozen-lockfile)…");
    const r = await run(root, ["bun", "install", "--frozen-lockfile"], 900);
    if (r.code !== 0) throw new Error(`bun install falhou na branch:\n${r.out.slice(-2000)}`);
  }

  const graph = workspaceGraph(root);
  // Um package.json da raiz que só mudou em `scripts` (um atalho novo, como o deste gate) não afeta pacote nenhum.
  const touched = [...changed, ...deleted];
  const rootPkg = touched.indexOf("package.json");
  if (rootPkg >= 0 && (await onlyScriptsChanged(root, mergeBase))) touched.splice(rootPkg, 1);
  const packages = affectedPackages(touched, graph);
  const lintFiles = changed.filter((f) => LINT_EXTENSIONS.has(extname(f)));
  const found = affectedTests(root, [...changed, ...deleted], opts.allTests ? 0 : HUB_LIMIT);
  let tests = found.tests;
  const totalTests = tests.length;
  if (opts.maxTests > 0 && tests.length > opts.maxTests) tests = tests.slice(0, opts.maxTests);
  const i18n = [...changed, ...deleted].some((f) => I18N_PATHS.some((p) => f.startsWith(p)));
  const pkgSummary = summarizeChanged(changed, deleted);

  // Os alvos: cada um sabe rodar numa árvore e transformar a saída em chaves.
  interface Target {
    check: string;
    target: string;
    /** A memória que costuma pedir, em MB, e o quanto demora perto das outras: a maior começa primeiro. */
    mb: number;
    weight: number;
    /** Roda e diz se falhou; `null` quando o alvo não existe nessa árvore (um teste novo, um pacote novo). */
    exec: (tree: Tree) => Promise<(Outcome & { detail: string }) | null>;
  }
  const targets: Target[] = [];
  for (const dir of packages) {
    targets.push({
      check: "typecheck",
      target: dir,
      ...typecheckCost(dir),
      exec: async (tree) => {
        if (!existsSync(join(tree.root, dir, "package.json"))) return null;
        const r = await run(join(tree.root, dir), ["bun", "run", "typecheck"], TYPECHECK_SECONDS, tree.root);
        saveLog(logs, tree, `typecheck-${dir}`, r.out);
        const keys = tscErrors(r.out);
        if (r.timedOut)
          return { failed: true, broken: true, keys: ["(tempo esgotado: 5 min)"], detail: "tempo esgotado" };
        if (r.broken)
          return { failed: true, broken: true, keys: ["(processo morto)"], detail: "processo morto (memória?)" };
        return { failed: r.code !== 0, keys, detail: r.code === 0 ? "" : `${keys.length} erros` };
      },
    });
  }
  if (lintFiles.length > 0) {
    targets.push({
      check: "lint",
      target: `${lintFiles.length} arquivos`,
      mb: 500,
      weight: 10,
      exec: async (tree) => {
        const here = lintFiles.filter((f) => existsSync(join(tree.root, f)));
        if (here.length === 0) return null;
        const r = await run(
          tree.root,
          [
            "bunx",
            "biome",
            "check",
            "--reporter=github",
            "--no-errors-on-unmatched",
            "--files-ignore-unknown=true",
            ...here,
          ],
          600,
        );
        saveLog(logs, tree, "lint", r.out);
        const keys = biomeErrors(r.out);
        const failed = r.code !== 0;
        return {
          failed,
          keys: failed && keys.length === 0 ? ["(biome falhou sem listar erros)"] : keys,
          detail: failed ? `${keys.length} erros` : "",
        };
      },
    });
  }
  targets.push({
    check: "boundaries",
    target: "repositório",
    mb: 500,
    weight: 25,
    exec: async (tree) => {
      const r = await run(tree.root, ["bun", "run", "check:boundaries"], 600);
      saveLog(logs, tree, "boundaries", r.out);
      const keys = r.out
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("$") && l !== "boundaries ok");
      return { failed: r.code !== 0, keys, detail: r.code === 0 ? "" : `${keys.length} linhas` };
    },
  });
  if (i18n) {
    const locales = await i18nLocales(root);
    for (const code of locales) {
      targets.push({
        check: "i18n:missing",
        target: code,
        mb: 300,
        weight: 1,
        exec: async (tree) => {
          const keys = await i18nMissing(tree.root, code, logs, tree);
          if (keys === null) return null;
          // Falta de tradução só conta como falha quando a branch deixa textos novos sem tradução; a lista da main é a régua.
          return { failed: keys.length > 0, keys, detail: `${keys.length} textos sem tradução` };
        },
      });
    }
  }
  for (const file of tests) {
    targets.push({
      check: "teste",
      target: file,
      mb: 1200,
      // Um arquivo de teste maior costuma demorar mais; o teto deixa os typechecks grandes na frente.
      weight: Math.min(30, statSync(join(root, file)).size / 4000),
      exec: async (tree) => {
        if (!existsSync(join(tree.root, file))) return null;
        const r = await run(tree.root, ["bun", "test", `./${file}`], TEST_SECONDS);
        saveLog(logs, tree, `test-${file}`, r.out);
        const keys = failedTests(r.out);
        if (r.broken) {
          const why = r.timedOut ? "tempo esgotado: 5 min" : "processo morto";
          return { failed: true, broken: true, keys: [...keys, `(${why})`], detail: why };
        }
        const pass = r.out.match(/^\s*(\d+) pass/m)?.[1] ?? "?";
        return {
          failed: r.code !== 0,
          keys,
          detail: r.code === 0 ? `${pass} passaram` : `${keys.length || "?"} falharam, ${pass} passaram`,
        };
      },
    });
  }

  // Sob um teto de memória, o `tsc` (Go) limpa mais cedo em vez de morrer nele: o do apps/server, sozinho, pede 7 GB.
  const cap = cgroupLimitMb();
  if (cap >= 6000 && cap < 16_000) process.env.GOMEMLIMIT ??= `${Math.floor(cap * 0.7)}MiB`;

  const tree: Tree = { root, label: "branch" };
  // Uma só worktree da main, criada na primeira falha e esperada por quem mais precisar dela.
  let mainTree: Promise<Tree> | null = null;
  const base = () => {
    if (stopping) throw new Error("interrompido");
    mainTree ??= mainWorktree(root, opts.base, say);
    return mainTree;
  };
  const placed: (Row | null)[] = new Array(targets.length).fill(null);
  const cleanup = async () => {
    if (mainTree) {
      const made = await mainTree.catch(() => null);
      mainTree = null;
      if (made) {
        await $`git -C ${root} worktree remove --force ${made.root}`.nothrow().quiet();
        rmSync(made.root, { recursive: true, force: true });
      }
      await $`git -C ${root} worktree prune`.nothrow().quiet();
    }
    dropEmpty(join(root, "i18n-work"));
    if (!opts.keepLogs && placed.every((r) => !r || r.status === "ok")) rmSync(logs, { recursive: true, force: true });
  };
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.on(sig, () => {
      stopping = true;
      for (const p of running) p.kill();
      void cleanup().then(() => process.exit(130));
    });
  }

  /** Compara com a main o que falhou na branch. `alone`: nada mais roda agora, então um teste pode tirar a prova. */
  const judge = async (t: Target, mine: Outcome & { detail: string }, alone: boolean): Promise<Row> => {
    const mainRoot = await base();
    say(`    ${t.check} ${t.target} falhou; rodando o mesmo alvo em ${opts.base}…`);
    const theirs = await t.exec(mainRoot);
    let { status, lines } = classify(mine, theirs);
    let flaky = false;
    // Testes de tempo falham às vezes numa máquina ocupada: uma regressão de teste roda mais uma vez na branch.
    if (alone && status === "regressao" && t.check === "teste" && (theirs !== null || opts.slots > 1)) {
      say("    parece regressão; rodando de novo na branch para descartar instabilidade…");
      const again = await t.exec(tree);
      if (again) {
        const second = classify(again, theirs);
        if (second.status !== "regressao") flaky = true;
        ({ status, lines } = second);
      }
    }
    const detail =
      theirs === null
        ? `${mine.detail}; não existe em ${opts.base}`
        : status === "regressao"
          ? `${mine.detail}; ${lines.length} a mais que em ${opts.base}`
          : status === "inconclusivo"
            ? `${mine.detail}; o mesmo em ${opts.base}, rode de novo numa máquina com mais memória`
            : `${mine.detail}; igual em ${opts.base}`;
    const shown = flaky ? `${detail} (instável: na 1ª rodada falhou mais, na 2ª igual à main ou ok)` : detail;
    return { check: t.check, target: t.target, status, detail: shown, lines };
  };

  try {
    // Todas as checagens na branch, as mais demoradas primeiro. Um erro de typecheck, lint ou fronteira é sempre o
    // mesmo, então a comparação com a main segue na mesma vaga; um teste pode ter falhado só pela máquina cheia, e
    // espera a fila esvaziar para ser comparado sozinho.
    const order = targets.map((t, at) => ({ t, at })).sort((a, b) => b.t.weight - a.t.weight || a.at - b.at);
    const suspects: { t: Target; at: number; mine: Outcome & { detail: string } }[] = [];
    await runQueue(
      order,
      ({ t }) => t.mb,
      async ({ t, at }, i) => {
        say(`[${i + 1}/${targets.length}] ${t.check} ${t.target}`);
        const mine = await t.exec(tree);
        if (mine === null) return;
        if (!mine.failed)
          placed[at] = { check: t.check, target: t.target, status: "ok", detail: mine.detail, lines: [] };
        // Quem morreu (tempo, memória) com outras checagens ao lado também espera: a culpa pode ser da companhia.
        else if (t.check === "teste" || (mine.broken && opts.slots > 1)) suspects.push({ t, at, mine });
        else placed[at] = await judge(t, mine, false);
      },
      { slots: opts.slots },
    );
    for (const { t, at, mine } of suspects.sort((a, b) => a.at - b.at)) {
      const solo = mine.broken && opts.slots > 1 ? ((await t.exec(tree)) ?? mine) : mine;
      placed[at] = solo.failed
        ? await judge(t, solo, true)
        : { check: t.check, target: t.target, status: "ok", detail: solo.detail, lines: [] };
    }
  } finally {
    await cleanup();
  }
  const rows = placed.filter((r) => r !== null);

  const report = {
    branch,
    head,
    base: opts.base,
    baseSha,
    mergeBase: mergeBase.slice(0, 9),
    changed: changed.length,
    deleted: deleted.length,
    pkgSummary,
    testsRun: tests.length,
    testsTotal: totalTests,
    hubs: found.hubs,
    rows,
    logs: existsSync(logs) ? logs : null,
  };
  if (report.logs) writeFileSync(join(report.logs, "relatorio.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(textReport(report));
  if (opts.markdown !== null) {
    const md = markdownReport(report);
    if (opts.markdown === "-") console.log(`\n${md}`);
    else {
      writeFileSync(opts.markdown, md);
      say(`markdown em ${opts.markdown}`);
    }
  }
  process.exit(rows.some((r) => r.status === "regressao") ? 1 : 0);
}

/**
 * Se o gate deve comparar com o commit de antes do atual: quando ninguém escolheu a base e o commit já é ela (a `main`
 * logo depois de um merge), comparar com ela não testaria nada.
 */
export function comparesWithParent(o: { head: string; mergeBase: string; baseGiven: boolean }): boolean {
  return !o.baseGiven && o.head === o.mergeBase;
}

/** Se o package.json da raiz mudou só em `scripts` desde o merge-base. */
async function onlyScriptsChanged(root: string, mergeBase: string): Promise<boolean> {
  const before = await $`git -C ${root} show ${mergeBase}:package.json`.nothrow().text();
  if (!before) return false;
  try {
    const strip = (text: string) => {
      const { scripts: _, ...rest } = JSON.parse(text);
      return JSON.stringify(rest);
    };
    return strip(before) === strip(readFileSync(join(root, "package.json"), "utf8"));
  } catch {
    return false;
  }
}

/** A worktree temporária de `base`, fora do repositório, com as dependências instaladas. */
async function mainWorktree(root: string, base: string, say: (s: string) => void): Promise<Tree> {
  const dir = mkdtempSync(join(tmpdir(), "verificar-pr-main-"));
  say(`criando worktree temporária de ${base} em ${dir}…`);
  await $`git -C ${root} worktree add --quiet --detach ${dir} ${base}`;
  try {
    const r = await run(dir, ["bun", "install", "--frozen-lockfile"], 900);
    if (r.code !== 0) throw new Error(`bun install falhou na worktree de ${base}:\n${r.out.slice(-2000)}`);
  } catch (error) {
    await $`git -C ${root} worktree remove --force ${dir}`.nothrow().quiet();
    throw error;
  }
  return { root: dir, label: "main" };
}

/** Os idiomas que `i18n:missing` aceita: todos menos inglês e português, que são as fontes. */
async function i18nLocales(root: string): Promise<string[]> {
  const r = await run(
    root,
    [
      "bun",
      "-e",
      'import { LOCALES } from "./packages/i18n/src/locale"; console.log(LOCALES.map((l) => l.code).join(" "))',
    ],
    120,
  );
  return r.out
    .trim()
    .split(/\s+/)
    .filter((c) => c && c !== "en" && c !== "pt-BR");
}

/**
 * Roda `i18n:missing <code>` e devolve as chaves listadas (arquivo e chave). O script escreve em `i18n-work/` (fora do
 * Git); o que já estava lá é guardado antes e posto de volta depois, para o gate não apagar trabalho de tradução.
 */
async function i18nMissing(root: string, code: string, logs: string, tree: Tree): Promise<string[] | null> {
  if (!existsSync(join(root, "scripts/i18n.ts"))) return null;
  const out = join(root, "i18n-work", `${code}.todo.json`);
  const kept = existsSync(out) ? readFileSync(out) : null;
  try {
    const r = await run(root, ["bun", "run", "i18n:missing", code], 300);
    saveLog(logs, tree, `i18n-${code}`, r.out);
    if (r.code !== 0 || !existsSync(out)) return ["(i18n:missing falhou)"];
    const todo = JSON.parse(readFileSync(out, "utf8")) as {
      items: { file: string; key: string; outdated?: unknown }[];
    };
    return todo.items.map((it) => `${it.file}: ${it.key}${it.outdated ? " (desatualizado)" : ""}`);
  } finally {
    if (kept) writeFileSync(out, kept);
    else {
      // A pasta fica até o fim do gate (`dropEmpty`): outro idioma pode estar escrevendo nela agora.
      rmSync(out, { force: true });
    }
  }
}

function dropEmpty(dir: string) {
  if (existsSync(dir) && readdirSync(dir).length === 0) rmSync(dir, { recursive: true, force: true });
}

function saveLog(logs: string, tree: Tree, name: string, out: string) {
  writeFileSync(join(logs, `${tree.label}--${name.replace(/[^\w.-]+/g, "_")}.log`), out);
}

/**
 * Memória de pico (`/usr/bin/time`, dez/2026) e peso (perto do tempo, em segundos) dos typechecks grandes, para a fila:
 * dois deles juntos não cabem no servidor de 16 GB, então só andam ao lado das checagens leves.
 */
const TYPECHECK_COST: Record<string, { mb: number; weight: number }> = {
  "apps/web": { mb: 5800, weight: 90 },
  "apps/server": { mb: 7000, weight: 40 },
  "packages/engine": { mb: 5900, weight: 35 },
  "apps/mobile": { mb: 3100, weight: 14 },
};
const typecheckCost = (dir: string) => TYPECHECK_COST[dir] ?? { mb: 1800, weight: 12 };

/** Quantos arquivos a branch mudou em cada pacote (e fora deles). */
export function summarizeChanged(changed: string[], deleted: string[]): [string, number][] {
  const count = new Map<string, number>();
  for (const f of [...changed, ...deleted]) {
    const p = packageOf(f) ?? "(raiz e outros)";
    count.set(p, (count.get(p) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

interface Report {
  branch: string;
  head: string;
  base: string;
  baseSha: string;
  mergeBase: string;
  changed: number;
  deleted: number;
  pkgSummary: [string, number][];
  testsRun: number;
  testsTotal: number;
  hubs: [string, number][];
  rows: Row[];
  logs: string | null;
}

const WORDS: Record<Status, string> = {
  ok: "ok",
  "ja-falhava": "já falhava na main",
  regressao: "REGRESSÃO",
  inconclusivo: "inconclusivo",
};

function counts(rows: Row[]) {
  return {
    ok: rows.filter((r) => r.status === "ok").length,
    old: rows.filter((r) => r.status === "ja-falhava").length,
    bad: rows.filter((r) => r.status === "regressao").length,
    unsure: rows.filter((r) => r.status === "inconclusivo").length,
  };
}

const hubText = (hubs: [string, number][], name: (f: string) => string) =>
  hubs.map(([f, n]) => `${name(f)} (${n} testes)`).join(", ");

function summaryLine(c: ReturnType<typeof counts>): string {
  const parts = [`${c.ok} ok`, `${c.old} já falhavam na main`, `${c.bad} regressões`];
  if (c.unsure > 0) parts.push(`${c.unsure} inconclusivas`);
  return parts.join(", ");
}

function verdict(c: ReturnType<typeof counts>): string {
  if (c.bad > 0) return "REPROVADO (há regressão da branch)";
  if (c.unsure > 0) return "SEM REGRESSÃO NO QUE TERMINOU (há checagens inconclusivas)";
  return "APROVADO (nenhuma regressão)";
}

/** A saída para o terminal: uma tabela por checagem e o resumo. */
export function textReport(r: Report): string {
  const lines: string[] = [];
  lines.push("", `Gate local: ${r.branch} (${r.head}) contra ${r.base} (${r.baseSha})`);
  lines.push(`Alterados: ${r.changed} arquivos, apagados: ${r.deleted}`);
  lines.push(`Por pacote: ${r.pkgSummary.map(([p, n]) => `${p} ${n}`).join(", ")}`);
  if (r.testsRun < r.testsTotal) lines.push(`Testes: ${r.testsRun} de ${r.testsTotal} arquivos (--max-testes)`);
  if (r.hubs.length > 0)
    lines.push(`Sem os testes de quem importa (--todos-testes para incluir): ${hubText(r.hubs, (f) => f)}`);
  const w = Math.max(10, ...r.rows.map((x) => x.target.length));
  for (const check of [...new Set(r.rows.map((x) => x.check))]) {
    lines.push("", check);
    for (const row of r.rows.filter((x) => x.check === check)) {
      lines.push(`  ${row.target.padEnd(w)}  ${WORDS[row.status].padEnd(18)}  ${row.detail}`);
      for (const l of row.status === "regressao" ? row.lines.slice(0, 10) : []) lines.push(`      ${l}`);
      if (row.status === "regressao" && row.lines.length > 10) lines.push(`      … e mais ${row.lines.length - 10}`);
    }
  }
  const c = counts(r.rows);
  lines.push("", `Resumo: ${summaryLine(c)}`);
  if (r.logs) lines.push(`Logs: ${r.logs}`);
  lines.push(`Resultado: ${verdict(c)}`);
  return lines.join("\n");
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

/** O texto para o corpo do PR. */
export function markdownReport(r: Report): string {
  const c = counts(r.rows);
  const out: string[] = [];
  out.push("## Gate local (`bun run verificar`)", "");
  out.push(
    `Branch \`${r.branch}\` em \`${r.head}\`, comparada com \`${r.base}\` em \`${r.baseSha}\` (merge-base \`${r.mergeBase}\`). ` +
      `${r.changed} arquivos alterados e ${r.deleted} apagados.`,
  );
  out.push("", `**${verdict(c)}.** ${summaryLine(c)}.`, "");
  out.push("| Checagem | Alvo | Resultado | Detalhe |", "| --- | --- | --- | --- |");
  // O que passou vira uma linha por checagem, e só o que falhou aparece alvo por alvo, para a tabela caber no PR.
  for (const check of [...new Set(r.rows.map((x) => x.check))]) {
    const rows = r.rows.filter((x) => x.check === check);
    const ok = rows.filter((x) => x.status === "ok");
    if (ok.length === 1 && rows.length === 1) {
      out.push(`| ${check} | \`${cell(ok[0]?.target ?? "")}\` | ok | ${cell(ok[0]?.detail ?? "")} |`);
    } else if (ok.length > 0) {
      out.push(`| ${check} | ${ok.length} ${check === "teste" ? "arquivos" : "alvos"} | ok | |`);
    }
    for (const row of rows.filter((x) => x.status !== "ok")) {
      out.push(`| ${check} | \`${cell(row.target)}\` | ${WORDS[row.status]} | ${cell(row.detail)} |`);
    }
  }
  if (r.testsRun < r.testsTotal)
    out.push("", `Rodaram ${r.testsRun} de ${r.testsTotal} arquivos de teste afetados (--max-testes).`);
  if (r.hubs.length > 0) {
    out.push(
      "",
      `Arquivos alterados que muitos testes importam, cobertos pelo typecheck e sem os testes de quem os importa ` +
        `(\`--todos-testes\` para incluir): ${hubText(r.hubs, (f) => `\`${f}\``)}.`,
    );
  }
  const bad = r.rows.filter((x) => x.status === "regressao");
  if (bad.length > 0) {
    out.push("", "### Regressões", "");
    for (const row of bad) {
      out.push(`<details><summary>${row.check} <code>${row.target}</code></summary>`, "", "```");
      out.push(...row.lines.slice(0, 40), ...(row.lines.length > 40 ? [`… e mais ${row.lines.length - 40}`] : []));
      out.push("```", "</details>");
    }
  }
  if (r.rows.some((x) => x.status === "ja-falhava")) {
    out.push("", "O que já falhava na main não foi corrigido aqui.");
  }
  out.push(
    "",
    "_CI do GitHub desligado por custo: este é o resultado do gate local (`bun run verificar`), rodado fora do GitHub._",
  );
  return out.join("\n");
}

if (import.meta.main) {
  main().catch((e) => {
    console.error(`verificar: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(2);
  });
}
