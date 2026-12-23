/*
 * Adaptado de agentes.chat (AGPL-3.0), packages/engine/src/ai-accounts/agents.ts, commit 5ee4b6c.
 * Modificado para o ContoBot em 2026-12-14.
 */
import type { PubSub } from "@contobot/adapters";
import { and, type Database, eq, inArray, isNull, schema, sql } from "@contobot/db";
import { ownsOrManagesAgent } from "./audience";
import { recordAudit } from "./audit";
import { caches } from "./cache";
import { NotFoundError, ValidationError } from "./errors";
import { LISTED_ACCOUNT_STATUSES, releaseAgents, sameLogins } from "./machine-accounts";
import { publishMachineAgentsChanged } from "./machines";
import { can, requirePermission } from "./organizations";
import { wakeAgentsBrainWaits } from "./usage-pause";

const { agents, machineAccounts } = schema;

/*
 * An account's "Agentes" (docs/adr/doug-0175-ai-accounts-without-api-keys.md, decision 3): a person signs in once and
 * then picks the agents that think with the account. Putting an agent on it is the agent's own brain setting
 * (`setAgentBrain`, by each agent's rules); taking one off is this, where `preview` says where it goes before anything
 * changes. An agent taken off goes where it would if the account were removed (`releaseAgents`): the computer's own
 * sign-in when that is its owner's, else the API.
 */

/** At most this many agents in one call. */
export const RELEASE_AGENTS_MAX = 200;

/** Where an agent taken off an account thinks then: its computer's own sign-in, or the API. */
export type AccountReleaseTo = { kind: "own" } | { kind: "api" };

export interface AccountReleaseResult {
  agentId: string;
  /** `moved`: off the account (in a preview, would be); `skipped`: it stays, for `reason`. */
  status: "moved" | "skipped";
  /** `not_allowed`: the caller neither owns the account nor owns or manages the agent. */
  reason?: "not_allowed" | "not_on_account";
  to?: AccountReleaseTo;
}

class PreviewOnly extends Error {}

/**
 * Takes agents off an account (every login of it): its owner, or an administrator, takes any agent off it; anyone
 * else only the agents they own or manage. `preview`: what would happen, rolled back.
 */
export async function releaseAccountAgents(
  deps: { db: Database; pubsub?: PubSub },
  userId: string,
  orgId: string,
  accountId: string,
  input: { agentIds: readonly string[]; preview?: boolean },
): Promise<AccountReleaseResult[]> {
  const membership = await requirePermission(deps.db, userId, orgId, "read");
  const ids = [...new Set(input.agentIds)];
  if (ids.length > RELEASE_AGENTS_MAX) {
    throw new ValidationError(`At most ${RELEASE_AGENTS_MAX} agents`, "setup.invalid");
  }
  const [row] = await deps.db
    .select()
    .from(machineAccounts)
    .where(and(eq(machineAccounts.orgId, orgId), eq(machineAccounts.id, accountId)));
  if (!row || !LISTED_ACCOUNT_STATUSES.includes(row.status)) {
    throw new NotFoundError("Account not found", "account.not_found");
  }
  const logins = (await sameLogins(deps.db, row)).map((l) => l.id);
  const manages = row.createdBy === userId || can(membership, "administrator");
  const rows = ids.length
    ? await deps.db
        .select()
        .from(agents)
        .where(and(eq(agents.orgId, orgId), inArray(agents.id, ids), isNull(agents.archivedAt)))
    : [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const results = new Map<string, AccountReleaseResult>();
  const going: string[] = [];
  for (const id of ids) {
    const t = byId.get(id);
    if (!t?.brainAccountId || !logins.includes(t.brainAccountId)) {
      results.set(id, { agentId: id, status: "skipped", reason: "not_on_account" });
    } else if (!manages && !ownsOrManagesAgent(t, userId, membership)) {
      results.set(id, { agentId: id, status: "skipped", reason: "not_allowed" });
    } else going.push(id);
  }
  let moved: string[] = [];
  try {
    await deps.db.transaction(async (tx) => {
      // A preview gives up on a row someone else holds rather than keep the others locked while it waits.
      if (input.preview) await tx.execute(sql`set local lock_timeout = '1s'`);
      moved = going.length ? await releaseAgents(tx, orgId, logins, new Date(), going) : [];
      const after = moved.length
        ? await tx
            .select({ id: agents.id, brain: agents.brain, account: agents.brainAccountId })
            .from(agents)
            .where(and(eq(agents.orgId, orgId), inArray(agents.id, moved)))
        : [];
      for (const a of after) {
        const to: AccountReleaseTo = a.brain === "model" ? { kind: "api" } : { kind: "own" };
        results.set(a.id, { agentId: a.id, status: "moved", to });
        if (input.preview) continue;
        const was = byId.get(a.id);
        await recordAudit(tx, {
          orgId,
          actor: { type: "person", id: userId },
          action: "agent.brain",
          target: { type: "agent", id: a.id },
          details: {
            from: { brain: was?.brain ?? null, account: was?.brainAccountId ?? null },
            to: { brain: a.brain, account: a.account },
            via: "account",
          },
        });
      }
      if (input.preview) throw new PreviewOnly();
    });
  } catch (error) {
    if (!(error instanceof PreviewOnly)) throw error;
  }
  if (!input.preview && moved.length > 0) {
    for (const id of moved) caches.agents.delete(`${orgId}:${id}`);
    caches.agents.delete(`${orgId}:team`);
    await wakeAgentsBrainWaits(deps, orgId, moved);
    await publishMachineAgentsChanged(deps.pubsub, orgId);
  }
  return ids.flatMap((id) => results.get(id) ?? []);
}
