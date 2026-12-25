import { describe, expect, test } from "bun:test";
import { roleInSentence } from "../src/lib/format";

describe("a role said inside a sentence", () => {
  test("is lower case but for its acronyms and names", () => {
    expect(roleInSentence("Líder do QG de Tráfego", "pt-BR")).toBe("líder do QG de tráfego");
    expect(roleInSentence("Analista de SEO", "pt-BR")).toBe("analista de SEO");
    expect(roleInSentence("Atendimento no WhatsApp", "pt-BR")).toBe("atendimento no WhatsApp");
    expect(roleInSentence("QA", "en")).toBe("QA");
    expect(roleInSentence("Kundenbetreuung", "de")).toBe("Kundenbetreuung");
  });
});
