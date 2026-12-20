import { and, eq, isNull, schema } from "@contobot/db";
import type { Agent } from "./agents";
import { sha256 } from "./crypto";
import { checkedProgram, evaluateProgram, type ScriptAttempt, scriptProfile } from "./proven-script";
import type { RoutineBrief } from "./routine-brief";
import { scriptKey } from "./routine-script";
import { addRunStep } from "./runs";
import type { ToolGateway } from "./tools/gateway";
import type { ToolContext } from "./tools/types";

const { routineScripts, routineRuns, routines, agentRuns } = schema;
type Version = typeof routineScripts.$inferSelect;

/** Only an open, unmodified firing may produce a result, even if the job waited in the queue. */
async function current(ctx: ToolContext, brief: RoutineBrief, saved: Version) {
  const [row] = await ctx.db
    .select({ routine: routines })
    .from(routines)
    .innerJoin(routineScripts, eq(routineScripts.routineId, routines.id))
    .innerJoin(routineRuns, eq(routineRuns.routineId, routines.id))
    .innerJoin(agentRuns, eq(agentRuns.id, routineRuns.agentRunId))
    .where(
      and(
        eq(routines.orgId, ctx.orgId),
        eq(routines.agentId, ctx.agentId),
        isNull(routines.deletedAt),
        eq(routineScripts.id, saved.id),
        isNull(routineScripts.disabledAt),
        eq(routineRuns.id, brief.routineRunId),
        eq(routineRuns.orgId, ctx.orgId),
        eq(routineRuns.status, "started"),
        eq(agentRuns.id, ctx.runId),
        eq(agentRuns.orgId, ctx.orgId),
        eq(agentRuns.status, "running"),
      ),
    );
  return row && (row.routine.active || brief.trigger === "manual") && scriptKey(row.routine, brief) === brief.scriptKey;
}

/** No model, including routing, memory or a verdict, is needed to run these bounded assertions. */
async function execute(ctx: ToolContext, agent: Agent, brief: RoutineBrief, saved: Version, tools?: ToolGateway) {
  const script = checkedProgram(saved);
  if (!script) return { fallback: "diverged" as const };
  if (!tools) return { fallback: "unavailable" as const };
  if (
    script.key !== brief.scriptKey ||
    script.profile !== (await scriptProfile(ctx.db, agent)) ||
    !(await current(ctx, brief, saved))
  )
    return { fallback: "changed" as const };

  const result = await evaluateProgram(script, async ({ key, name, input }) => {
    if (ctx.signal?.aborted) return null;
    const outcome = await tools.invoke({ ...ctx, routineRead: key }, { toolUseId: Bun.randomUUIDv7(), name, input });
    if (outcome.type !== "result" || outcome.output.isError || outcome.output.images?.length) return null;
    return sha256(outcome.output.content);
  });
  if ("fallback" in result) return result;
  if (ctx.signal?.aborted || !(await current(ctx, brief, saved))) return { fallback: "changed" as const };
  if (result.message) {
    // The only effect, after the last comparison. The normal gateway checks DLP, scope and approvals.
    const sent = await tools.invoke(
      { ...ctx, routineReportVersion: saved.version },
      {
        toolUseId: Bun.randomUUIDv7(),
        name: "hand_off",
        input: { message: result.message },
      },
    );
    if (sent.type !== "result" || sent.output.isError || !sent.output.data?.handedOff)
      return { fallback: "failed" as const };
  }
  return { record: result.record };
}

export async function tryProvenScript(ctx: ToolContext, agent: Agent, brief: RoutineBrief, tools?: ToolGateway) {
  const { db, orgId, runId } = ctx;
  const firing = and(
    eq(routineRuns.orgId, orgId),
    eq(routineRuns.routineId, brief.routineId),
    eq(routineRuns.id, brief.routineRunId),
    eq(routineRuns.agentRunId, runId),
  );
  const [saved] = await db
    .select()
    .from(routineScripts)
    .where(
      and(
        eq(routineScripts.orgId, orgId),
        eq(routineScripts.routineId, brief.routineId),
        isNull(routineScripts.disabledAt),
      ),
    );
  if (!saved) return null;
  const result = await execute(ctx, agent, brief, saved, tools).catch(() => ({ fallback: "failed" as const }));
  if ("fallback" in result) {
    // Delivery may have committed before a lost acknowledgement or a worker restart. Never send it twice.
    const [row] = await db.select({ status: routineRuns.status }).from(routineRuns).where(firing);
    if (row?.status === "reported") return { record: checkedProgram(saved)?.record ?? "" };
    if (ctx.signal?.aborted || row?.status !== "started") return null;
  }
  const attempt: ScriptAttempt = {
    version: saved.version,
    ...("fallback" in result ? { fallback: result.fallback } : {}),
  };
  await db.transaction(async (tx) => {
    if (attempt.fallback) {
      await tx
        .update(routineScripts)
        .set({ disabledAt: new Date() })
        .where(
          and(eq(routineScripts.orgId, orgId), eq(routineScripts.id, saved.id), isNull(routineScripts.disabledAt)),
        );
    }
    await tx
      .update(routineRuns)
      .set({ script: attempt, ...(!attempt.fallback ? { brain: "script" } : {}) })
      .where(firing);
    await addRunStep(tx, { id: runId, orgId }, "context", { provenScript: attempt });
  });
  return result;
}
