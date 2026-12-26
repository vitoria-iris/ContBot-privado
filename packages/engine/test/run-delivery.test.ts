import { afterEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@contobot/db";
import type { ModelRequest } from "@contobot/providers";
import {
  addRunStep,
  type CheckStep,
  claimOf,
  createDeliveryToolSource,
  deliveryLink,
  drainOutbox,
  grantScopes,
  judgeDelivery,
  listMessages,
  ownCallOf,
  postPersonMessage,
  runDelivery,
  runRoutineNow,
  staleDeliveries,
} from "../src";
import { type Fixture, setup } from "./fixtures";
import { channelRoutine, messagesIn, routineDeps } from "./routine-fixtures";

/** Verified delivery (docs/adr/doug-0231-verified-delivery.md): what checked a delivery, held to the run's steps. */

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const step = (
  name: string,
  input: string,
  output = "ok",
  isError = false,
  data: CheckStep["data"] = null,
): CheckStep => ({
  name,
  input,
  output,
  isError,
  data,
});
const TESTS = step("run_code", "npm test", "12 passed", false, { exitCode: 0 });
const SHOT = { kind: "file" as const, label: "r", ref: "a1" };

describe("judgeDelivery", () => {
  test("a step that ran and passed reads verified, with its result", () => {
    expect(judgeDelivery({ state: "done", ran: "npm test" }, [TESTS], [])).toEqual({
      state: "done",
      check: "verified",
      ran: { label: "npm test", result: "exit 0" },
    });
  });

  test("nothing said, a step that never ran, or a part left unchecked is never verified", () => {
    expect(judgeDelivery(null, [TESTS], [SHOT])).toEqual({ state: "done", check: "unchecked" });
    expect(judgeDelivery(null, [TESTS], [{ kind: "task", label: "#1", ref: "1" }])).toBeNull();
    expect(judgeDelivery({ state: "done", ran: "pytest" }, [TESTS], [])?.check).toBe("unchecked");
    expect(
      judgeDelivery({ state: "done", ran: "npm test", notChecked: "Not tested on phone" }, [TESTS], [])?.check,
    ).toBe("unchecked");
    // Making the thing is not checking it.
    const made = step("create_artifact", "", "ok", false, { artifact: { id: "a1", version: 1, title: "r" } });
    expect(judgeDelivery({ state: "done", ran: "create_artifact" }, [made], [])?.check).toBe("unchecked");
  });

  test("a step that ended in an error reads as one; run again and passing, it reads verified", () => {
    const failed = step("run_code", "npm test", "1 failed", true, { exitCode: 1 });
    expect(judgeDelivery({ state: "done", ran: "npm test" }, [failed], [])).toMatchObject({
      check: "error",
      ran: { result: "exit 1" },
    });
    expect(judgeDelivery({ state: "done", ran: "npm test" }, [failed, TESTS], [])?.check).toBe("verified");
  });

  test("a file changed after the check reads stale, a first share of it does not", () => {
    const claim = { state: "done" as const, ran: "npm test" };
    const wrote = step("write_file", "src/a.ts");
    const shared = step("upload_file", "out.pdf", "ok", false, { artifact: { id: "a1", version: 1, title: "out" } });
    const again = step("upload_file", "out.pdf", "ok", false, { artifact: { id: "a1", version: 2, title: "out" } });
    expect(judgeDelivery(claim, [TESTS, wrote], [])?.check).toBe("stale");
    expect(judgeDelivery(claim, [TESTS, again], [])?.check).toBe("stale");
    expect(judgeDelivery(claim, [TESTS, shared], [])?.check).toBe("verified");
    expect(judgeDelivery(claim, [wrote, TESTS], [])?.check).toBe("verified");
  });

  test("a computer brain's own command and edit are read too", () => {
    const ran = ownCallOf({ name: "Bash", input: { command: "bun test a.ts" }, result: { content: "3 pass" } });
    const edited = ownCallOf({ name: "Edit", input: { file_path: "src/a.ts" }, result: { content: "ok" } });
    expect(ownCallOf({ name: "Read", input: { file_path: "src/a.ts" }, result: { content: "x" } })).toBeNull();
    const steps = [ran, edited].map((s) => ({ ...(s as unknown as CheckStep), data: null }));
    expect(judgeDelivery({ state: "done", ran: "bun test" }, steps.slice(0, 1), [])?.check).toBe("verified");
    expect(judgeDelivery({ state: "done", ran: "bun test" }, steps, [])?.check).toBe("stale");
  });

  test("stopped halfway says what is left, and before/after name files the run showed", () => {
    const shot = (id: string, title: string) =>
      step("browser_screenshot", "", "ok", false, { artifact: { id, version: 1, title } });
    expect(
      judgeDelivery(
        { state: "stopped", needs: "Confirm the price", image: "after.png", before: "before.png" },
        [shot("b", "before.png"), shot("a", "after.png")],
        [],
      ),
    ).toEqual({
      state: "stopped",
      check: "unchecked",
      needs: "Confirm the price",
      after: { ref: "a", label: "after.png" },
      before: { ref: "b", label: "before.png" },
    });
  });
});

describe("claimOf", () => {
  test("stopped needs what is left; done needs a check or why not; links only http and https", () => {
    expect("error" in claimOf({ state: "stopped" })).toBe(true);
    expect("error" in claimOf({})).toBe(true);
    expect("error" in claimOf({ ran: "npm test", link: "javascript:alert(1)" })).toBe(true);
    expect("error" in claimOf({ ran: "npm test", before: "x.png" })).toBe(true);
    expect(claimOf({ not_checked: "No access", link: "http://acme.com/p" })).toEqual({
      claim: { state: "done", notChecked: "No access", link: "http://acme.com/p" },
    });
    expect(deliveryLink("https://user:pw@acme.com")).toBeNull();
    expect(deliveryLink("data:text/html,x")).toBeNull();
    expect(deliveryLink("file:///etc/passwd")).toBeNull();
  });
});

test("the tool's whole definition costs at most 1,200 characters a call", async () => {
  const [tool] = await createDeliveryToolSource().tools({ runId: "r" } as never);
  const sent = JSON.stringify({ name: tool?.name, description: tool?.description, input_schema: tool?.inputSchema });
  expect(sent.length).toBeLessThanOrEqual(1200);
});

const DRIVE = ["drive:read", "drive:write"].map((scope) => ({ connectionId: null, scope }));
const last = (req: ModelRequest) => JSON.stringify(req.messages.at(-1));

describe("on the reply", () => {
  /** Makes a file, then says `claim` of it with `deliver_result`, then replies. */
  async function deliver(claim: Record<string, unknown> | null) {
    f = await setup({
      artifactTools: true,
      toolSources: [createDeliveryToolSource()],
      reply: (req) => {
        const text = last(req);
        if (text.includes("Noted") || (!claim && text.includes("tool_result"))) return { chunks: ["Pronto."] };
        if (text.includes("tool_result"))
          return { chunks: [], toolUses: [{ name: "deliver_result", input: claim ?? {} }] };
        return {
          chunks: [],
          toolUses: [{ name: "create_artifact", input: { title: "Relatório", kind: "document", markdown: "# Q3" } }],
        };
      },
    });
    await grantScopes(f.db, f.org.id, f.agent.id, DRIVE);
    await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, {
      body: "@dev monta o relatório",
    });
    await drainOutbox(f.db, f.handlers);
    return (await listMessages(f.db, f.owner.id, f.org.id, f.general.id)).at(-1);
  }

  test("a delivery nothing checked says so", async () => {
    expect((await deliver(null))?.meta.delivery).toEqual({ state: "done", check: "unchecked" });
  });

  test("stopped halfway carries what is left", async () => {
    const reply = await deliver({ state: "stopped", needs: "Mandar o extrato de dezembro" });
    expect(reply?.meta.delivery).toEqual({
      state: "stopped",
      check: "unchecked",
      needs: "Mandar o extrato de dezembro",
    });
  });

  test("verified against a step, then stale once the file gets a new version", async () => {
    await deliver(null);
    const [run] = await f.db.select().from(schema.agentRuns);
    const [file] = await f.db.select().from(schema.artifacts);
    if (!run || !file) throw new Error("no run");
    await addRunStep(f.db, run, "tool_call", { toolUseId: "t1", name: "run_code", input: { code: "npm test" } });
    await addRunStep(f.db, run, "tool_result", { toolUseId: "t1", name: "run_code", content: "ok", data: {} });
    await addRunStep(f.db, run, "tool_result", {
      name: "deliver_result",
      data: { delivery: { state: "done", ran: "npm test" } },
    });
    const proof = [{ kind: "file" as const, label: "Relatório", ref: file.id }];
    const delivery = await runDelivery(f.db, run, proof);
    expect(delivery).toMatchObject({ check: "verified", files: [{ ref: file.id, version: 1 }] });
    const message = { meta: { delivery } };
    expect((await staleDeliveries(f.db, f.org.id, [message]))[0]).toBe(message);
    await f.db.update(schema.artifacts).set({ currentVersion: 2 }).where(eq(schema.artifacts.id, file.id));
    const [read] = await staleDeliveries(f.db, f.org.id, [message]);
    expect(read?.meta.delivery).toMatchObject({ check: "stale" });
  });
});

describe("on a routine's report", () => {
  test("the message it posts carries its proof and how it was checked", async () => {
    let step = 0;
    f = await setup({
      handOff: true,
      toolSources: [createDeliveryToolSource()],
      reply: (req) => {
        if (!(req.tools ?? []).some((t) => t.name === "hand_off")) return { chunks: ["no"] };
        step++;
        if (step === 1)
          return { chunks: [], toolUses: [{ name: "deliver_result", input: { not_checked: "Sem acesso ao banco" } }] };
        if (step === 2) return { chunks: [], toolUses: [{ name: "hand_off", input: { message: "Resumo do dia." } }] };
        return { chunks: ["Conferi."] };
      },
    });
    const routine = await channelRoutine(f, { name: "Resumo", prompt: "Poste o resumo." });
    await runRoutineNow(routineDeps(f), f.owner.id, f.org.id, routine.id);
    await drainOutbox(f.db, f.handlers);
    const [posted] = await messagesIn(f, f.general.id);
    expect(posted?.meta.delivery).toEqual({ state: "done", check: "unchecked", notChecked: "Sem acesso ao banco" });
  });
});
