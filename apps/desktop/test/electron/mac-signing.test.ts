import { expect, test } from "bun:test";
import { readUpdateNote, updateNotice } from "../../electron/main/github-update-notice";
import {
  expectedOutlook,
  identityState,
  keychainOutlook,
  LOCAL_IDENTITY,
  parseSignature,
  SIGNING_STEPS,
  signingAdvice,
} from "../../electron/shared/mac-signing";

const ADHOC_DISPLAY = `Identifier=app.contobot.desktop
Format=app bundle with Mach-O thin (arm64)
CodeDirectory v=20400 size=541 flags=0x2(adhoc) hashes=7+7 location=embedded
Signature=adhoc
TeamIdentifier=not set`;
const ADHOC_DR = '# designated => cdhash H"4f2c5a0b8f7e1d3c9a6b5e4d3c2b1a0f9e8d7c6b"';
const CERT_DISPLAY = `Identifier=app.contobot.desktop
CodeDirectory v=20400 size=541 flags=0x0(none) hashes=7+7 location=embedded
Signature size=1558
Authority=ContoBot Local
TeamIdentifier=not set`;
const dr = (leaf: string) => `# designated => identifier "app.contobot.desktop" and certificate leaf = H"${leaf}"`;

test("an ad hoc app reads as ad hoc, by its flags, its signature line or its cdhash requirement", () => {
  expect(parseSignature(ADHOC_DISPLAY, ADHOC_DR)).toEqual({ kind: "adhoc" });
  expect(parseSignature("", ADHOC_DR)).toEqual({ kind: "adhoc" });
  expect(parseSignature("flags=0x20002(adhoc,linker-signed)", "")).toEqual({ kind: "adhoc" });
});

test("a certificate-signed app reads with its authority and the requirement the Keychain compares", () => {
  expect(parseSignature(CERT_DISPLAY, dr("aa11"))).toEqual({
    kind: "certificate",
    authority: LOCAL_IDENTITY,
    requirement: 'identifier "app.contobot.desktop" and certificate leaf = H"aa11"',
  });
});

test("a bundle with no signature reads as unsigned", () => {
  expect(parseSignature("app.app: code object is not signed at all", "")).toEqual({ kind: "unsigned" });
  expect(parseSignature("", "")).toEqual({ kind: "unsigned" });
});

test("the password is asked after every update when the build is ad hoc, once for a new certificate, never for the same one", () => {
  const adhoc = parseSignature(ADHOC_DISPLAY, ADHOC_DR);
  const a = parseSignature(CERT_DISPLAY, dr("aa11"));
  const b = parseSignature(CERT_DISPLAY, dr("bb22"));
  expect(keychainOutlook(adhoc, adhoc)).toBe("every-update");
  expect(keychainOutlook(a, adhoc)).toBe("every-update");
  expect(keychainOutlook({ kind: "unsigned" }, { kind: "unsigned" })).toBe("every-update");
  expect(keychainOutlook(adhoc, a)).toBe("once");
  expect(keychainOutlook(null, a)).toBe("once");
  expect(keychainOutlook(a, b)).toBe("once");
  expect(keychainOutlook(a, a)).toBe("steady");
});

test("before the build: no valid certificate means every update, a valid one means steady only if it is already installed", () => {
  const a = parseSignature(CERT_DISPLAY, dr("aa11bb22cc33"));
  const adhoc = parseSignature(ADHOC_DISPLAY, ADHOC_DR);
  expect(expectedOutlook(a, "missing")).toBe("every-update");
  expect(expectedOutlook(a, "untrusted")).toBe("every-update");
  expect(expectedOutlook(adhoc, "valid")).toBe("once");
  expect(expectedOutlook(null, "valid")).toBe("once");
  expect(expectedOutlook(a, "valid")).toBe("steady");
  expect(expectedOutlook(a, "valid", "AA11BB22CC33")).toBe("steady");
});

test("a certificate that was made but is not trusted is told apart from one that is missing", () => {
  const all = `  1) ABCDEF "ContoBot Local"\n     1 identities found`;
  const valid = `  0 valid identities found`;
  expect(identityState(LOCAL_IDENTITY, valid, all)).toBe("untrusted");
  expect(identityState(LOCAL_IDENTITY, `  1) ABCDEF "ContoBot Local"\n     1 valid identities found`, all)).toBe(
    "valid",
  );
  expect(
    identityState(
      LOCAL_IDENTITY,
      `  1) ABCDEF "ContoBot Local" (Missing required extension)\n     1 valid identities found`,
      all,
    ),
  ).toBe("untrusted");
  expect(identityState(LOCAL_IDENTITY, valid, "     0 identities found")).toBe("missing");
  expect(identityState("ABCDEF", valid, all)).toBe("untrusted");
  expect(identityState("", valid, all)).toBe("missing");
});

test("the advice names the Keychain item and the steps only when the password will be asked", () => {
  expect(signingAdvice("steady", "valid")).toBeNull();
  const adhoc = signingAdvice("every-update", "missing");
  expect(adhoc?.message).toContain("ad hoc");
  expect(adhoc?.detail).toContain("ContoBot Safe Storage");
  expect(adhoc?.detail).toContain(SIGNING_STEPS);
  expect(signingAdvice("every-update", "untrusted")?.detail).toContain("não é confiável");
  expect(signingAdvice("every-update", "valid")?.detail).toContain("não conseguiu assinar");
  expect(signingAdvice("every-update", "missing", "Meu Cert")?.detail).toContain('"Meu Cert"');
  expect(signingAdvice("once", "valid")?.detail).toContain("Permitir Sempre");
});

test("the note left for the restart carries the Keychain advice and the first start says it", () => {
  const note = { from: "a", to: "b", fromLabel: "1", toLabel: "2", changes: "x", signing: "Aviso da chave" };
  expect(readUpdateNote(JSON.stringify(note))).toEqual(note);
  expect(readUpdateNote(JSON.stringify({ ...note, signing: 3 }))).toBeNull();
  expect(updateNotice(note, "b")?.detail).toContain("Aviso da chave");
  const { signing: _, ...plain } = note;
  expect(updateNotice(plain, "b")?.detail).not.toContain("Aviso");
  expect(updateNotice(note, "a")?.detail).not.toContain("Aviso");
});
