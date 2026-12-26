/**
 * Whether this server has an approval portal at all, by its own (`APPROVAL_PORTAL_EMBEDDED`) or by a bridge
 * (`APPROVAL_PORTAL_URL`). Without one the tools, routes and workers are already gone with the adapter; this is for
 * what reads only the database or writes a fixed text, where an earlier portal's clients and cards may still be: an
 * agent must not hear of a board or a client page this server doesn't have
 * (docs/adr/doug-0031-embedded-approval-portal.md, "Off by default"). Set at boot (`start.ts`); on until then.
 */
let on = true;

export function setApprovalPortalOn(value: boolean) {
  on = value;
}

export const approvalPortalOn = () => on;

/** What an agent with the house's material reads without a portal: those texts were written for a server with one. */
export const NO_PORTAL_BLOCK = `# No approval portal here
This server has no approval portal and no Gestão board. Where your instructions or skills say to use them (a card, the Cronograma, the client's portal page), use the tasks, the calendar, the Drive and the conversation instead, and get an approval by asking the person here. Never say something is in the portal, and never offer it.`;
