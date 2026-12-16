import { and, type Database, eq, isNull, schema, sql } from "@dougbot/db";
import { recordAudit } from "../audit";
import { isUniqueViolation } from "../errors";
import { AGENT_MAIL_VIA, agentMailAddressTaken, withMailNameLock } from "./agent-mailbox";

const { mailAccounts, mailAgentPolicies } = schema;

/**
 * Agents' mailboxes moved to another domain (docs/adr/doug-0134-agent-mailbox.md, addendum 2026-12-16). An address is
 * stored when its mailbox is made, so a server that gets a domain of its own would keep every earlier mailbox at
 * DougBot's mail relay, receiving and sending nothing once it goes `direct`.
 */
export interface AgentMailMove {
  moved: { accountId: string; from: string; to: string }[];
  /** Mailboxes left where they were: no free address after 50 tries, or the database refused; the next run tries again. */
  failed: { accountId: string; address: string; error: string }[];
}

/** How many numbered addresses are tried when the same name is taken at the new domain. */
const TRIES = 50;

const domainOfAddress = (address: string) => address.slice(address.lastIndexOf("@") + 1);

/**
 * The addresses to try at `domain`, in order: the one this mailbox had there before (a move undone gives each its own
 * back), the same name, then the agent's part numbered before the workspace's (`mapa2.acme@`), as a new one would be.
 */
function* candidatesAt(domain: string, address: string, former: string[]): Generator<string> {
  const had = former.filter((a) => domainOfAddress(a) === domain);
  yield* had;
  const local = address.slice(0, address.lastIndexOf("@"));
  const dot = local.lastIndexOf(".");
  const agent = dot > 0 ? local.slice(0, dot) : local;
  const workspace = dot > 0 ? local.slice(dot) : "";
  for (let n = 1; n <= TRIES; n++) {
    const suffix = n === 1 ? "" : String(n);
    const candidate = `${agent.slice(0, 32 - suffix.length)}${suffix}${workspace}@${domain}`;
    if (!had.includes(candidate)) yield candidate;
  }
}

/**
 * Moves every agent's mailbox whose address isn't at `domain` to it. The row stays the same one, so its messages,
 * access, rules and routines (all by its id) stay as they are; the address it had joins `former_addresses`, where mail
 * still reaches it and which no other agent can take. A From address pinned to the old address follows. One
 * transaction per mailbox, under the new address's lock: run again, or on two replicas at once, it changes nothing more.
 */
export async function moveAgentMailboxes(db: Database, domain: string): Promise<AgentMailMove> {
  const out: AgentMailMove = { moved: [], failed: [] };
  if (!domain) return out;
  const rows = await db
    .select({ id: mailAccounts.id, address: mailAccounts.address, former: mailAccounts.formerAddresses })
    .from(mailAccounts)
    .where(and(eq(mailAccounts.via, AGENT_MAIL_VIA), isNull(mailAccounts.revokedAt)))
    .orderBy(mailAccounts.createdAt, mailAccounts.id);
  for (const row of rows) {
    if (domainOfAddress(row.address) === domain) continue;
    try {
      const to = await moveOne(db, row, domain);
      if (to) out.moved.push({ accountId: row.id, from: row.address, to });
    } catch (error) {
      out.failed.push({ accountId: row.id, address: row.address, error: String(error) });
    }
  }
  return out;
}

/** One mailbox's move; null when another replica moved it (or it was removed) in the meantime. */
async function moveOne(
  db: Database,
  row: { id: string; address: string; former: string[] },
  domain: string,
): Promise<string | null> {
  for (const to of candidatesAt(domain, row.address, row.former)) {
    try {
      const result = await withMailNameLock(db, `address:${to}`, async (tx) => {
        if (await agentMailAddressTaken(tx, to, row.id)) return "taken" as const;
        const now = new Date();
        const [moved] = await tx
          .update(mailAccounts)
          .set({
            address: to,
            formerAddresses: [...new Set([...row.former, row.address])].filter((a) => a !== to),
            defaultFrom: sql`nullif(${mailAccounts.defaultFrom}, ${row.address})`,
            updatedAt: now,
          })
          .where(
            and(eq(mailAccounts.id, row.id), eq(mailAccounts.address, row.address), isNull(mailAccounts.revokedAt)),
          )
          .returning({ orgId: mailAccounts.orgId, agentId: mailAccounts.agentId });
        if (!moved) return "gone" as const;
        await tx
          .update(mailAgentPolicies)
          .set({ fromAddress: to, updatedAt: now })
          .where(and(eq(mailAgentPolicies.accountId, row.id), eq(mailAgentPolicies.fromAddress, row.address)));
        await recordAudit(tx, {
          orgId: moved.orgId,
          actor: { type: "system", id: null },
          action: "mail_account.addresses_changed",
          target: { type: "agent", id: moved.agentId },
          details: { via: AGENT_MAIL_VIA, from: row.address, to },
        });
        return "moved" as const;
      });
      if (result === "moved") return to;
      if (result === "gone") return null;
    } catch (error) {
      // A person's mailbox in the same workspace has the address (one active address per workspace): the next one.
      if (!isUniqueViolation(error)) throw error;
    }
  }
  throw new Error(`no free address at ${domain}`);
}

/**
 * Whether a server at `domain`, its own, still has something to take from the mail relay it used: a mailbox with a
 * former address, or one that couldn't be moved yet. Without any, the relay is never asked.
 */
export async function hasAgentMailboxesElsewhere(db: Database, domain: string): Promise<boolean> {
  const [row] = await db
    .select({ id: mailAccounts.id })
    .from(mailAccounts)
    .where(
      and(
        eq(mailAccounts.via, AGENT_MAIL_VIA),
        isNull(mailAccounts.revokedAt),
        sql`(cardinality(${mailAccounts.formerAddresses}) > 0 or split_part(${mailAccounts.address}, '@', 2) <> ${domain})`,
      ),
    )
    .limit(1);
  return Boolean(row);
}
