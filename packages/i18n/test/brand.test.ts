import { describe, expect, test } from "bun:test";
import { BRAND_NAME, brandText, brandTree, STRINGS } from "../src";
import { brandWords, KEPT_KEYS, UPSTREAM_NAME } from "../src/brand";
import { appDocsUrl, BRAND_SITE, DOWNLOAD_URL } from "../src/docs";
import { loadStrings } from "../src/load";
import { LOCALE_CODES } from "../src/locale";

/** Every string of a tree, with where it is. */
function leaves(node: unknown, path = ""): [string, string][] {
  if (typeof node === "string") return [[path, node]];
  if (!node || typeof node !== "object") return [];
  return Object.entries(node).flatMap(([key, value]) => leaves(value, path ? `${path}.${key}` : key));
}

/**
 * Where the original project's name stays (`KEPT_KEYS`): the license's attribution, and agentes.chat's own import card,
 * which names that product as the one the file comes from.
 */
const kept = (path: string) => [...KEPT_KEYS].some((key) => path.endsWith(key));

describe("this instance's name (ContoBot)", () => {
  test("the product's name becomes ours, as a word", () => {
    expect(BRAND_NAME).toBe("ContoBot");
    expect(brandText("Welcome to agentes.chat")).toBe("Welcome to ContoBot");
    expect(brandText("agentes.chat is ready. Open agentes.chat.")).toBe("ContoBot is ready. Open ContoBot.");
    expect(brandText("o app do agentes.chat, e o agentes.chat Cloud")).toBe("o app do ContoBot, e o ContoBot Cloud");
    expect(brandText("agentes.chat's servers (agentes.chat)")).toBe("ContoBot's servers (ContoBot)");
    expect(brandText("“agentes.chat”: `agentes.chat`")).toBe("“ContoBot”: `ContoBot`");
    expect(brandText("agentes.chat\nagentes.chat")).toBe("ContoBot\nContoBot");
    // The hyphenated name is a word too, and a hyphen that glues a noun on is a word a person reads (`agentes.chat-Server`).
    expect(brandText("Setting up agentes-chat ({{version}}) ...")).toBe("Setting up ContoBot ({{version}}) ...");
    expect(brandText("{{host}} ist kein agentes.chat-Server.")).toBe("{{host}} ist kein ContoBot-Server.");
    expect(brandText("Di mana agentes.chat-mu?")).toBe("Di mana ContoBot-mu?");
  });

  test("an address stays as written: it has to keep working", () => {
    for (const address of [
      "https://agentes.chat/install",
      "`DougBot erased 2026-12-01`",
      "https://agentes.chat",
      "curl -fsSL https://agentes.chat/install | sh",
      "ping@agentes.chat",
      "ContoBot <ping@agentes.chat>",
      "app.agentes.chat",
      "https://app.agentes.chat/api/push-relay/v1",
      "/Applications/agentes.chat.app/Contents/MacOS/agentes-runner",
      "agentes.chat/docs/memory",
      "github.com/agentes-chat/agentes.chat/pull/148",
      "ghcr.io/agentes-chat/speech:latest",
      "notagentes.chat",
    ])
      expect(brandText(address)).toBe(address);
    expect(brandText("Write to help@agentes.chat about agentes.chat.")).toBe(
      "Write to help@agentes.chat about ContoBot.",
    );
  });

  test("a tree of words is renamed whole, and one with nothing to rename comes back as it was", () => {
    const tree = { a: "agentes.chat", b: { c: ["on agentes.chat", 3, null], d: (n: number) => `${n}` }, e: "plain" };
    const out = brandTree(tree);
    expect(out.a).toBe("ContoBot");
    expect(out.b.c).toEqual(["on ContoBot", 3, null]);
    expect(out.b.d).toBe(tree.b.d);
    expect(out.e).toBe("plain");
    const same = { a: "ContoBot", b: { c: ["https://agentes.chat/install"] } };
    expect(brandTree(same)).toBe(same);
  });

  test("no string of the apps names the original project, in any language, but where it is kept", () => {
    for (const code of LOCALE_CODES) {
      const named = leaves(STRINGS[code]).filter(([path, text]) => !kept(path) && brandText(text) !== text);
      expect({ code, named }).toEqual({ code, named: [] });
    }
  });

  test("the strings an app loads come under our name too", async () => {
    for (const code of LOCALE_CODES) {
      const named = leaves(await loadStrings[code]()).filter(([path, text]) => !kept(path) && brandText(text) !== text);
      expect({ code, named }).toEqual({ code, named: [] });
    }
  });

  test("the apps' help and download links stay on this instance's site", () => {
    expect(BRAND_SITE).toBe("https://app.contobot.com.br");
    expect(appDocsUrl()).toBe("https://app.contobot.com.br/docs");
    expect(appDocsUrl("memory")).toBe("https://app.contobot.com.br/docs/memory");
    expect(appDocsUrl("computers", "folders")).toBe("https://app.contobot.com.br/docs/computers#folders");
    expect(DOWNLOAD_URL).toBe("https://app.contobot.com.br/download");
    for (const url of [appDocsUrl("wiki"), DOWNLOAD_URL]) expect(url).not.toContain(UPSTREAM_NAME);
  });
});

