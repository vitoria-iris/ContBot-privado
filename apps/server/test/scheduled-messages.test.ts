import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { schema } from "@contobot/db";
import { browser, createTestServer, seedOrg, signUp, type TestServer } from "./harness";

type ScheduledJson = {
  id: string;
  channelId: string;
  threadId: string | null;
  authorUserId: string;
  body: string;
  scheduledAt: string;
  timezone: string;
  status: "scheduled" | "sent" | "failed" | "canceled";
  revision: number;
  sentMessageId: string | null;
  canceledAt: string | null;
};

describe("scheduled messages routes", () => {
  let t: TestServer;
  beforeEach(async () => {
    t = await createTestServer({ env: { ALLOW_SIGNUP: "true" }, reply: () => ({ chunks: ["ok"] }) });
  });
  afterEach(() => t.close());

  async function workspace() {
    const owner = browser(t);
    await signUp(owner, "owner@example.com");
    const seeded = await seedOrg(owner);
    const member = browser(t);
    await signUp(member, "bia@example.com");
    const { url } = (await (
      await owner(`/api/app/organizations/${seeded.orgId}/invitations`, {
        json: { email: "bia@example.com", role: "member" },
      })
    ).json()) as { url: string };
    await member(`/api/app/invitations/${url.split("/invite/")[1]}/accept`, { json: {} });
    const api = (b: typeof owner) => (path: string, init?: Parameters<typeof owner>[1]) =>
      b(`/api/app/organizations/${seeded.orgId}${path}`, init);
    return { ...seeded, owner: api(owner), member: api(member), memberBrowser: member };
  }

  test("schedule, list, edit, cancel, enforce ownership and validate past/invalid input", async () => {
    const w = await workspace();
    const base = `/channels/${w.channelId}/scheduled-messages`;
    const future = new Date(Date.now() + 2 * 3600_000).toISOString();
    const later = new Date(Date.now() + 4 * 3600_000).toISOString();
    const past = new Date(Date.now() - 60_000).toISOString();

    // Rejects past time, empty body and unknown timezone.
    const pastRes = await w.owner(base, { json: { body: "oi", scheduledAt: past, timezone: "America/Fortaleza" } });
    expect(pastRes.status).toBe(400);
    expect(await pastRes.json()).toMatchObject({ error: { code: "when.past" } });

    const emptyRes = await w.owner(base, { json: { body: "   ", scheduledAt: future, timezone: "America/Fortaleza" } });
    expect(emptyRes.status).toBe(400);
    expect(await emptyRes.json()).toMatchObject({ error: { code: "scheduled_message.body_required" } });

    const tzRes = await w.owner(base, { json: { body: "oi", scheduledAt: future, timezone: "Invalid/Zone" } });
    expect(tzRes.status).toBe(400);
    expect(await tzRes.json()).toMatchObject({ error: { code: "schedule.unknown_timezone" } });

    // Creates a scheduled message.
    const createRes = await w.owner(base, {
      json: { body: "Bom dia time", scheduledAt: future, timezone: "America/Fortaleza" },
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as ScheduledJson;
    expect(created).toMatchObject({
      channelId: w.channelId,
      body: "Bom dia time",
      timezone: "America/Fortaleza",
      status: "scheduled",
      revision: 1,
    });

    // Author sees it; another member does not and cannot edit or cancel it.
    const ownerList = (await (await w.owner(base)).json()) as { scheduledMessages: ScheduledJson[] };
    expect(ownerList.scheduledMessages.map((m) => m.id)).toEqual([created.id]);

    const memberList = (await (await w.member(base)).json()) as { scheduledMessages: ScheduledJson[] };
    expect(memberList.scheduledMessages).toEqual([]);
    expect((await w.member(`${base}/${created.id}`, { method: "PATCH", json: { body: "hack" } })).status).toBe(404);
    expect((await w.member(`${base}/${created.id}`, { method: "DELETE" })).status).toBe(404);

    // Author edits it.
    const patchRes = await w.owner(`${base}/${created.id}`, {
      method: "PATCH",
      json: { body: "Bom dia atualizado", scheduledAt: later, timezone: "America/Sao_Paulo" },
    });
    expect(patchRes.status).toBe(200);
    const edited = (await patchRes.json()) as ScheduledJson;
    expect(edited).toMatchObject({
      id: created.id,
      body: "Bom dia atualizado",
      timezone: "America/Sao_Paulo",
      revision: 2,
      status: "scheduled",
    });

    // Author cancels it; further edits or cancels return 409.
    const delRes = await w.owner(`${base}/${created.id}`, { method: "DELETE" });
    expect(delRes.status).toBe(200);
    const canceled = (await delRes.json()) as ScheduledJson;
    expect(canceled.status).toBe("canceled");
    expect(canceled.canceledAt).toBeTruthy();

    const againRes = await w.owner(`${base}/${created.id}`, { method: "DELETE" });
    expect(againRes.status).toBe(409);
    expect(await againRes.json()).toMatchObject({ error: { code: "scheduled_message.not_scheduled" } });
  });

  test("forbids scheduling when member lacks post permission in the channel", async () => {
    const w = await workspace();
    const me = (await (await w.memberBrowser("/api/app/me")).json()) as { user: { id: string } };
    await t.db
      .insert(schema.channelPermissionOverrides)
      .values({ orgId: w.orgId, channelId: w.channelId, userId: me.user.id, allow: [], deny: ["post"] });

    const future = new Date(Date.now() + 2 * 3600_000).toISOString();
    const res = await w.member(`/channels/${w.channelId}/scheduled-messages`, {
      json: { body: "sem permissão", scheduledAt: future, timezone: "UTC" },
    });
    expect(res.status).toBe(403);
  });
});
