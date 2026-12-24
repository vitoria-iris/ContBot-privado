import type { Config } from "@contobot/config";
import {
  AUTO_UPDATE_TIME,
  AUTO_UPDATE_ZONE,
  autoUpdateSchedule,
  isAgentesCloud,
  NotFoundError,
  pinnedOwner,
  requestDatabaseRepair,
  requestServerUpdate,
  type ServerUpdateDeps,
  serverUpdateView,
  setAutoUpdateSchedule,
} from "@contobot/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { installMode } from "../../telemetry";
import { type AppDeps, createAppRouter, errors, json, requireSession, security } from "./context";

const tags = ["System"];

const ServerUpdate = z
  .object({
    current: z.string().nullable().openapi({ description: "This server's commit; null when its image doesn't say." }),
    latest: z.string().nullable().openapi({ description: "The newest published image's commit, when it says." }),
    available: z.boolean().openapi({ description: "A newer image is published." }),
    behind: z.number().int().nullable().openapi({ description: "How many commits behind, when the source says." }),
    changes: z.array(z.string()).openapi({ description: "The newest changes' first lines, newest first." }),
    updater: z
      .boolean()
      .openapi({ description: "The machine's updater (`deploy/update/doug-update.sh`) answered in the last minutes." }),
    state: z.enum(["idle", "requested", "updating", "done", "failed", "held", "repairing"]),
    reason: z.literal("database").nullable().openapi({
      description:
        "Why the update is `held`, or a repair is `repairing` or `failed`: the database failed the integrity check the updater makes before every update.",
    }),
    since: z.string().nullable().openapi({ description: "When the state last changed." }),
    howTo: z
      .object({
        guideUrl: z.string(),
        command: z.string().openapi({ example: "docker compose pull && docker compose up -d" }),
        pinned: z.literal(true).optional().openapi({
          description: "`DOUGBOT_IMAGE` holds this server on a version: the command takes that line out of .env first.",
        }),
      })
      .openapi({ description: "How to update by hand, where the machine has no updater for the button." }),
  })
  .openapi("ServerUpdate");

const AutoUpdate = z
  .object({
    on: z.boolean().openapi({ description: "The daily update is on (the default)." }),
    at: z.string().openapi({ example: "10:00", description: "Its hour, HH:MM on Brasília's clock." }),
    zone: z.literal(AUTO_UPDATE_ZONE),
    canEdit: z.boolean().openapi({ description: "The caller is the installation's owner, who changes it." }),
  })
  .openapi("AutoUpdate");

const AutoUpdateInput = z
  .object({ on: z.boolean(), at: z.string().regex(AUTO_UPDATE_TIME, "must be HH:MM") })
  .openapi("AutoUpdateInput");

/** Whether this server offers the owner's update and the daily one: a Docker install with `FILES_DIR` and `UPDATES` on. */
export function serverUpdateOffered(config: Config) {
  return (
    config.UPDATES === "on" &&
    Boolean(config.FILES_DIR) &&
    installMode(config) === "docker" &&
    !isAgentesCloud(config.PUBLIC_URL)
  );
}

export function serverUpdateDeps(config: Config, fetcher?: typeof fetch): ServerUpdateDeps {
  return {
    filesDir: config.FILES_DIR,
    commit: config.DOUG_COMMIT,
    image: config.UPDATE_IMAGE,
    pinnedImage: config.DOUGBOT_IMAGE,
    sourceUrl: config.SOURCE_URL,
    ...(fetcher ? { fetch: fetcher } : {}),
  };
}

/**
 * The owner's update button (docs/adr/doug-0063-update-from-the-app.md): only the installation's pinned owner, only a
 * Docker install with `FILES_DIR` and `UPDATES` on, never on ContoBot's own servers. Everyone else gets 404.
 */
export function serverUpdateRoutes(deps: AppDeps, options: { fetch?: typeof fetch } = {}) {
  const { db, config } = deps;
  const app = createAppRouter(deps);
  app.use("/server-update", requireSession(deps.auth));
  app.use("/server-update/*", requireSession(deps.auth));

  app.use("/auto-update", requireSession(deps.auth));
  const requireOwner = async (userId: string) => {
    if (!serverUpdateOffered(config) || (await pinnedOwner(db)) !== userId) throw new NotFoundError("Not found");
  };
  const updateDeps = () => serverUpdateDeps(config, options.fetch);

  app.openapi(
    createRoute({
      method: "get",
      path: "/server-update",
      tags,
      summary: "Whether a newer ContoBot is published, for the installation's owner",
      description:
        "404 for everyone but the installation's owner, and where the app can't update the server (no Docker, no `FILES_DIR`, `UPDATES=off`, ContoBot's own servers).",
      security,
      responses: { 200: json(ServerUpdate), 401: errors[401], 404: errors[404] },
    }),
    async (c) => {
      await requireOwner(c.get("user").id);
      return c.json(await serverUpdateView(updateDeps()), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/server-update",
      tags,
      summary: "Ask the machine's updater to install the newest image",
      description:
        "Leaves the request where the updater looks; it backs the database up, waits for the agents to reach a stopping point, swaps the image and goes back to the old one if the new one doesn't come up. Nothing happens without a newer image or a running updater.",
      security,
      responses: { 200: json(ServerUpdate), 401: errors[401], 404: errors[404] },
    }),
    async (c) => {
      await requireOwner(c.get("user").id);
      return c.json(await requestServerUpdate(updateDeps()), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/server-update/repair",
      tags,
      summary: "Ask the machine's updater to repair a database that failed its integrity check (Reparar banco)",
      description:
        "Only while an update is held for the database (or a repair failed). The updater backs the database up to a file, rebuilds it from that file into a new database, checks the copy and only then swaps the names; the old database stays beside it, renamed. Nothing happens for a healthy database.",
      security,
      responses: { 200: json(ServerUpdate), 401: errors[401], 404: errors[404] },
    }),
    async (c) => {
      await requireOwner(c.get("user").id);
      return c.json(await requestDatabaseRepair(updateDeps()), 200);
    },
  );

  // The daily update's schedule (docs/adr/doug-0174-contobot-daily-update.md): everyone signed in reads it, since the
  // desktop apps update themselves at the same hour; only the installation's owner changes it.
  const scheduleView = async (userId: string) => {
    const { on, at } = await autoUpdateSchedule(db);
    return { on, at, zone: AUTO_UPDATE_ZONE, canEdit: (await pinnedOwner(db)) === userId };
  };

  app.openapi(
    createRoute({
      method: "get",
      path: "/auto-update",
      tags,
      summary: "The daily update's schedule",
      description: "On by default, at 10:00 on Brasília's clock. The desktop apps read it to update themselves then.",
      security,
      responses: { 200: json(AutoUpdate), 401: errors[401] },
    }),
    async (c) => c.json(await scheduleView(c.get("user").id), 200),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/auto-update",
      tags,
      summary: "Change the daily update's schedule, for the installation's owner",
      description: "404 for everyone but the installation's owner.",
      security,
      request: { body: { content: { "application/json": { schema: AutoUpdateInput } }, required: true } },
      responses: { 200: json(AutoUpdate), 400: errors[400], 401: errors[401], 404: errors[404] },
    }),
    async (c) => {
      const userId = c.get("user").id;
      if ((await pinnedOwner(db)) !== userId) throw new NotFoundError("Not found");
      await setAutoUpdateSchedule(db, c.req.valid("json"));
      return c.json(await scheduleView(userId), 200);
    },
  );

  return app;
}