describe("the name inside a compound or with a case ending", () => {
  test("a hyphen that glues a noun on is a word a person reads", () => {
    expect(brandText("Öffne die DougBot-App. Dein DougBot-Konto.")).toBe(
      "Öffne die ContoBot-App. Dein ContoBot-Konto.",
    );
    expect(brandText("Het Doug-team en het DougBot-abonnement")).toBe("Het ContoBot-team en het ContoBot-abonnement");
    expect(brandText("Doug-Teams, Doug-Wallet-Credits")).toBe("ContoBot-Teams, ContoBot-Wallet-Credits");
    // A hyphen and a digit, or a hyphen and a path, is a file or a version, not a compound.
    expect(brandText("DougBot-1.2.dmg and DougBot-/x")).toBe("DougBot-1.2.dmg and DougBot-/x");
  });

  test("Polish and German endings keep the name's ending", () => {
    expect(brandText("Nie znalazłem tego adresu w DougBocie.")).toBe("Nie znalazłem tego adresu w ContoBocie.");
    expect(brandText("Rola DOUGA czeka. Proszę Douga o połączenia z Dougiem.")).toBe(
      "Rola ContoBota czeka. Proszę ContoBota o połączenia z ContoBotem.",
    );
    expect(brandText("Aplikacja DougBota i DougBotem")).toBe("Aplikacja ContoBota i ContoBotem");
    expect(brandText("Live-Stimme und Dougs Telefonleitung")).toBe("Live-Stimme und ContoBots Telefonleitung");
  });

  test("no string of any language leaves naming the product by its old name", () => {
    const old = /(^|[^\w@./:-])(?:DougBot|Doug|DOUG)(?!\w*_)\w*/;
    for (const code of LOCALE_CODES) {
      const named = leaves(STRINGS[code]).filter(([path, text]) => !kept(path) && old.test(text));
      expect({ code, named: named.map(([path]) => path) }).toEqual({ code, named: [] });
    }
  });
});

describe("the upstream's mascot by name", () => {
  test("reads as the product's name, never inside a word, an address or a lowercase handle", () => {
    expect(brandText("O Time Doug e a Doug Wallet")).toBe(`O Time ${BRAND_NAME} e a ${BRAND_NAME} Wallet`);
    expect(brandText("O papel do DOUG.")).toBe(`O papel do ${BRAND_NAME}.`);
    expect(brandText("@Doug preciso")).toBe(`@${BRAND_NAME} preciso`);
    expect(brandText("Douglas, @doug, docs/adr/doug-0030-time-doug.md, dougbot.app")).toBe(
      "Douglas, @doug, docs/adr/doug-0030-time-doug.md, dougbot.app",
    );
  });

  test("a screen's own words, functions included", () => {
    const words = brandWords({ title: "Time Doug", failed: (name: string) => `${name}: veja a conversa com o Doug.` });
    expect(words.title).toBe(`Time ${BRAND_NAME}`);
    expect(words.failed("Rosa")).toBe(`Rosa: veja a conversa com o ${BRAND_NAME}.`);
  });
});
