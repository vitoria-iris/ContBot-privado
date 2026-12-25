import type { PubSub } from "@contobot/adapters";
import { and, asc, type Database, eq, isNotNull, or, schema } from "@contobot/db";
import { revokeMemberApps } from "./apps/revoke";
import { caches } from "./cache";
import { ConflictError, ForbiddenError, NotFoundError } from "./errors";
import { publishOrgEvent } from "./events";
import {
  announceMembers,
  auditMember,
  can,
  getMembership,
  lockOrgMembers,
  outranks,
  requirePermission,
} from "./organizations";
import { accountInUse } from "./standing";

const { organizationMembers, organizations, users, sessions, pushDevices, liveActivities } = schema;

/**
 * Suspending a member and ending their sessions in one workspace (docs/adr/doug-0226-suspend-a-member.md). Neither
 * deletes anything of theirs, and neither reaches their other workspaces.
 */

export interface MemberHold {
  suspended: boolean;
  /** Sessions that signed in at or before this can't open the workspace. */
  sessionsEndedAt: Date | null;
}

/** Why a person's request to a workspace is refused though they are its member. */
export type MemberHoldReason = "suspended" | "signed_out";

const NO_HOLD: MemberHold = { suspended: false, sessionsEndedAt: null };

/** What holds this person in this workspace; nothing for someone who isn't its member (the routes refuse them). */
export async function memberHold(db: Database, userId: string, orgId: string): Promise<MemberHold> {
  const load = async (): Promise<MemberHold> => {
    const [row] = await db
      .select({
        suspendedAt: organizationMembers.suspendedAt,
        sessionsEndedAt: organizationMembers.sessionsEndedAt,
      })
      .from(organizationMembers)
      .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, userId)));
    return row ? { suspended: row.suspendedAt !== null, sessionsEndedAt: row.sessionsEndedAt } : NO_HOLD;
  };
  return (await caches.membership.getOrLoad(`${orgId}:${userId}:hold`, load)) as MemberHold;
}

/** What `hold` refuses a session that signed in at `signedInAt`; null: nothing. */
export function holdReason(hold: MemberHold, signedInAt: Date | string): MemberHoldReason | null {
  if (hold.suspended) return "suspended";
  const ended = hold.sessionsEndedAt;
  return ended && new Date(signedInAt).getTime() <= ended.getTime() ? "signed_out" : null;
}

/** `holdReason` for the session with this token (a socket's periodic check). A session that is gone refuses nothing. */
export async function sessionHoldReason(
  db: Database,
  userId: string,
  orgId: string,
  sessionToken: string,
): Promise<MemberHoldReason | null> {
  const hold = await memberHold(db, userId, orgId);
  if (hold.suspended) return "suspended";
  if (!hold.sessionsEndedAt) return null;
  const [session] = await db
    .select({ createdAt: sessions.createdAt })
    .from(sessions)
    .where(eq(sessions.token, sessionToken));
  return session ? holdReason(hold, session.createdAt) : null;
}

/** The workspaces a person belongs to that this session can't open, and why: what the apps say instead of them. */
export async function heldWorkspaces(db: Database, userId: string, signedInAt: Date | string) {
  const rows = await db
    .select({
      orgId: organizations.id,
      name: organizations.name,
      suspendedAt: organizationMembers.suspendedAt,
      sessionsEndedAt: organizationMembers.sessionsEndedAt,
    })
    .from(organizationMembers)
    .innerJoin(organizations, eq(organizations.id, organizationMembers.orgId))
    .innerJoin(users, eq(users.id, organizationMembers.userId))
    .where(
      and(
        eq(organizationMembers.userId, userId),
        accountInUse,
        or(isNotNull(organizationMembers.suspendedAt), isNotNull(organizationMembers.sessionsEndedAt)),
      ),
    )
    .orderBy(asc(organizations.createdAt));
  return rows.flatMap(({ orgId, name, suspendedAt, sessionsEndedAt }) => {
    const reason = holdReason({ suspended: suspendedAt !== null, sessionsEndedAt }, signedInAt);
    return reason ? [{ orgId, name, reason }] : [];
  });
}

/**
 * The member `actorId` may suspend, reactivate or sign out: with `manage_members`, someone below them, an owner only by
 * `manage_owners` (ADR 0085), never themselves.
 */
async function managedMember(db: Database, actorId: string, orgId: string, targetUserId: string) {
  const actor = await requirePermission(db, actorId, orgId, "manage_members");
  if (actorId === targetUserId) {
    throw new ForbiddenError("You can't do this to yourself", "member.self");
  }
  const target = await getMembership(db, targetUserId, orgId, { includeBlocked: true });
  if (!target) throw new NotFoundError("That user is not a member");
  if (target.role === "owner" && !can(actor, "manage_owners")) {
    throw new ForbiddenError("Only owners can do this to owners");
  }
  if (!outranks(actor, target.rank)) throw new ForbiddenError("Only someone above them can do this");
  return target;
}

const member = (orgId: string, userId: string) =>
  and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, userId));

