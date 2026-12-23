/**
 * How the Mac's own build of ContoBot is signed, and what that means for the Keychain.
 *
 * Chromium keeps the key that seals the app's cookies (the sign-in) in the login Keychain, in the item
 * "ContoBot Safe Storage", and the Keychain lets an app read it by the app's code signature: the item's access list holds
 * the app's designated requirement from the moment a person chose "Permitir Sempre". With an ad hoc signature that
 * requirement is the binary's own hash (`cdhash`), new with every build, so every build that is installed over the last
 * one is a stranger to the item and the Mac asks for the login password again. A certificate that stays the same
 * (`ContoBot Local`, made once by the person, never by the app) gives a requirement that survives builds.
 *
 * Nothing here makes a certificate, changes a Keychain item or turns the cookies' encryption off. It reads, so the build
 * script and the in-app update can say, before and after the build, whether the next restart will ask for the password.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** The name of the self-signed code-signing certificate the person makes once in Keychain Access. */
export const LOCAL_IDENTITY = "ContoBot Local";
/** The name the certificate was made with before the rename: a Mac that has it keeps signing with it. */
export const LEGACY_IDENTITY = "ContBot Local";

/** What a bundle's signature is, as `codesign` reports it. */
export type Signature =
  | { kind: "unsigned" }
  | { kind: "adhoc" }
  /** `requirement` is the designated requirement: the part the Keychain compares from one build to the next. */
  | { kind: "certificate"; authority: string; requirement: string };

/**
 * The signature behind `codesign -dv --verbose=2` (`display`, its stderr) and `codesign -dr -` (`requirement`, its
 * stdout). An ad hoc signature says `Signature=adhoc` (and `flags=…(adhoc)`) and its requirement is a `cdhash`.
 */
export function parseSignature(display: string, requirement: string): Signature {
  if (/not signed at all/i.test(display) || /not signed at all/i.test(requirement)) return { kind: "unsigned" };
  const designated = /designated\s*=>\s*(.+)/.exec(requirement)?.[1]?.trim() ?? "";
  if (
    /^Signature=adhoc\s*$/m.test(display) ||
    /flags=0x[0-9a-f]+\([^)]*\badhoc\b/i.test(display) ||
    /^cdhash\b/.test(designated)
  )
    return { kind: "adhoc" };
  const authority = /^Authority=(.+)$/m.exec(display)?.[1]?.trim() ?? "";
  return designated === "" && authority === ""
    ? { kind: "unsigned" }
    : { kind: "certificate", authority, requirement: designated };
}

/** Reads the signature of an app bundle. Throws only when `codesign` itself cannot run. */
export async function readSignature(app: string): Promise<Signature> {
  const ask = async (args: string[]) => {
    try {
      const { stdout, stderr } = await run("/usr/bin/codesign", [...args, app]);
      return { stdout, stderr };
    } catch (error) {
      const { stdout = "", stderr = "", code } = error as { stdout?: string; stderr?: string; code?: unknown };
      // `codesign` exits 1 for a bundle with no signature: that is an answer, not a failure to run.
      if (typeof code === "number" && /not signed at all/i.test(stderr)) return { stdout, stderr };
      throw error;
    }
  };
  const display = await ask(["-dv", "--verbose=2"]);
  const requirement = await ask(["-dr", "-"]);
  return parseSignature(display.stderr + display.stdout, requirement.stdout + requirement.stderr);
}

/**
 * Whether the Keychain will ask for the password at the first start of `next` installed over `installed`:
 * `steady` (the same certificate: no), `once` (a certificate that is new to the Keychain item: once, and "Permitir
 * Sempre" makes it the last time), `every-update` (an ad hoc or no signature: after every build).
 */
export type KeyOutlook = "steady" | "once" | "every-update";

export function keychainOutlook(installed: Signature | null, next: Signature): KeyOutlook {
  if (next.kind !== "certificate") return "every-update";
  if (installed?.kind === "certificate" && installed.requirement === next.requirement) return "steady";
  return "once";
}

/**
 * What to expect before the build exists: the certificate is valid and the app installed carries it (`steady`),
 * valid but the installed app is something else (`once`), or there is nothing to sign with (`every-update`).
 */
