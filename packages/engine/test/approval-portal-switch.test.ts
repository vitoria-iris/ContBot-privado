import { afterEach, expect, test } from "bun:test";
import { and, eq, schema } from "@contobot/db";
import type { ModelRequest } from "@contobot/providers";
import {
  blockManual,
  createAgent,
  createDesignReviewToolSource,
  createIssue,
  createVideoReviewToolSource,
  creativeStudioPlaybook,
  drainOutbox,
  ensureRightHand,
  makePortalBoard,
  NEW_AGENT_DEFAULTS,
  openPersonAgentDm,
  postPersonMessage,
  RIGHT_HAND,
  sectorsHere,
  setApprovalPortalOn,
  whatsappPortalClients,
} from "../src";
import { type Fixture, setup } from "./fixtures";

// A server with no approval portal (docs/adr/doug-0031-embedded-approval-portal.md, "Off by default"), where an
// earlier one left its clients and its cards' tasks in the database: no agent hears of the portal or of its board.

let f: Fixture | undefined;
const open = () => {
  if (!f) throw new Error("no workspace");
  return f;
};
afterEach(async () => {
  setApprovalPortalOn(true);
  await f?.close();
  f = undefined;
});

/** What a run on the approval portal would say: the board's name, its parts, its tools, the client's page. */
const PORTAL_WORDS = /Gestão|Cronograma|portal/i;
const around = (text: string) => {
  const at = text.search(PORTAL_WORDS);
  return at < 0 ? "" : text.slice(Math.max(0, at - 120), at + 120);
};

/** Everything two agents are sent (the prompt, the tools, the turns) in a workspace that used the portal. */
async function sent(on: boolean) {
  setApprovalPortalOn(on);
  const seen: ModelRequest[] = [];
  f = await setup({
    blockTools: true,
    issueTools: true,
    scheduleTools: true,
    rightHand: true,
    toolSources: [
      createVideoReviewToolSource({ publicUrl: "http://localhost:3000" } as never),
      createDesignReviewToolSource({ publicUrl: "http://localhost:3000" } as never),
    ],
    reply: (req) => {
      seen.push(req);
      return { chunks: ["Certo."] };
    },
  });
  const { db, owner, org } = f;
  await makePortalBoard(db, org.id, { name: "Aurora", as: "client", known: [] }, owner.id);
  const chess = await createAgent(
    db,
    owner.id,
    org.id,
    { name: "CHESS", handle: "chess", role: "Estrategista de marketing", instructions: "Crie estratégias com tese." },
    NEW_AGENT_DEFAULTS,
  );
  const issue = await createIssue(
    { ...f.artifactDeps, pubsub: f.pubsub },
    { type: "person", userId: owner.id },
    org.id,
    { title: "Reel de dezembro", assignees: [{ type: "agent", id: chess.id }] } as never,
  );
  await db
    .update(schema.issues)
    .set({ source: { type: "portal", client: "aurora", cardId: "c-1a2b3c4d" } as never })
    .where(eq(schema.issues.id, issue.id));
  const deps = { db, pubsub: f.pubsub };
  await ensureRightHand(db, org.id);
  const [hand] = await db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(and(eq(schema.agents.orgId, org.id), eq(schema.agents.builtin, RIGHT_HAND)));
  for (const [agentId, body] of [
    [chess.id, "Monta um carrossel de café"],
    [hand?.id ?? "", "O que temos para hoje?"],
  ] as const) {
    const dm = await openPersonAgentDm(db, org.id, owner.id, agentId);
    await postPersonMessage(deps, owner.id, org.id, dm.id, { body });
  }
  await drainOutbox(db, f.handlers);
  expect(seen.length).toBeGreaterThanOrEqual(2);
  return JSON.stringify(seen);
}

test("off: nothing an agent is sent names the portal or its board, whatever the database keeps", async () => {
  expect(around(await sent(false))).toBe("");
  expect(await whatsappPortalClients({ db: open().db }, open().org.id)).toEqual([]);
  expect(await open().db.select().from(schema.portalClientSettings)).toHaveLength(1);
}, 60_000);

test("on: the same agents read of both", async () => {
  const text = await sent(true);
  for (const word of ["# Gestão and Portal", "portal.adjust_requested", "portal_client", "Next-step panel (Gestão)"])
    expect(text).toContain(word);
  expect(await whatsappPortalClients({ db: open().db }, open().org.id)).toEqual(["aurora"]);
}, 60_000);

test("off: the block manual, the studios' playbooks and the sectors leave the board out", () => {
  setApprovalPortalOn(false);
  expect(around(blockManual())).toBe("");
  for (const handle of ["chess", "rosa", "sony", "mark", "jev"])
    expect(around(creativeStudioPlaybook({ handle }))).toBe("");
  expect(sectorsHere()).not.toContain("portal");
  setApprovalPortalOn(true);
  expect(sectorsHere()).toContain("portal");
  expect(creativeStudioPlaybook({ handle: "chess" })).toContain("+ Salvar no Cronograma");
});
