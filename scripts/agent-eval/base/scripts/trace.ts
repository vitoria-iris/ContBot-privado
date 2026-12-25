import { appendFileSync } from "node:fs";

/** Notes that a check ran, when someone asked for a trace of them. */
export function trace(name: string, detail = ""): void {
  const file = process.env.CONTOBOT_TRACE;
  if (file) appendFileSync(file, `${JSON.stringify({ at: Date.now(), name, detail })}\n`);
}