export function expectedOutlook(
  installed: Signature | null,
  identity: IdentityState,
  name: string = LOCAL_IDENTITY,
): KeyOutlook {
  if (identity !== "valid") return "every-update";
  const wanted = name.trim();
  if (!wanted || installed?.kind !== "certificate") return "once";
  const same =
    installed.authority === wanted ||
    (wanted.length >= 8 && installed.requirement.toLowerCase().includes(wanted.toLowerCase()));
  return same ? "steady" : "once";
}

/** Whether the certificate is there to sign with: `valid`, `untrusted` (made but not trusted for code signing), `missing`. */
export type IdentityState = "valid" | "untrusted" | "missing";

/**
 * From the two lists of `security find-identity -p codesigning`: `valid` is the one with `-v` (what `codesign` and
 * electron-builder sign with, and the only one they read), `all` the one without it, which also lists a certificate
 * that was made but is not trusted yet. `name` may be a certificate's name or its hash.
 */
export function identityState(name: string, valid: string, all: string): IdentityState {
  const wanted = name.trim();
  if (!wanted) return "missing";
  const isEntry = (line: string) => /^\s*\d+\)\s+/.test(line);
  const hasValid = valid
    .split("\n")
    .some((line) => isEntry(line) && !line.includes("(Missing required extension)") && line.includes(wanted));
  if (hasValid) return "valid";
  const hasAny = all.split("\n").some((line) => isEntry(line) && line.includes(wanted));
  return hasAny ? "untrusted" : "missing";
}

/** Looks the certificate up in the login Keychain's search list. A Mac with no `security` answers `missing`. */
export async function signingIdentityState(name: string = LOCAL_IDENTITY): Promise<IdentityState> {
  const list = async (args: string[]) => {
    try {
      return (await run("/usr/bin/security", ["find-identity", ...args, "-p", "codesigning"])).stdout;
    } catch {
      return "";
    }
  };
  return identityState(name, await list(["-v"]), await list([]));
}

/** The identity to sign with when none is named: the certificate this Mac already has, under either name. */
export async function defaultIdentity(
  state: (name: string) => Promise<IdentityState> = signingIdentityState,
): Promise<string> {
  if ((await state(LOCAL_IDENTITY)) === "valid") return LOCAL_IDENTITY;
  return (await state(LEGACY_IDENTITY)) === "valid" ? LEGACY_IDENTITY : LOCAL_IDENTITY;
}

/** What a person does once on the Mac so builds keep one signature. Said the same by the build and by the update. */
export const SIGNING_STEPS = [
  "1. Abra o Acesso às Chaves › menu Acesso às Chaves › Assistente de Certificado › Criar um Certificado…",
  `2. Nome: ${LOCAL_IDENTITY} · Tipo de identidade: Autoassinada · Tipo de certificado: Assinatura de Código › Criar.`,
  "3. Dê dois cliques no certificado, abra Confiar e em “Ao usar este certificado” escolha Sempre Confiar.",
  `4. No Terminal, confira: security find-identity -v -p codesigning (a lista deve mostrar "${LOCAL_IDENTITY}").`,
  "5. Atualize de novo. Quando o Mac pedir a senha das Chaves (“ContoBot Safe Storage”), escolha Permitir Sempre.",
].join("\n");

/** Why the Mac will ask for its password, and what to do, for each way the signing can fail. */
export function signingAdvice(
  outlook: KeyOutlook,
  identity: IdentityState | null,
  name: string = LOCAL_IDENTITY,
): { message: string; detail: string } | null {
  if (outlook === "steady") return null;
  if (outlook === "once")
    return {
      message: "A atualização usa o certificado fixo",
      detail: `Na primeira vez com este certificado o Mac pede a senha de login para o item “ContoBot Safe Storage” nas Chaves: escolha Permitir Sempre. Nas próximas atualizações ele não pede de novo.`,
    };
  const why =
    identity === "untrusted"
      ? `O certificado "${name}" existe, mas ainda não é confiável para assinar código, então o macOS o ignora.`
      : identity === "valid"
        ? `O certificado "${name}" existe, mas a montagem não conseguiu assinar com ele.`
        : `Este Mac não tem o certificado "${name}".`;
  return {
    message: "Assinatura ad hoc: o Mac vai pedir a senha a cada atualização",
    detail: `${why} Sem um certificado fixo, cada versão nova é um app diferente para o macOS e, ao reiniciar, ele pede a senha de login do Mac para liberar o item “ContoBot Safe Storage” (a chave do login), a cada atualização.\n\nPara parar de ser pedida, uma vez só:\n${SIGNING_STEPS}`,
  };
}
