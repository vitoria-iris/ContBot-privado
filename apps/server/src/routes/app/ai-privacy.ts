import { AI_ROUTES, getAiPrivacy, setAiPrivacy } from "@contobot/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, body, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

const tags = ["Organizations"];

const View = z
  .object({
    route: z.enum(AI_ROUTES).openapi({
      description:
        "Where the workspace's AI calls through OpenRouter are served: `anywhere` (OpenRouter's global address, the default), `europe` or `usa` (OpenRouter's in-region addresses). A call that can't follow it is not made.",
    }),
    decisionModelReads: z.boolean().openapi({
      description:
        "Whether the decision model (the auxiliary model that routes and judges) may read the workspace. Always false with `europe`.",
    }),
    canEdit: z.boolean().openapi({ description: "Whether you may change it: owners and administrators." }),
  })
  .openapi("AiPrivacy");

/** Where a workspace's AI calls go and what the decision model reads (docs/adr/doug-0198-ai-route-privacy.md). */
export function aiPrivacyRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/ai-privacy",
      tags,
      security,
      summary: "Where this workspace's AI calls are served",
      description: "Needs `configure`.",
      request: { params: OrgParams },
      responses: { 200: json(View), ...errors },
    }),
    async (c) => c.json(await getAiPrivacy(deps.db, c.get("user").id, c.req.valid("param").orgId), 200),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/ai-privacy",
      tags,
      security,
      summary: "Change the AI route or the decision model's switch",
      description:
        "Owners and administrators (`administrator`). Takes effect on the next AI call, with no restart. `europe` turns the decision model off. Recorded in the audit log.",
      request: {
        params: OrgParams,
        body: body(z.object({ route: z.enum(AI_ROUTES).optional(), decisionModelReads: z.boolean().optional() })),
      },
      responses: { 200: json(View), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await setAiPrivacy(deps.db, c.get("user").id, orgId, c.req.valid("json")), 200);
    },
  );

  return app;
}
