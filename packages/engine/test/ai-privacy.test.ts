import { afterEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@contobot/db";
import { parseOpenRouterModels, setOpenRouterModels } from "@contobot/providers";
import fixture from "../../providers/test/fixtures/openrouter-models.json";
import {
  aiPrivacyOf,
  createAgent,
  createCredential,
  createJevKey,
  createLocalKeyWrapper,
  getAiPrivacy,
  jevWayFor,
  setAiPrivacy,
} from "../src";
import { addMember, type Fixture, SECRET, setup } from "./fixtures";

/** Where a workspace's AI calls go and what the decision model reads (docs/adr/doug-0198-ai-route-privacy.md). */

let f: Fixture;
afterEach(async () => {
  setOpenRouterModels({}, 0);
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

describe("the settings", () => {
  test("a workspace with no choice stays as before: anywhere, the decision model reading", async () => {
    f = await setup();
    expect(await aiPrivacyOf(f.db, f.org.id)).toEqual({ route: "anywhere", decisionModelReads: true });
    expect(await getAiPrivacy(f.db, f.owner.id, f.org.id)).toMatchObject({ route: "anywhere", canEdit: true });
  });

  test("kept per workspace, audited; Europe turns the decision model off and keeps it off", async () => {
    f = await setup();
    expect(await setAiPrivacy(f.db, f.owner.id, f.org.id, { route: "usa", decisionModelReads: false })).toMatchObject({
      route: "usa",
      decisionModelReads: false,
    });
    // Read again from the database (as a reload would).
    const [row] = await f.db
      .select()
      .from(schema.organizationSettings)
      .where(eq(schema.organizationSettings.orgId, f.org.id));
    expect([row?.aiRoute, row?.decisionModelReads]).toEqual(["usa", false]);
    expect(await setAiPrivacy(f.db, f.owner.id, f.org.id, { decisionModelReads: true })).toMatchObject({
      route: "usa",
      decisionModelReads: true,
    });
    expect(await setAiPrivacy(f.db, f.owner.id, f.org.id, { route: "europe" })).toMatchObject({
      route: "europe",
      decisionModelReads: false,
    });
    await expect(setAiPrivacy(f.db, f.owner.id, f.org.id, { decisionModelReads: true })).rejects.toThrow(
      "the decision model reads nothing",
    );
    // Back to anywhere, the switch is as it was left: off until turned on.
    expect(await setAiPrivacy(f.db, f.owner.id, f.org.id, { route: "anywhere" })).toMatchObject({
      route: "anywhere",
      decisionModelReads: false,
    });
    const audit = await f.db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "organization.ai_privacy"));
    expect(audit.length).toBe(4);
  });

  test("only owners and administrators change it", async () => {
    f = await setup();
    const member = await addMember(f.db, f.org.id, "member", "Bia");
    await expect(setAiPrivacy(f.db, member.id, f.org.id, { route: "europe" })).rejects.toThrow();
    const admin = await addMember(f.db, f.org.id, "admin", "Ana");
    expect(await setAiPrivacy(f.db, admin.id, f.org.id, { route: "europe" })).toMatchObject({ route: "europe" });
  });
});

describe("the agents' and the small model's calls through the gateway", () => {
  async function withOpenRouter(fx: Fixture) {
    setOpenRouterModels(parseOpenRouterModels(fixture));
    const keyCheck = (async () =>
      new Response(JSON.stringify({ data: { is_management_key: false } }))) as unknown as typeof fetch;
    const key = await createCredential(
      fx.db,
      fx.keyWrapper,
      fx.owner.id,
      fx.org.id,
      { provider: "openrouter", label: "OpenRouter", apiKey: "or-test-key-5678" },
      { fetch: keyCheck },
    );
    const model = "~z-ai/glm-latest";
    const agent = await createAgent(
      fx.db,
      fx.owner.id,
      fx.org.id,
      { name: "Rota", handle: "rota", credentialId: key.id, model, monthlyBudgetNanoUsd: 10_000_000_000 },
      { model },
    );
    return { agent, model };
  }

  /** Each of the gateway's four ways to a provider, once. */
  async function everyPath(fx: Fixture, agentId: string, model: string) {
    const messages = [{ role: "user" as const, content: "hello" }];
    await fx.gateway.stream({ orgId: fx.org.id, agentId, system: "s", messages, maxTokens: 50, onDelta: () => {} });
    await fx.gateway.complete({ orgId: fx.org.id, kind: "router", model, system: "s", messages, maxTokens: 50 });
    await fx.gateway.completeForAgent({ orgId: fx.org.id, agentId, model, system: "s", messages, maxTokens: 50 });
    await fx.gateway.verifyKey({ orgId: fx.org.id, provider: "openrouter", key: { apiKey: "or-new-key-1234" } });
  }

  test("anywhere sends no region; Europe and the USA send theirs on every call", async () => {
    f = await setup({ reply: () => ({ chunks: ["{}"], usage: { inputTokens: 10, outputTokens: 2 } }) });
    const { agent, model } = await withOpenRouter(f);
    await everyPath(f, agent.id, model);
    expect(f.provider.calls.map((c) => c.region)).toEqual([undefined, undefined, undefined, undefined]);
    for (const [route, region] of [
      ["europe", "eu"],
      ["usa", "us"],
    ] as const) {
      await setAiPrivacy(f.db, f.owner.id, f.org.id, { route });
      const before = f.provider.calls.length;
      await everyPath(f, agent.id, model);
      expect(f.provider.calls.slice(before).map((c) => c.region)).toEqual([region, region, region, region]);
    }
  });
});

describe("the decision model's calls", () => {
  /** A fake Jev that records where each call went. */
  function recorder() {
    const urls: string[] = [];
    const fetch = (async (url: string) => {
      urls.push(url);
      return Response.json({ answers: { ok: { noul: 1 } }, usage: {} });
    }) as unknown as typeof globalThis.fetch;
    return { urls, fetch };
  }
  const jevKey = (fx: Fixture, envKey: string, fetch: typeof globalThis.fetch) => {
    const keyWrapper = createLocalKeyWrapper(SECRET);
    return createJevKey({ db: fx.db, keyWrapper, keyWrappers: [keyWrapper], envKey, fetch });
  };
  /** As the judge and the router call: the fetch goes with each call. */
  const judge = async (key: ReturnType<typeof jevKey>, orgId: string, fetch: typeof globalThis.fetch) =>
    (await jevWayFor(key, orgId)).call({ body: { model: "jev-latest" }, timeoutMs: 2000, fetch });

  test("an OpenRouter key follows the route: the global address, then the regional ones", async () => {
    f = await setup();
    const r = recorder();
    const key = jevKey(f, "sk-or-v1-secret", r.fetch);
    await judge(key, f.org.id, r.fetch);
    await setAiPrivacy(f.db, f.owner.id, f.org.id, { route: "usa" });
    await judge(key, f.org.id, r.fetch);
    expect(r.urls).toEqual([
      "https://openrouter.ai/api/alpha/decisions",
      "https://us.openrouter.ai/api/alpha/decisions",
    ]);
  });

  test("Europe: the decision model receives nothing", async () => {
    f = await setup();
    const r = recorder();
    const key = jevKey(f, "sk-or-v1-secret", r.fetch);
    await setAiPrivacy(f.db, f.owner.id, f.org.id, { route: "europe" });
    await expect(judge(key, f.org.id, r.fetch)).rejects.toThrow("Jev has no key now");
    expect(key.forOrg(f.org.id).usable()).toBe(false);
    expect(await key.forOrg(f.org.id).allowed?.()).toBe(false);
    expect(r.urls).toEqual([]);
  });

  test("anywhere or the USA: the switch off keeps it out, on lets it read", async () => {
    f = await setup();
    const r = recorder();
    const key = jevKey(f, "sk-or-v1-secret", r.fetch);
    for (const route of ["anywhere", "usa"] as const) {
      await setAiPrivacy(f.db, f.owner.id, f.org.id, { route, decisionModelReads: false });
      await expect(judge(key, f.org.id, r.fetch)).rejects.toThrow("Jev has no key now");
      expect(key.forOrg(f.org.id).usable()).toBe(false);
      await setAiPrivacy(f.db, f.owner.id, f.org.id, { decisionModelReads: true });
      await judge(key, f.org.id, r.fetch);
      expect(key.forOrg(f.org.id).usable()).toBe(true);
    }
    expect(r.urls).toEqual([
      "https://openrouter.ai/api/alpha/decisions",
      "https://us.openrouter.ai/api/alpha/decisions",
    ]);
  });

  test("a key that can't follow a route (TypeSafe's) is not called while one is chosen", async () => {
    f = await setup();
    const r = recorder();
    const key = jevKey(f, "ts_key_1234567890", r.fetch);
    await judge(key, f.org.id, r.fetch);
    await setAiPrivacy(f.db, f.owner.id, f.org.id, { route: "usa" });
    await expect(judge(key, f.org.id, r.fetch)).rejects.toThrow("Jev has no key now");
    expect(r.urls).toEqual(["https://api.typesafe.ai/v1/systemone"]);
  });
});
