import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { and, asc, eq, schema } from "@contobot/db";
import {
  browser,
  createTestServer,
  joinByInvitation,
  listen,
  ORIGIN,
  seedOrg,
  signUp,
  type TestServer,
  upgradeStatus,
} from "./harness";

/** Suspending a member and ending their sessions in one workspace (docs/adr/doug-0226-suspend-a-member.md). */

let t: TestServer;
let server: ReturnType<typeof listen>;
beforeEach(async () => {
  t = await createTestServer({ env: { ALLOW_SIGNUP: "true" } });
  server = listen(t);
});
afterEach(async () => {
  await Promise.race([server.stop(true), Bun.sleep(500)]);
  await t.close();
});

const wsUrl = (orgId: string) => `ws://127.0.0.1:${server.port}/api/ws?orgId=${orgId}`;

/** A socket that says when it is ready and how it was closed. */
async function connect(orgId: string, cookie: string) {
  const codes: string[] = [];
  const ws = new WebSocket(wsUrl(orgId), { headers: { origin: ORIGIN, cookie } } as unknown as string[]);
  const closed = new Promise<number>((resolve) => {
    ws.onclose = (e) => resolve(e.code);
  });
  await new Promise<void>((resolve, reject) => {
    ws.onmessage = (e) => {
      const frame = JSON.parse(String(e.data)) as { type: string; code?: string };
      if (frame.type === "ready") resolve();
      if (frame.type === "error" && frame.code) codes.push(frame.code);
    };
    ws.onerror = () => reject(new Error("refused"));
  });
  const closedWithin = (ms: number) => Promise.race([closed, Bun.sleep(ms).then(() => null)]);
  return { ws, codes, closedWithin };
}

/** Ana owns two workspaces' worth of people; Bia is in Ana's and in one of her own. */
async function team() {
  const ana = browser(t);
  await signUp(ana, "ana@example.com");
  const acme = await seedOrg(ana);
  const bia = await joinByInvitation(t, ana, acme.orgId, "bia@example.com");
  const own = (await (await bia("/api/app/organizations", { json: { name: "Bia Co" } })).json()) as {
    organization: { id: string };
  };
  const me = (await (await bia("/api/app/me")).json()) as { user: { id: string } };
  const act = (action: "suspend" | "reactivate" | "sign-out", userId = me.user.id, by = ana) =>
    by(`/api/app/organizations/${acme.orgId}/members/${userId}/${action}`, { json: {} });
  return { ana, bia, biaId: me.user.id, acme: acme.orgId, other: own.organization.id, act };
}

const people = (b: ReturnType<typeof browser>, orgId: string) => b(`/api/app/organizations/${orgId}/people`);

const errorCode = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;

interface Me {
  organizations: { id: string }[];
  heldWorkspaces?: { id: string; reason: string }[];
}
const meOf = async (b: ReturnType<typeof browser>) => (await (await b("/api/app/me")).json()) as Me;

const auditActions = async (orgId: string, targetId: string) =>
  (
    await t.db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.orgId, orgId), eq(schema.auditLog.targetId, targetId)))
      .orderBy(asc(schema.auditLog.createdAt))
  ).map((r) => r.action);

test("suspending closes that workspace alone, and reactivating gives it back as it was", async () => {
  const { ana, bia, biaId, acme, other, act } = await team();
  const here = await connect(acme, bia.cookie());
  const there = await connect(other, bia.cookie());
  expect((await people(bia, acme)).status).toBe(200);

  expect((await act("suspend")).status).toBe(204);

  expect(await here.closedWithin(3000)).toBe(4405);
  expect(here.codes).toContain("membership_suspended");
  expect(await there.closedWithin(300)).toBeNull();
  const refused = await people(bia, acme);
  expect(refused.status).toBe(403);
  expect(await errorCode(refused)).toBe("membership.suspended");
  expect(await upgradeStatus(wsUrl(acme), { origin: ORIGIN, cookie: bia.cookie() })).toBe(403);
  expect((await people(bia, other)).status).toBe(200);
  const held = await meOf(bia);
  expect(held.organizations.map((o) => o.id)).toEqual([other]);
  expect(held.heldWorkspaces).toEqual([expect.objectContaining({ id: acme, reason: "suspended" })]);
  // Who manages members sees it; the membership itself is still there.
  const listed = (await (await people(ana, acme)).json()) as { people: { userId: string; suspended?: boolean }[] };
  expect(listed.people.find((p) => p.userId === biaId)?.suspended).toBe(true);

  expect((await act("reactivate")).status).toBe(204);

  expect((await people(bia, acme)).status).toBe(200);
  expect((await meOf(bia)).heldWorkspaces).toBeUndefined();
  const back = await connect(acme, bia.cookie());
  back.ws.close();
  there.ws.close();
  const actions = await auditActions(acme, biaId);
  expect(actions).toEqual(expect.arrayContaining(["member.suspended", "member.reactivated"]));
  expect(actions).not.toContain("member.removed");
});

test("ending sessions reaches that workspace alone, until the person signs in again", async () => {
  const { bia, biaId, acme, other, act } = await team();
  const here = await connect(acme, bia.cookie());
  const there = await connect(other, bia.cookie());

  expect((await act("sign-out")).status).toBe(204);

  expect(await here.closedWithin(3000)).toBe(4401);
  expect(here.codes).toContain("session_ended");
  expect(await there.closedWithin(300)).toBeNull();
  const refused = await people(bia, acme);
  expect(refused.status).toBe(403);
  expect(await errorCode(refused)).toBe("membership.signed_out");
  expect((await people(bia, other)).status).toBe(200);
  expect((await meOf(bia)).heldWorkspaces).toEqual([expect.objectContaining({ id: acme, reason: "signed_out" })]);
  expect(await auditActions(acme, biaId)).toContain("member.signed_out");

  await Bun.sleep(10);
  const again = browser(t);
  const signedIn = await again("/api/auth/sign-in/email", {
    json: { email: "bia@example.com", password: "correct horse battery" },
  });
  expect(signedIn.status).toBe(200);
  expect((await people(again, acme)).status).toBe(200);
  // The sessions from before stay ended.
  expect((await people(bia, acme)).status).toBe(403);
  there.ws.close();
});

test("someone in no other workspace is signed out altogether", async () => {
  const ana = browser(t);
  await signUp(ana, "ana@example.com");
  const { orgId } = await seedOrg(ana);
  const caio = await joinByInvitation(t, ana, orgId, "caio@example.com");
  const { user } = (await (await caio("/api/app/me")).json()) as { user: { id: string } };

  const res = await ana(`/api/app/organizations/${orgId}/members/${user.id}/sign-out`, { json: {} });

  expect(res.status).toBe(204);
  expect((await caio("/api/app/me")).status).toBe(401);
});

describe("who may", () => {
  test("a member can't, nobody does it to themselves, and an owner is out of an admin's reach", async () => {
    const { ana, bia, acme } = await team();
    const { user } = (await (await ana("/api/app/me")).json()) as { user: { id: string } };
    const url = (action: string, userId: string) => `/api/app/organizations/${acme}/members/${userId}/${action}`;
    for (const action of ["suspend", "reactivate", "sign-out"]) {
      expect((await bia(url(action, user.id), { json: {} })).status).toBe(403);
      const self = await ana(url(action, user.id), { json: {} });
      expect(await errorCode(self)).toBe("member.self");
    }
    const dani = await joinByInvitation(t, ana, acme, "dani@example.com", { role: "admin" });
    expect((await dani(url("suspend", user.id), { json: {} })).status).toBe(403);
  });
});
