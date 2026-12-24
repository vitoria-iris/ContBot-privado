import type { Config } from "@contobot/config";
import type { Database } from "@contobot/db";
import { runDailyUpdate } from "@contobot/engine";
import type { Logger } from "./logger";
import { serverUpdateDeps, serverUpdateOffered } from "./routes/app/server-update";

/** How often the server looks whether the day's update is due (the schedule's hour is to the minute). */
export const DAILY_UPDATE_TICK_MS = 60_000;

/**
 * The daily update (docs/adr/doug-0174-contobot-daily-update.md): once a minute, whether the hour the owner set has
 * come; then, once that day, the same request the owner's button leaves for the machine's updater, when the branch has
 * something new. Only where the button is offered.
 */
export function startDailyUpdate(deps: { db: Database; config: Config; log: Logger; fetch?: typeof fetch }) {
  const { db, config, log } = deps;
  if (!serverUpdateOffered(config)) return null;
  const look = async () => {
    const { outcome, view } = await runDailyUpdate(db, serverUpdateDeps(config, deps.fetch));
    if (outcome !== "not_due") log.info("daily update", { outcome, from: view?.current, to: view?.latest });
    return outcome;
  };
  const timer = setInterval(() => {
    look().catch((error) => log.warn("daily update failed", { error: String(error) }));
  }, DAILY_UPDATE_TICK_MS);
  return {
    /** Test hook: look now. */
    look,
    stop: () => clearInterval(timer),
  };
}
