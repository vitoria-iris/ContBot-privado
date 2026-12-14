import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_BROWSER_SHA256, agentBrowserUrl } from "../../../packages/adapters/src/machine-protocol";
import { buildNumber, CLONE_FOLDERS, contbotVersion } from "../electron/shared/contbot-version";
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
// Read first, so a build that would end unnumbered stops before the long part.
const revision = process.argv.includes("--revision")
  ? (process.argv[process.argv.indexOf("--revision") + 1] ?? "")
  : Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: root }).stdout.toString().trim();
if (!/^[0-9a-f]{40}$/.test(revision)) throw new Error("Revisão desconhecida");
// The build's number: the revision's commit count on main (electron/shared/contbot-version.ts). The GitHub update
// passes it (its snapshot has no git history); otherwise it is counted here, or in the local clone.
const counted = () => {
  for (const dir of [root, ...CLONE_FOLDERS.map((parts) => join(homedir(), ...parts))]) {
    const out = Bun.spawnSync(["git", "rev-list", "--count", revision], { cwd: dir, stderr: "ignore" });
    const n = out.exitCode === 0 ? buildNumber(out.stdout.toString()) : null;
    if (n !== null) return n;
  }
  return null;
};
const build = process.argv.includes("--build")
  ? buildNumber(process.argv[process.argv.indexOf("--build") + 1] ?? "")
  : counted();
if (!build) throw new Error("Número da versão desconhecido");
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
// The signing identity. Chromium keeps the cookie key in the Keychain item "ContBot Safe Storage", and the Keychain
// trusts the app by its signature: an ad hoc one is the binary's own hash, new with every build, so each build or
// "Atualizar ContBot" asked for the Mac password again. A fixed certificate (CONTBOT_SIGN_IDENTITY, else a
// "ContBot Local" self-signed code signing certificate the person made once in Keychain Access) keeps one identity
// across builds. Without one the build stays ad hoc; the certificate is never made here.
const LOCAL_IDENTITY = "ContBot Local";
const signIdentity = (() => {
  const named = process.env.CONTBOT_SIGN_IDENTITY?.trim();
  if (named) return named;
  const found = Bun.spawnSync(["/usr/bin/security", "find-identity", "-v", "-p", "codesigning"], { stderr: "ignore" });
  if (found.exitCode === 0 && found.stdout.toString().includes(`"${LOCAL_IDENTITY}"`)) return LOCAL_IDENTITY;
  console.warn(
    `Aviso: nenhum certificado "${LOCAL_IDENTITY}" encontrado; o app sai com assinatura ad hoc e vai pedir a senha das Chaves ("ContBot Safe Storage") depois de cada build.`,
  );
  return "-";
})();
console.log(`Assinando com: ${signIdentity === "-" ? "ad hoc" : signIdentity}`);
// Keep Apple's release signing settings untouched. Only this generated config is local.
const config = Bun.YAML.parse(readFileSync("electron-builder.yml", "utf8")) as {
  buildVersion?: string;
  mac: { extendInfo: Record<string, string> };
  dmg: { sign: boolean };
  extraMetadata: { version: string };
};
Object.assign(config.mac, {
  identity: signIdentity,
  // No notarization, so no Apple timestamp: signing stays offline and never waits on Apple's server.
  ...(signIdentity === "-" ? {} : { timestamp: "none" }),
  hardenedRuntime: false,
  notarize: false,
  target: [{ target: "dmg", arch: ["arm64"] }],
});
config.dmg.sign = false;
config.mac.extendInfo.ContBotRevision = revision;
config.mac.extendInfo.ContBotBuild = String(build);
config.buildVersion = String(build);
// The embedded server keeps one copy per version, even if upstream did not bump its version.
config.extraMetadata = { version: contbotVersion(pkg.version, build) };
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
