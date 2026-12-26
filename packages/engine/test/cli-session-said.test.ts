import { expect, test } from "bun:test";
import { SESSION_PLACEHOLDER, withSession } from "../src/brains/prompt";
import { THIS_TURN_INTRO, unsaid } from "../src/cli-session/said";

/** What a session was told once isn't told again (docs/adr/doug-0068-agent-as-cli-session.md, addendum 2026-12-24). */

const WHO = { name: "who you work for", text: "## Who you are working for now\nAna: an owner." };
const WHERE = { name: "where you are", text: "## Where you are\nA direct conversation." };
const FACTS = { name: "how to check facts", text: "Answer from supplied facts." };
const all = [WHO, WHERE, FACTS];
const headOf = (at: string, blocks: { text: string }[], once = "") =>
  ["# This turn", THIS_TURN_INTRO, `## Now\n${at}`, ...blocks.map((b) => b.text), once].filter(Boolean).join("\n\n");

test("the first turn says everything as written; the next one only what is new, naming what still holds", () => {
  const first = unsaid(headOf("10:00", all), all, undefined);
  expect(first.head).toBe(headOf("10:00", all));
  const next = unsaid(headOf("10:05", all, "Small talk: answer now."), all, first.said);
  expect(next.head).toStartWith("# This turn\n\nWhat is true now, replacing");
  expect(next.head).toContain("Unchanged: who you work for, where you are, how to check facts.\n\n## Now\n10:05");
  expect(next.head).toEndWith("## Now\n10:05\n\nSmall talk: answer now.");
  // A line that isn't standing is written every time.
  expect(unsaid(headOf("10:06", all, "Small talk: answer now."), all, next.said).head).toEndWith("answer now.");
});

test("a block whose words changed is said again, and so is the one it changes back to", () => {
  const first = unsaid(headOf("10:00", all), all, undefined);
  const bruno = { ...WHO, text: "## Who you are working for now\nBruno: a guest." };
  const second = unsaid(headOf("10:01", [bruno, WHERE]), [bruno, WHERE], first.said);
  expect(second.head).toContain(bruno.text);
  expect(second.head).toContain("Unchanged: where you are.");
  const third = unsaid(headOf("10:02", all), all, second.said);
  expect(third.head).toContain(WHO.text);
  expect(third.head).toContain("Unchanged: where you are, how to check facts.");
});

test("a block the clip cut stays and isn't counted as said", () => {
  const cut = headOf("10:00", all).slice(0, -5);
  const first = unsaid(cut, all, undefined);
  expect(first.head).toBe(cut);
  expect(unsaid(headOf("10:01", all), all, first.said).head).toContain(FACTS.text);
});

test("the session's placeholder is filled in both of the shell's ways, and no longer name is touched", () => {
  const id = "0199a5a1-0000-7000-8000-000000000001";
  expect(SESSION_PLACEHOLDER).toBe("$DOUGBOT_SESSION");
  expect(withSession(`a ${SESSION_PLACEHOLDER} b "\${DOUGBOT_SESSION}" $DOUGBOT_SESSIONS`, id)).toBe(
    `a ${id} b "${id}" $DOUGBOT_SESSIONS`,
  );
});
