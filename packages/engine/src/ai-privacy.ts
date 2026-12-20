import { type Database, type Executor, eq, schema } from "@contobot/db";
import { recordAudit } from "./audit";
import { actingFor } from "./audit-chain";
import { caches } from "./cache";
import { ForbiddenError, NotFoundError, ValidationError } from "./errors";
import { can, getMembership, requirePermission } from "./organizations";

/**
 * Where a workspace's AI calls through OpenRouter are served, and whether the decision model reads the workspace
 * (docs/adr/doug-0198-ai-route-privacy.md). Two settings per workspace (`organization_settings.ai_route`,
 * `decision_model_reads`), read on every call, so a change holds from the next call with no restart:
 *
 * - The route: `anywhere` (OpenRouter's global address, as before), `europe` (`eu.openrouter.ai`) or `usa`
 *   (`us.openrouter.ai`). Every OpenRouter call of the workspace takes it: the agents' and the small model's through
 *   the Model Gateway (`StreamOptions.region`), the decision model's through `jev-key.ts`. A call that can't go that
 *   way (through a relay, or to a service that isn't OpenRouter) is not made: it never leaves the chosen route.
 * - The decision model (Jev, the auxiliary model that routes and judges): off, it is never called for the workspace,
 *   and the workspace's own AI decides instead. With `europe` it is always off.
 */

const { organizationSettings } = schema;

export const AI_ROUTES = ["anywhere", "europe", "usa"] as const;
export type AiRoute = (typeof AI_ROUTES)[number];

/** OpenRouter's regional address for a route (`StreamOptions.region`); undefined: the global one. */
export type OpenRouterRegion = "eu" | "us";

export interface AiPrivacy {
  route: AiRoute;
  /** Whether the decision model may read the workspace: never with `europe`. */
  decisionModelReads: boolean;
}

/** A workspace with no settings row: as before the setting existed. */
export const AI_PRIVACY_DEFAULT: AiPrivacy = { route: "anywhere", decisionModelReads: true };

export const aiPrivacyCacheKey = (orgId: string) => `${orgId}:ai-privacy`;

export const regionOfRoute = (route: AiRoute): OpenRouterRegion | undefined =>
  route === "europe" ? "eu" : route === "usa" ? "us" : undefined;

const routeOf = (value: unknown): AiRoute => (AI_ROUTES.includes(value as AiRoute) ? (value as AiRoute) : "anywhere");

/** What a stored row means: Europe always keeps the decision model out. */
export const effectiveAiPrivacy = (route: AiRoute, reads: boolean): AiPrivacy => ({
  route,
  decisionModelReads: route === "europe" ? false : reads,
});

/**
 * The last answer per workspace, for what must decide without waiting (`JevOrgSource.usable`). Only a hint: every call
 * reads `aiPrivacyOf` before it goes.
 */
const known = new Map<string, AiPrivacy>();

/** The workspace's privacy settings (cached per org, dropped on change). */
export async function aiPrivacyOf(db: Executor, orgId: string): Promise<AiPrivacy> {
  const privacy = (await caches.orgs.getOrLoad(aiPrivacyCacheKey(orgId), async () => {
    const [row] = await db
      .select({ route: organizationSettings.aiRoute, reads: organizationSettings.decisionModelReads })
      .from(organizationSettings)
      .where(eq(organizationSettings.orgId, orgId));
    return row ? effectiveAiPrivacy(routeOf(row.route), row.reads) : AI_PRIVACY_DEFAULT;
  })) as AiPrivacy;
  known.set(orgId, privacy);
  return privacy;
}

/** The last settings read for the workspace, or undefined when none was read yet (`aiPrivacyOf` reads them). */
export const knownAiPrivacy = (orgId: string): AiPrivacy | undefined => known.get(orgId);

/** The OpenRouter region of the workspace's calls; undefined: the global address. */
export async function openRouterRegionOf(db: Executor, orgId: string): Promise<OpenRouterRegion | undefined> {
  return regionOfRoute((await aiPrivacyOf(db, orgId)).route);
}

/**
 * Where the decision model (`jev-key.ts`) gets the workspace's settings: `of` before every call, `known` for a
 * question that can't wait.
 */
export interface AiPrivacySource {
  of(orgId: string): Promise<AiPrivacy>;
  known(orgId: string): AiPrivacy | undefined;
}

export const aiPrivacySource = (db: Executor): AiPrivacySource => ({
  of: (orgId) => aiPrivacyOf(db, orgId),
  known: knownAiPrivacy,
});

export interface AiPrivacyView extends AiPrivacy {
  /** Owners and administrators. */
  canEdit: boolean;
}

/** The settings as Configurações › Privacidade shows them: read by who configures the workspace. */
export async function getAiPrivacy(db: Database, userId: string, orgId: string): Promise<AiPrivacyView> {
  const membership = await getMembership(db, userId, orgId);
  if (!membership) throw new NotFoundError("Organization not found");
  if (!can(membership, "configure")) throw new ForbiddenError("You can't see this workspace's settings");
  return { ...(await aiPrivacyOf(db, orgId)), canEdit: can(membership, "administrator") };
}

/**
 * Changes the route or the decision model's switch. Owners and administrators (`administrator`): it moves every AI
 * call of the workspace. Choosing `europe` turns the decision model off, and it can't be turned on while it holds.
 */
export async function setAiPrivacy(
  db: Database,
  actorId: string,
  orgId: string,
  input: { route?: AiRoute; decisionModelReads?: boolean },
): Promise<AiPrivacyView> {
  await requirePermission(db, actorId, orgId, "administrator");
  if (input.route !== undefined && !AI_ROUTES.includes(input.route))
    throw new ValidationError("Unknown AI route", "ai_privacy.route");
  caches.orgs.delete(aiPrivacyCacheKey(orgId));
  const now = await aiPrivacyOf(db, orgId);
  const route = input.route ?? now.route;
  if (route === "europe" && input.decisionModelReads === true)
    throw new ValidationError(
      "With the Europe route the decision model reads nothing",
      "ai_privacy.europe_decision_model",
    );
  const next = effectiveAiPrivacy(route, input.decisionModelReads ?? now.decisionModelReads);
  await db.transaction(async (tx) => {
    const set = { aiRoute: next.route, decisionModelReads: next.decisionModelReads };
    await tx
      .insert(organizationSettings)
      .values({ orgId, ...set })
      .onConflictDoUpdate({ target: organizationSettings.orgId, set: { ...set, updatedAt: new Date() } });
    await recordAudit(tx, {
      orgId,
      ...actingFor(actorId),
      action: "organization.ai_privacy",
      target: { type: "organization", id: orgId },
      details: { route: next.route, decisionModelReads: next.decisionModelReads },
    });
  });
  caches.orgs.delete(aiPrivacyCacheKey(orgId));
  known.delete(orgId);
  return getAiPrivacy(db, actorId, orgId);
}
