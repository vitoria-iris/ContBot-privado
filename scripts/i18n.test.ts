import { describe, expect, test } from "bun:test";
import { flatten } from "../packages/i18n/test/check-locale";
import { languagesOf, outdatedKeys, SURFACES } from "./i18n";

describe("what the apps say", () => {
  test("no surface sends people to write in: there is no support channel to write to", () => {
    const writeIn =
      /send us|contact us|write to us|let us know|reach out|our support|support team|pra gente|fale com a gente|nos avise|entre em contato|contate o suporte/i;
    const said = Object.entries(SURFACES).flatMap(([surface, s]) =>
      [...flatten(s.en), ...flatten(s.ptBR)].map(([key, text]) => ({ surface, key, text })),
    );
    expect(said.filter((s) => writeIn.test(s.text))).toEqual([]);
  });
});

describe("translation tools", () => {
  test("a command takes one language, several, or all the translated ones", () => {
    expect(languagesOf("es")).toEqual(["es"]);
    expect(languagesOf("es,fr,es")).toEqual(["es", "fr"]);
    const all = languagesOf("all") ?? [];
    expect(all).toContain("zh-Hans");
    expect(all).not.toContain("en");
    expect(all).not.toContain("pt-BR");
    // One wrong code refuses the whole run: a typo must not read as "nothing missing".
    for (const wrong of [undefined, "", ",", "en", "pt-BR", "xx", "es,xx"]) expect(languagesOf(wrong)).toBeNull();
  });

  test("a translated key whose English changed since is outdated, with the English it was translated from", () => {
    const en = { approve: "Approve and run", files_one: "One file", files_other: "{{count}} files", cancel: "Cancel" };
    const es = { approve: "Aprobar", files_one: "Un archivo", files_other: "{{count}} archivos", cancel: "Cancelar" };
    const sources = {
      approve: { value: "Approve" },
      files: { value: { one: "One file", other: "{{count}} files" } },
    };
    expect([...outdatedKeys(en, es, sources)]).toEqual([
      ["approve", { value: "Approve" }],
      // Translated before the English was kept: nobody knows what from.
      ["cancel", undefined],
    ]);
  });
});
