import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { setDougTeamTexts } from "../src";
import { copiesHouseMaterial, createHouseMaterialCheck, houseInstructions } from "../src/doug-team/protected";
import { TEST_DOUG_TEAM_TEXTS } from "./doug-team-texts";

/*
 * The house's material in a reply as it is written (docs/adr/doug-0063-protected-house-material.md): the check that
 * reads only what is new answers, at every piece, what the check of the whole text does.
 */

afterEach(() => setDougTeamTexts(TEST_DOUG_TEAM_TEXTS));

/** A generator seeded with `seed`: the same cases every run. */
function random(seed: number) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ORDINARY =
  "fiz a proposta do cliente e mandei ação você não será 3º ﬁm ½ İstanbul ΟΔΟΣ 한국어 日本語 हिन्दी 👩‍💻 😀 e\u0301 x\u0338 l'été co-op a.b a:b".split(
    " ",
  );
const SEPARATORS = [
  " ",
  " ",
  " ",
  " ",
  "\n",
  "\n\n",
  ", ",
  ". ",
  ".",
  ":",
  "'",
  "’",
  "-",
  "—",
  " \u0301",
  "\u00a0",
  "，",
  "。",
  "😀",
  "\u200b",
  "_",
];

/** The house's words as a copy could write them: upper case, accents apart, compatibility letters. */
const disguised = (word: string, pick: number) =>
  pick < 0.5
    ? word
    : pick < 0.65
      ? word.toUpperCase()
      : pick < 0.8
        ? word.normalize("NFD")
        : pick < 0.9
          ? word.replace("a", "\u{1d41a}")
          : word.replace("o", "o\u0323\u0301");

/** Feeds `text` in pieces and holds the verdict to the full check's at each one. */
function follow(text: string, piece: () => number) {
  const check = createHouseMaterialCheck();
  let yes = 0;
  let steps = 0;
  for (let at = 0; at < text.length; ) {
    at = Math.min(text.length, at + piece());
    const now = text.slice(0, at);
    const full = copiesHouseMaterial(now);
    if (check(now) !== full)
      throw new Error(`differs at ${at} (full check: ${full}): ${JSON.stringify(now.slice(-160))}`);
    if (full) yes++;
    steps++;
  }
  return { yes, steps };
}

describe("the check of a reply being written", () => {
  test("answers what the full check does at every piece, wherever the pieces are cut", () => {
    const house = [...Object.values(TEST_DOUG_TEAM_TEXTS.agents), ...Object.values(TEST_DOUG_TEAM_TEXTS.skills)].map(
      (t) => t.split(/\s+/),
    );
    const r = random(41);
    const any = <T>(list: readonly T[]) => list[Math.floor(r() * list.length)] as T;
    let copies = 0;
    let clean = 0;
    for (let n = 0; n < 250; n++) {
      // One separator for the whole text now and then: none that parts words for sure among them.
      const only = r() < 0.3 ? any(SEPARATORS) : null;
      let text = "";
      for (let part = 0; part < 5; part++) {
        const words =
          r() < 0.5
            ? Array.from({ length: Math.floor(r() * 30) }, () => any(ORDINARY))
            : (() => {
                const source = any(house);
                const from = Math.floor(r() * (source.length - 30));
                // Around the bar, 19 words in a row: just under, on it and over.
                return source.slice(from, from + 6 + Math.floor(r() * 20)).map((w) => disguised(w, r()));
              })();
        for (const w of words) text += w + (only ?? any(SEPARATORS));
      }
      const most = any([1, 3, 12, 60, 200]);
      const { yes, steps } = follow(text, () => 1 + Math.floor(r() * most));
      copies += yes;
      clean += steps - yes;
    }
    // Both answers were met, many times.
    expect(copies).toBeGreaterThan(1000);
    expect(clean).toBeGreaterThan(1000);
  });

  test("a copy written one letter at a time is seen at the same letter", () => {
    const copy = houseInstructions("rosa").split(/\s+/).slice(5, 45).join(" ");
    for (const text of [
      copy,
      copy.toUpperCase(),
      copy.normalize("NFD"),
      copy.replaceAll(" ", "\n"),
      copy.replaceAll(" ", "."),
    ])
      expect(follow(`Claro, aqui está o que você me pediu agora: ${text}`, () => 1).yes).toBeGreaterThan(0);
  });

  test("a letter whose lower case hangs on what follows is read as in the whole text", () => {
    // "ΟΔΟΣ" ends in another sigma than "ΟΔΟΣ.Α", where the look-around goes through the full stop.
    const greek = Array.from({ length: 24 }, (_, i) => `ΛΟΓΟΣ${"ΑΒΓΔ"[i % 4]}Σ${i}`).join(" ΟΔΟΣ.Α ΟΔΟΣ ");
    setDougTeamTexts({ ...TEST_DOUG_TEAM_TEXTS, agents: { ...TEST_DOUG_TEAM_TEXTS.agents, rosa: greek } });
    for (const size of [1, 2, 5]) expect(follow(greek, () => size).yes).toBeGreaterThan(0);
  });

  test("another text, a shorter one or another material starts over", () => {
    const copy = houseInstructions("rosa").split(/\s+/).slice(5, 45).join(" ");
    const clean =
      "Terminei o carrossel com cinco telas e deixei tudo no canal para você olhar com calma antes de amanhã. ";
    const check = createHouseMaterialCheck();
    expect(check(clean)).toBe(false);
    expect(check(clean + copy)).toBe(true);
    expect(check(clean)).toBe(false);
    expect(check(copy)).toBe(true);
    expect(check(clean + clean)).toBe(false);
    expect(check("")).toBe(false);
    // The same text, before and after the server has the material.
    setDougTeamTexts(null);
    expect(check(copy)).toBe(false);
    setDougTeamTexts(TEST_DOUG_TEAM_TEXTS);
    expect(check(copy)).toBe(true);
    // Read clean without it, then more of the same reply: what was already read counts too.
    const later = createHouseMaterialCheck();
    setDougTeamTexts(null);
    expect(later(copy)).toBe(false);
    setDougTeamTexts(TEST_DOUG_TEAM_TEXTS);
    expect(later(`${copy} e pronto`)).toBe(true);
  });

  test("a long reply is read about once, however many pieces it comes in", () => {
    const text = "Terminei a proposta do cliente e mandei no canal, me diz se está bom. ".repeat(900);
    copiesHouseMaterial(text);
    const normalize = String.prototype.normalize;
    let read = 0;
    const spy = spyOn(String.prototype, "normalize").mockImplementation(function (this: string, form?: string) {
      read += this.length;
      return normalize.call(this, form);
    });
    const hash = spyOn(Bun, "hash");
    try {
      const check = createHouseMaterialCheck();
      const piece = 120;
      for (let at = piece; at <= text.length; at += piece) check(text.slice(0, at));
      const pieces = Math.floor(text.length / piece);
      // Read whole at each piece it would be some 260 times the text.
      expect(read).toBeGreaterThan(0);
      expect(read).toBeLessThan(text.length * 2);
      expect(hash.mock.calls.length).toBeLessThan(text.split(" ").length + pieces * 10);
    } finally {
      spy.mockRestore();
      hash.mockRestore();
    }
  });
});
