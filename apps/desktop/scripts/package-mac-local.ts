import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { AGENT_BROWSER_SHA256, agentBrowserUrl } from "../../../packages/adapters/src/machine-protocol";
import pkg from "../package.json";

if (process.platform !== "darwin" || process.arch !== "arm64") throw new Error("Use um Mac Apple Silicon.");
const desktop = resolve(import.meta.dir, "..");
const root = resolve(desktop, "../..");
process.chdir(desktop);
const run = (cmd: string[], cwd = desktop) => {
  const result = Bun.spawnSync(cmd, {
    cwd,
    stdout: "inherit",
    stderr: "inherit",
    env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: "false" },
  });
  if (result.exitCode !== 0) throw new Error(`${cmd[0]} falhou`);
};
const bun = [process.execPath, "--no-env-file"];
const bins = join(desktop, "resources/binaries");
mkdirSync(bins, { recursive: true });
if (!process.argv.includes("--reuse-resources")) {
  const stage = join(desktop, "resources/native-stage");
  run([...bun, "scripts/native-package.ts", "folders", "--out", stage, "--version", "local"], root);
  rmSync("resources/native", { recursive: true, force: true });
  renameSync(join(stage, "agentes/local"), "resources/native");
  run(
    [
      ...bun,
      "build",
      "--compile",
      "--target=bun-darwin-arm64",
      "apps/server/runner/main.ts",
      "--outfile",
      join(bins, "agentes-runner"),
    ],
    root,
  );
  run([...bun, "scripts/fetch-agent-desktop.ts", bins, "aarch64-apple-darwin"]);
  const arch = "darwin-arm64";
  const response = await fetch(agentBrowserUrl(arch));
  if (!response.ok) throw new Error(`agent-browser HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== AGENT_BROWSER_SHA256[arch])
    throw new Error("agent-browser inválido");
  const browser = join(bins, "agent-browser");
  writeFileSync(browser, bytes);
  chmodSync(browser, 0o755);
}
for (const file of [
  "native/server/native.js",
  "native/web/index.html",
  "native/licenses/npm",
  ...["agent-browser", "agentes-runner", "agent-desktop", "agent-desktop-macos-helper"].map((x) => `binaries/${x}`),
]) {
  if (!existsSync(`resources/${file}`)) throw new Error(`Falta ${file}`);
}
run([...bun, "scripts/install-electron.ts"]);
run([...bun, "scripts/icons.ts"]);
run([...bun, "scripts/contbot-art.ts"]);
run(["node_modules/.bin/electron-vite", "build"]);
run([...bun, "scripts/verify-preload.ts"]);
// Keep Apple's release signing settings untouched. Only this generated config is ad hoc.
const config = Bun.YAML.parse(readFileSync("electron-builder.yml", "utf8")) as {
  mac: { extendInfo: Record<string, string> };
  dmg: { sign: boolean };
  extraMetadata: { version: string };
};
Object.assign(config.mac, {
  identity: "-",
  hardenedRuntime: false,
  notarize: false,
  target: [{ target: "dmg", arch: ["arm64"] }],
});
config.dmg.sign = false;
const revision = process.argv.includes("--revision")
  ? (process.argv[process.argv.indexOf("--revision") + 1] ?? "")
  : Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: root }).stdout.toString().trim();
if (!/^[0-9a-f]{40}$/.test(revision)) throw new Error("Revisão desconhecida");
config.mac.extendInfo.ContBotRevision = revision;
// The embedded server keeps one copy per version, even if upstream did not bump its version.
config.extraMetadata = { version: `${pkg.version}-contbot.${revision.slice(0, 10)}` };
mkdirSync("release", { recursive: true });
writeFileSync("release/local.json", JSON.stringify(config));
run([
  "node_modules/.bin/electron-builder",
  "--config",
  "release/local.json",
  "--mac",
  "dmg",
  "--arm64",
  "--publish",
  "never",
]);
