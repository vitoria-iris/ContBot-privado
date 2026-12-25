import { describe, expect, test } from "bun:test";
import { PRINCIPAL, principalText } from "../src/principal-name";

describe("the main agent's name (docs/adr/doug-0224-main-agent-conti.md)", () => {
  test("old mentions and the old name read as Conti", () => {
    expect(principalText("Peça ao @doug; o Doug decide. (@Doug, DOUG)")).toBe(
      `Peça ao @conti; o ${PRINCIPAL.name} decide. (@conti, Conti)`,
    );
  });

  test("paths, addresses, identifiers and longer words stay", () => {
    const text = "doug-team docs/adr/doug-0030 doug.md x@doug.com @dougbot @doug-2 DougBot .doug-update";
    expect(principalText(text)).toBe(text);
  });
});
