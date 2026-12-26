import { authConfigQuery, labShape } from "@contobot/client/boot";
import { portalPlaced } from "@contobot/client/lib/sidebar-items";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { useOrg } from "@/components/org-context";
import { portalSearch } from "@/components/portal/search";
import { LabPortal } from "@/pages/lab/LabPortal";
import { PortalPage } from "@/pages/PortalPage";

/**
 * The approval portal (ADR 9001): every client at a glance, `?client=<id>` that client's board, `&tab=posted` what
 * was published for it. A server with no approval portal has no such page.
 */
export const Route = createFileRoute("/org/$orgId/portal")({
  loader: async ({ context }) => {
    const config = await context.queryClient.ensureQueryData(authConfigQuery(context.api));
    if (!portalPlaced(config.approvalPortal)) throw notFound();
    return null;
  },
  validateSearch: portalSearch,
  component: function Portal() {
    // The lab's list of clients (docs/adr/doug-0045-simple-mode.md, addendum 2026-11-26); a client's own page is the
    // full one, which holds its board, schedule, materials and posts.
    const { org } = useOrg();
    const { client } = Route.useSearch();
    return <Main>{labShape(org) && !client ? <LabPortal /> : <PortalPage />}</Main>;
  },
});
