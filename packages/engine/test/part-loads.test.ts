import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { and, desc, eq, schema } from "@contobot/db";
import { createJobHandlers, drainOutbox, openDm, postPersonMessage, setCommonInstructions } from "../src";
import * as instructions from "../src/common-instructions";
import * as memory from "../src/context/tools";
import { type LoadIssue, PartLoads } from "../src/part-loads";
import * as skills from "../src/skills";
import { type Fixture, setup } from "./fixtures";
import { pairMachine } from "./machine-fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
});

const PRIVATE = "secret-example-1234 /private/agent.txt";
const failure = new Error(PRIVATE);

async function conversation(handlers = f.handlers) {
  const dm = await openDm(f.db, f.owner.id, f.org.id, { agentId: f.agent.id }, { pubsub: f.pubsub });
  return async (body: string) => {
    const start = f.provider.calls.length;
    const trigger = await postPersonMessage(f, f.owner.id, f.org.id, dm.id, { body });
    await drainOutbox(f.db, handlers);
    const [reply] = await f.db
      .select({ body: schema.messages.body, meta: schema.messages.meta })
      .from(schema.messages)
      .innerJoin(schema.agentRuns, eq(schema.messages.agentRunId, schema.agentRuns.id))
      .where(and(eq(schema.agentRuns.triggerMessageId, trigger.id), eq(schema.messages.authorAgentId, f.agent.id)))
      .orderBy(desc(schema.messages.createdAt))
      .limit(1);
    if (!reply) throw new Error("expected the agent's reply");
    const sent = JSON.stringify(f.provider.calls.slice(start).map((c) => c.request));
    return { ...reply, issues: reply.meta.loadIssues as LoadIssue[], sent };
  };
}

describe("loading the agent for a message", () => {
  test("all five parts can fail together, stay down, and recover on the next message", async () => {
    let down = true;
    let listings = 0;
    f = await setup({
      skillTools: true,
      contextTools: true,
      reply: () => ({ chunks: ["The total is 42."] }),
      toolSources: [
        {
          name: "test-apps",
          loadPart: "apps",
          async tools() {
            listings++;
            if (down) throw failure;
            return [];
          },
        },
      ],
    });
    await setCommonInstructions(f.db, f.owner.id, f.org.id, "Use the blue invoice template.");
    const { machineId } = await pairMachine(f, f.owner.id, f.org.id);
    await f.db.update(schema.agents).set({ machineId }).where(eq(schema.agents.id, f.agent.id));
    const ask = await conversation(
      createJobHandlers({
        ...f.jobDeps,
        machines: {
          status: async () => ({
            id: machineId,
            orgId: f.org.id,
            name: "Personal name",
            os: "linux",
            protocol: 80,
            execAllowed: true,
            online: !down,
            executors: {},
          }),
        },
      }),
    );
    const common = spyOn(instructions, "commonInstructionsForOrg").mockRejectedValue(failure);
    const retrieve = spyOn(memory, "retrieveForRun").mockRejectedValue(failure);
    const team = spyOn(memory, "teamMemoryForPrompt").mockRejectedValue(failure);
    const list = spyOn(skills, "enabledSkills").mockRejectedValue(failure);
    try {
      for (const body of ["Add these two numbers", "Check them again"]) {
        const { issues, body: answer, sent, meta } = await ask(body);
        expect(answer).toContain("The total is 42.");
        expect(issues.map((i) => i.part).sort()).toEqual(["apps", "computer", "instructions", "memory", "skills"]);
        expect(issues.find((i) => i.part === "computer")?.reason).toBe("offline");
        expect(issues.every((i) => i.at > 0 && i.at <= Date.now())).toBe(true);
        expect(JSON.stringify(meta)).not.toContain(PRIVATE);
        expect(sent).not.toContain(PRIVATE);
        expect(sent).toContain("what you could not check or do");
        expect(sent).toContain("Answer briefly.");
        expect(sent).not.toContain("blue invoice template");
      }
    } finally {
      common.mockRestore();
      retrieve.mockRestore();
      team.mockRestore();
      list.mockRestore();
      down = false;
    }
    const recovered = await ask("What about now?");
    expect(listings).toBe(3);
    expect(recovered.issues).toEqual([]);
    expect(recovered.sent).toContain("blue invoice template");
    expect(recovered.sent).not.toContain("Incomplete context for this reply");
  }, 30000);

  test("a slow read is bounded, keeps the other parts and ignores its late rejection", async () => {
    const loads = new PartLoads([], 15);
    const slow = Promise.withResolvers<string>();
    const values = await Promise.all([
      loads.read("skills", () => slow.promise, ""),
      loads.read("memory", async () => "still here", ""),
    ]);
    expect(values).toEqual(["", "still here"]);
    slow.reject(failure);
    await Promise.resolve();
    expect(loads.issues).toEqual([{ part: "skills", reason: "timeout", at: expect.any(Number) }]);
    expect(await new PartLoads().read("skills", async () => "ready", "")).toBe("ready");
  });

  test("a task failing after its tool loaded is never a load notice", async () => {
    let ran = false;
    f = await setup({
      toolSources: [
        {
          name: "example",
          loadPart: "apps",
          tools: async () => [
            {
              name: "read_invoice",
              description: "Read the invoice",
              scope: "",
              inputSchema: { type: "object", properties: {} },
              execute: async () => {
                ran = true;
                throw new Error("The invoice was deleted");
              },
            },
          ],
        },
      ],
      reply: (_request, call) =>
        call === 1
          ? { chunks: [], toolUses: [{ name: "read_invoice", input: {} }] }
          : { chunks: ["The invoice was deleted."] },
    });
    const ask = await conversation();
    const reply = await ask("Read the invoice.");
    expect(ran).toBe(true);
    expect(reply.issues).toEqual([]);
    expect(reply.sent).not.toContain("Incomplete context for this reply");
  }, 30000);
});
