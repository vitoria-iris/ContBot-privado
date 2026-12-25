import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  composerRequestFor,
  currentComposerRequest,
  requestComposerText,
  takeComposerRequest,
} from "../../src/features/chat/composer-request";
import { consultationHref } from "../../src/features/links/logic";

test("two agents' conversation opens on its screen, with the conversation that asked", () => {
  expect(consultationHref("q1", "c1")).toBe("/consultation/q1?channel=c1");
  // A row of one opens as it always did; a row of several carries every question, so each agent is reachable.
  expect(consultationHref("q1", "c1", ["q1"])).toBe("/consultation/q1?channel=c1");
  expect(consultationHref("q2", "c1", ["q1", "q2"])).toBe("/consultation/q2?channel=c1&group=q1,q2");
  const group = readFileSync(join(import.meta.dir, "../../src/features/chat/ConsultGroup.tsx"), "utf8");
  expect(group).toContain("const ids = items.map((x) => x.id);");
  expect(group).toContain("consultationHref(opens, channelId, ids)");
  const route = readFileSync(join(import.meta.dir, "../../app/(app)/consultation/[id].tsx"), "utf8");
  expect(route).toContain('group.split(",").filter(isSafeId)');
});

test("'Falar com o Theo' hands '@theo ' to that conversation's composer, once", () => {
  requestComposerText("c1", "@theo ");
  const asked = currentComposerRequest();
  expect(asked).toMatchObject({ channelId: "c1", text: "@theo " });
  // Only that conversation's screen takes it.
  expect(composerRequestFor(asked, "c1")).toBe(asked);
  expect(composerRequestFor(asked, "c2")).toBeNull();
  // A request that isn't the one waiting leaves it; the one waiting, taken, is gone.
  takeComposerRequest((asked?.at ?? 0) - 1);
  expect(currentComposerRequest()).toBe(asked);
  takeComposerRequest(asked?.at ?? 0);
  expect(currentComposerRequest()).toBeNull();
});

test("a reach line offers Adicionar ao grupo where the web's does, for who manages channels", () => {
  const reach = readFileSync(join(import.meta.dir, "../../src/features/chat/ReachLines.tsx"), "utf8");
  expect(reach).toContain('((handed && e.reason === "not_in_channel") || Boolean(e.private)) &&');
  expect(reach).toContain('can(org, "manage_channels")');
  expect(reach).toContain('label={t("reach.add")}');
  const web = readFileSync(join(import.meta.dir, "../../../web/src/components/ReachLines.tsx"), "utf8");
  expect(web).toContain('((handed && e.reason === "not_in_channel") || e.private)');
});

test("two agents' conversation is a sheet over the one that asked, as the web's dialog", () => {
  const layout = readFileSync(join(import.meta.dir, "../../app/(app)/_layout.tsx"), "utf8");
  expect(layout).toContain('<Stack.Screen name="consultation/[id]" options={formSheet} />');
  const screen = readFileSync(join(import.meta.dir, "../../src/features/chat/ConsultationScreen.tsx"), "utf8");
  expect(screen).toContain("<SheetSurface>");
  expect(screen).not.toContain("PushedHeader");
  // A row of several: the sheet is named as the row is and offers each asked agent, saying where it stands.
  expect(screen).toContain("consultChoices(items");
  expect(screen).toContain("t(consultChoiceKey(ch.state, ch.item))");
  expect(screen).toContain("<Segmented");
});

test("consulted agents' plain talk folds into relays or their pair row on mobile too (PR #1839)", () => {
  const screen = readFileSync(join(import.meta.dir, "../../src/features/chat/ChatScreen.tsx"), "utf8");
  expect(screen).toContain("relayedAnswers(");
  expect(screen).toContain('if (r.standIn) return "consult-line";');
  expect(screen).toContain("<ConsultPairRow");
  const row = readFileSync(join(import.meta.dir, "../../src/features/chat/MessageRow.tsx"), "utf8");
  expect(row).toContain("<RelayQuote relay={relay} channelId={m.channelId} />");
  expect(row).toContain("<ThreadReplyingLink");
});
