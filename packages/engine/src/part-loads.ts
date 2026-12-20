import { ForbiddenError } from "./errors";

export type AgentPart = "instructions" | "memory" | "skills" | "apps" | "computer";
export interface LoadIssue {
  part: AgentPart;
  reason: "unavailable" | "timeout" | "access" | "reconnect" | "offline" | "missing";
  at: number;
}

/**
 * A run's optional reads only (docs/adr/doug-0209-part-load-notice.md). Authorization, execution and the model call
 * never go through this fallback.
 * Keep only closed codes, even in the transcript: an error can contain a credential or somebody's content.
 */
export class PartLoads {
  constructor(
    readonly issues: LoadIssue[] = [],
    readonly timeoutMs = 5_000,
  ) {}

  report(part: AgentPart, reason: LoadIssue["reason"]) {
    const previous = this.issues.find((i) => i.part === part);
    if (!previous) this.issues.push({ part, reason, at: Date.now() });
    // Keep the actionable cause if two reads fail (e.g. a slow app and one needing sign-in).
    else if (previous.reason === "unavailable" || reason === "reconnect") previous.reason = reason;
  }

  async read<T>(part: AgentPart, load: () => Promise<T>, fallback: T, timeoutMs = this.timeoutMs): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        load(),
        new Promise<T>((resolve) => {
          timer = setTimeout(() => {
            this.report(part, "timeout");
            resolve(fallback);
          }, timeoutMs);
        }),
      ]);
    } catch (error) {
      this.report(
        part,
        error instanceof ForbiddenError
          ? "access"
          : error instanceof Error && error.name === "TimeoutError"
            ? "timeout"
            : "unavailable",
      );
      return fallback;
    } finally {
      clearTimeout(timer);
    }
  }

  guidance(from = 0) {
    if (this.issues.length <= from) return "";
    const parts = this.issues
      .slice(from)
      .map((i) => i.part)
      .join(", ");
    return `# Incomplete context for this reply\nSome of the following did not load: ${parts}. Use what is available. If the request depends on something missing, say exactly what you could not check or do. Never invent it or claim it was done. Otherwise answer normally. The app shows the loading notice and retries on the next message.`;
  }
}
