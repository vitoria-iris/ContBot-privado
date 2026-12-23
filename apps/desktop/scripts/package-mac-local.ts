import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_BROWSER_SHA256, agentBrowserUrl } from "../../../packages/adapters/src/machine-protocol";
import { buildNumber, CLONE_FOLDERS, contobotVersion } from "../electron/shared/contobot-version";
import {
  defaultIdentity,
  LOCAL_IDENTITY,
  readSignature,
  SIGNING_STEPS,
  signingIdentityState,
} from "../electron/shared/mac-signing";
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
// The build's number: the revision's commit count on main (electron/shared/contobot-version.ts). The GitHub update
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
run([...bun, "scripts/contobot-art.ts"]);
run(["node_modules/.bin/electron-vite", "build"]);
run([...bun, "scripts/verify-preload.ts"]);
// The signing identity. Chromium keeps the cookie key in the Keychain item "ContoBot Safe Storage", and the Keychain
// trusts the app by its signature: an ad hoc one is the binary's own hash, new with every build, so each build or
// "Atualizar ContoBot" asked for the Mac password again. A fixed certificate (CONTOBOT_SIGN_IDENTITY, else a
// "ContoBot Local" self-signed code signing certificate the person made once in Keychain Access, and trusted for code
// signing) keeps one identity across builds. Without one the build stays ad hoc and says so; the certificate is never
// made here. `--require-signature` turns that into a failure instead of a warning.
const requireSignature = process.argv.includes("--require-signature");
const named = process.env.CONTOBOT_SIGN_IDENTITY?.trim() || process.env.CONTBOT_SIGN_IDENTITY?.trim();
const wanted = named || (await defaultIdentity());
const state = await signingIdentityState(wanted);
// electron-builder signs only with an identity `security find-identity -v` lists, and when it can't find the one it
// was told to use it warns and builds unsigned, which on Apple Silicon ends ad hoc. So a name that was asked for and
// isn't valid stops the build here, instead of quietly becoming ad hoc.
if (named && state !== "valid")
  throw new Error(
    `CONTOBOT_SIGN_IDENTITY="${named}" não está entre as identidades válidas do Mac (security find-identity -v -p codesigning).`,
  );
const signIdentity = state === "valid" ? wanted : "-";
const adhocWarning = (reason: string) =>
  [
    "",
    "================ ATENÇÃO: ASSINATURA AD HOC ================",
    reason,
    "Sem um certificado fixo, ao reiniciar depois de instalar este build o Mac pede a senha de login (item",
    '"ContoBot Safe Storage" das Chaves) a cada atualização.',
    "",
    "Para parar de ser pedida, uma vez só:",
    SIGNING_STEPS,
    "============================================================",
    "",
  ].join("\n");
if (signIdentity === "-") {
  const reason =
    state === "untrusted"
      ? `O certificado "${wanted}" existe, mas não é confiável para assinar código (security find-identity -v não o lista).`
      : `Nenhum certificado "${wanted}" encontrado.`;
  if (requireSignature) throw new Error(adhocWarning(reason));
  console.warn(adhocWarning(reason));
}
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
config.mac.extendInfo.ContoBotRevision = revision;
config.mac.extendInfo.ContoBotBuild = String(build);
config.buildVersion = String(build);
// The embedded server keeps one copy per version, even if upstream did not bump its version.
config.extraMetadata = { version: contobotVersion(pkg.version, build) };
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
// What was really signed, read back from the app: the build's own claim ("Assinando com") is not the proof.
const builtApp = join(desktop, "release/mac-arm64/ContoBot.app");
const signature = await readSignature(builtApp);
if (signature.kind === "certificate") {
  console.log(`Assinatura conferida: certificado "${signature.authority}"; requisito: ${signature.requirement}`);
  console.log(
    `Confira no Mac: codesign -dr - /Applications/ContoBot.app (deve mostrar "certificate leaf", não "cdhash").`,
  );
} else {
  const message = adhocWarning(
    signIdentity === "-"
      ? "Este build ficou com assinatura ad hoc, como avisado acima."
      : `Este build devia estar assinado com "${signIdentity}", mas o app saiu ${signature.kind === "adhoc" ? "ad hoc" : "sem assinatura"}.`,
  );
  console.warn(message);
  if (requireSignature || signIdentity !== "-") throw new Error("O build não saiu com a assinatura esperada.");
}