/** Forgets what was kept about them in every process before anyone hears of the change. */
function forgetMember(orgId: string, userId: string) {
  caches.membership.delete(`${orgId}:${userId}`);
  caches.membership.delete(`${orgId}:${userId}:hold`);
}

/**
 * Pauses a member's access to the workspace: they read as no member there, and their open sockets close. Their
 * memberships, roles, agents, routines and files stay. Suspending who already is does nothing.
 */
export async function suspendMember(
  db: Database,
  actorId: string,
  orgId: string,
  targetUserId: string,
  options: { pubsub?: PubSub } = {},
) {
  const target = await managedMember(db, actorId, orgId, targetUserId);
  const suspended = await db.transaction(async (tx) => {
    await lockOrgMembers(tx, orgId);
    // Under the lock, so two owners suspending each other can't leave the workspace with none.
    const [actor] = await tx
      .select({ suspendedAt: organizationMembers.suspendedAt })
      .from(organizationMembers)
      .where(member(orgId, actorId));
    if (!actor || actor.suspendedAt) throw new ForbiddenError();
    const [row] = await tx
      .select({ suspendedAt: organizationMembers.suspendedAt })
      .from(organizationMembers)
      .where(member(orgId, targetUserId));
    if (!row || row.suspendedAt) return false;
    if (target.role === "owner") {
      const owners = await tx
        .select({ userId: organizationMembers.userId, suspendedAt: organizationMembers.suspendedAt })
        .from(organizationMembers)
        .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.role, "owner")));
      if (!owners.some((o) => o.userId !== targetUserId && !o.suspendedAt)) {
        throw new ConflictError("An organization needs at least one owner. Transfer ownership first.");
      }
    }
    await tx
      .update(organizationMembers)
      .set({ suspendedAt: new Date(), suspendedByUserId: actorId })
      .where(member(orgId, targetUserId));
    await tx
      .delete(liveActivities)
      .where(and(eq(liveActivities.orgId, orgId), eq(liveActivities.userId, targetUserId)));
    await auditMember(tx, orgId, actorId, "member.suspended", targetUserId, { role: target.role });
    return true;
  });
  if (!suspended) return;
  forgetMember(orgId, targetUserId);
  await publishOrgEvent(options.pubsub, {
    type: "membership.revoked",
    orgId,
    userId: targetUserId,
    reason: "suspended",
  });
  await announceMembers(options.pubsub, orgId);
}

/** Gives a suspended member their access back, as it was. Reactivating who isn't suspended does nothing. */
export async function reactivateMember(
  db: Database,
  actorId: string,
  orgId: string,
  targetUserId: string,
  options: { pubsub?: PubSub } = {},
) {
  const target = await managedMember(db, actorId, orgId, targetUserId);
  const reactivated = await db.transaction(async (tx) => {
    await lockOrgMembers(tx, orgId);
    const rows = await tx
      .update(organizationMembers)
      .set({ suspendedAt: null, suspendedByUserId: null })
      .where(and(member(orgId, targetUserId), isNotNull(organizationMembers.suspendedAt)))
      .returning({ userId: organizationMembers.userId });
    if (rows.length === 0) return false;
    await auditMember(tx, orgId, actorId, "member.reactivated", targetUserId, { role: target.role });
    return true;
  });
  if (!reactivated) return;
  forgetMember(orgId, targetUserId);
  await announceMembers(options.pubsub, orgId);
}

/**
 * Ends a member's sessions in this workspace: every browser, phone and desktop app signed in until now has to sign in
 * again to open it, and the AI apps and personal tokens connected to it are revoked. Someone in no other workspace is
 * signed out altogether. Sessions belong to the account, so someone in another workspace keeps theirs for that one.
 */
export async function signOutMember(
  db: Database,
  actorId: string,
  orgId: string,
  targetUserId: string,
  options: { pubsub?: PubSub } = {},
) {
  const target = await managedMember(db, actorId, orgId, targetUserId);
  await db.transaction(async (tx) => {
    await lockOrgMembers(tx, orgId);
    await tx.update(organizationMembers).set({ sessionsEndedAt: new Date() }).where(member(orgId, targetUserId));
    await revokeMemberApps(tx, orgId, targetUserId);
    await tx
      .delete(liveActivities)
      .where(and(eq(liveActivities.orgId, orgId), eq(liveActivities.userId, targetUserId)));
    const belongs = await tx
      .select({ orgId: organizationMembers.orgId })
      .from(organizationMembers)
      .where(eq(organizationMembers.userId, targetUserId));
    if (belongs.every((b) => b.orgId === orgId)) {
      await tx.delete(sessions).where(eq(sessions.userId, targetUserId));
      await tx.delete(pushDevices).where(eq(pushDevices.userId, targetUserId));
    }
    await auditMember(tx, orgId, actorId, "member.signed_out", targetUserId, { role: target.role });
  });
  forgetMember(orgId, targetUserId);
  await publishOrgEvent(options.pubsub, {
    type: "membership.revoked",
    orgId,
    userId: targetUserId,
    reason: "signed_out",
  });
}
