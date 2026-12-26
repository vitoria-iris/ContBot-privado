import { and, asc, type Executor, eq, gt, inArray, schema, sql } from "@contobot/db";
import { cutText } from "./format";
import type { ProofItem } from "./run-proof";
import { maskCredentials } from "./tool-detail";
import { HARNESS_PREFIX } from "./tools/directory";
import type { ToolDefinition, ToolSource } from "./tools/types";

const { agentRunSteps, artifacts } = schema;

/**
 * Verified delivery (docs/adr/doug-0231-verified-delivery.md, over doug-0040's proof): what the agent says it checked,
 * or what is left when it stopped halfway, held by the server to the steps the run really took. It rides on the reply
 * as `meta.delivery`, beside `meta.proof`. The agent only points at a step; whether that step ran, failed, or was
 * followed by a change is read here, never from its words.
 */
export const DELIVER_RESULT_TOOL = "deliver_result";

export const isDeliverResult = (name: string) => name.replace(HARNESS_PREFIX, "") === DELIVER_RESULT_TOOL;

export type DeliveryCheck = "verified" | "unchecked" | "error" | "stale";

/** What the agent said, cleaned. Kept on its call's step (`data.delivery`). */
export interface DeliveryClaim {
  state: "done" | "stopped";
  ran?: string;
  notChecked?: string;
  needs?: string;
  link?: string;
  image?: string;
  before?: string;
}

export interface DeliveryPicture {
  ref: string;
  label: string;
}

/** `meta.delivery`. */
export interface Delivery {
  state: "done" | "stopped";
  check: DeliveryCheck;
  ran?: { label: string; result: string };
  notChecked?: string;
  needs?: string;
  link?: string;
  before?: DeliveryPicture;
  after?: DeliveryPicture;
  /** Files at the version they had when it was checked: a later version reads as `stale` (`staleDeliveries`). */
  files?: { ref: string; version: number }[];
}

export const RAN_MAX = 200;
export const WHY_MAX = 200;
export const NEEDS_MAX = 300;
export const LABEL_MAX = 80;
export const RESULT_MAX = 80;

const line = (raw: unknown, max: number) =>
  typeof raw === "string" ? cutText(maskCredentials(raw).replace(/\s+/g, " ").trim(), max) : "";

/** A link a person may open: http or https, no user or password in it; anything else is dropped. */
export function deliveryLink(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const u = new URL(raw.trim());
    if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password) return null;
    return u.href.length <= 500 ? u.href : null;
  } catch {
    return null;
  }
}

/** The claim a `deliver_result` input makes, or why it makes none. */
export function claimOf(input: unknown): { claim: DeliveryClaim } | { error: string } {
  const i = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const state = i.state === "stopped" ? "stopped" : "done";
  const ran = line(i.ran, RAN_MAX);
  const notChecked = line(i.not_checked ?? i.notChecked, WHY_MAX);
  const needs = line(i.needs, NEEDS_MAX);
  if (state === "stopped" && !needs) return { error: "Stopped halfway: say in `needs` what is left for the person." };
  if (state === "done" && !ran && !notChecked)
    return { error: "Say in `ran` what step checked it, or in `not_checked` why nothing did." };
  const link = i.link === undefined ? null : deliveryLink(i.link);
  if (i.link !== undefined && !link) return { error: "`link` must be an http or https address, with no login in it." };
  const image = line(i.image, LABEL_MAX);
  const before = line(i.before, LABEL_MAX);
  if (before && !image) return { error: "`before` goes with `image` (how it is now)." };
  return {
    claim: {
      state,
      ...(ran ? { ran } : {}),
      ...(notChecked ? { notChecked } : {}),
      ...(needs ? { needs } : {}),
      ...(link ? { link } : {}),
      ...(image ? { image } : {}),
      ...(before ? { before } : {}),
    },
  };
}

/** One step of the run, as the check reads it: a call of a tool, or a computer brain's own command or edit. */
export interface CheckStep {
  name: string;
  /** What it was asked to do: a command, a path. */
  input: string;
  output: string;
  isError: boolean;
  data: Record<string, unknown> | null;
  /** A computer brain's own file change: it has no result to check by. */
  wrote?: boolean;
}

/** The tools that talk about the run or look tools up: never a check. */
const NOT_A_CHECK =
  /^(deliver_result|set_goal|say_now|react|find_tools|use_tool|tool_(search|describe|call)|hand_off)$/;
/** A call that changes a file on the computer. */
const WRITE_TOOL = /^(write_file|write|edit|multiedit|notebookedit|apply_patch|file_change)$/i;

const bare = (name: string) => name.replace(HARNESS_PREFIX, "").replace(/^mcp__[^_]+__/, "");

/** A version of a file a step saved, when it is a change to a file (not the first save, not a screenshot). */
function savedOver(step: CheckStep): boolean {
  const file = step.data?.artifact as { version?: unknown } | undefined;
  if (!file || /_screenshot$/.test(bare(step.name))) return false;
  return (typeof file.version === "number" && file.version > 1) || /^(edit|update)_/.test(bare(step.name));
}

/** Whether the step changed something after it could have been checked. */
const changes = (step: CheckStep) =>
  !step.isError && (step.wrote || WRITE_TOOL.test(bare(step.name)) || savedOver(step));

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** The latest step `ran` points at: its command, path or tool name holds those words. */
export function stepRun(steps: CheckStep[], ran: string): { step: CheckStep; index: number } | null {
  const want = norm(ran);
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i] as CheckStep;
    const name = bare(step.name);
    if (NOT_A_CHECK.test(name) || step.wrote) continue;
    // A call that made or saved a file is the work, not its check (a screenshot is a look at it).
    if (!step.isError && (WRITE_TOOL.test(name) || (step.data?.artifact && !/_screenshot$/.test(name)))) continue;
    if (norm(`${step.input} ${name}`).includes(want)) return { step, index: i };
  }
  return null;
}

/** The last line a step said, or its exit code: what a person reads as its result. */
function resultOf(step: CheckStep): string {
  const code = step.data?.exitCode;
  if (typeof code === "number") return `exit ${code}`;
  const last =
    step.output
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .at(-1) ?? "";
  return line(last, RESULT_MAX);
}

/** A file the run saved or shared, by its title or id (`image`, `before`). */
function pictureOf(steps: CheckStep[], name: string): DeliveryPicture | null {
  const want = norm(name);
  for (let i = steps.length - 1; i >= 0; i--) {
    const file = (steps[i] as CheckStep).data?.artifact as { id?: unknown; title?: unknown } | undefined;
    if (!file || typeof file.id !== "string" || (steps[i] as CheckStep).isError) continue;
    const title = typeof file.title === "string" ? file.title : "";
    if (file.id === name || (title && norm(title).includes(want)))
      return { ref: file.id, label: line(title, LABEL_MAX) };
  }
  return null;
}

/**
 * The delivery the claim and the steps come to. No claim: a delivery all the same when the proof holds something to
 * open (a file, a picture, a page), marked unchecked; else null. Pure.
 */
export function judgeDelivery(claim: DeliveryClaim | null, steps: CheckStep[], proof: ProofItem[]): Delivery | null {
  if (!claim) {
    return proof.some((p) => p.kind === "file" || p.kind === "image" || p.kind === "link")
      ? { state: "done", check: "unchecked" }
      : null;
  }
  const before = claim.before ? pictureOf(steps, claim.before) : null;
  const after = claim.image ? pictureOf(steps, claim.image) : null;
  const out: Delivery = {
    state: claim.state,
    check: "unchecked",
    ...(claim.notChecked ? { notChecked: claim.notChecked } : {}),
    ...(claim.needs ? { needs: claim.needs } : {}),
    ...(claim.link ? { link: claim.link } : {}),
    ...(after ? { after } : {}),
    ...(before && after ? { before } : {}),
  };
  const found = claim.ran ? stepRun(steps, claim.ran) : null;
  if (!found) return out;
  const { step, index } = found;
  out.ran = { label: line(step.input || bare(step.name), LABEL_MAX), result: resultOf(step) };
  if (step.isError) out.check = "error";
  else if (steps.slice(index + 1).some(changes)) out.check = "stale";
  // A part left unchecked keeps the whole from reading as checked.
  else out.check = claim.notChecked ? "unchecked" : "verified";
  return out;
}

const inputText = (input: unknown): string => {
  const i = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  const paths = Array.isArray(i.changes) ? i.changes.map((c) => text((c as { path?: unknown })?.path)) : [];
  return maskCredentials(
    [i.command, i.code, i.file_path, i.path, i.url, ...paths].map(text).filter(Boolean).join(" "),
  ).slice(0, 1000);
};

/**
 * A computer brain's own call (its CLI's Bash, Edit…), which the gateway never sees: what to keep of it as a step so a
 * check or a later change can be read (`data.ownCall` of a `context` step). Null: nothing a delivery reads.
 */
export function ownCallOf(call: {
  name: string;
  input: unknown;
  result?: { content?: unknown; isError?: boolean };
}): Record<string, unknown> | null {
  const i = (call.input && typeof call.input === "object" ? call.input : {}) as Record<string, unknown>;
  const wrote = WRITE_TOOL.test(bare(call.name)) || Array.isArray(i.changes);
  if (!wrote && typeof i.command !== "string" && typeof i.code !== "string") return null;
  const content = call.result?.content;
  return {
    name: call.name,
    input: inputText(i),
    output: typeof content === "string" ? maskCredentials(content.slice(-500)) : "",
    isError: call.result?.isError === true,
    ...(wrote ? { wrote: true } : {}),
  };
}

/** The last claim the run made after step `seq`: its `deliver_result` call's data. */
async function claimSince(
  db: Executor,
  run: { orgId: string; id: string },
  seq: number,
): Promise<DeliveryClaim | null> {
  const rows = await db
    .select({ data: agentRunSteps.data })
    .from(agentRunSteps)
    .where(
      and(
        eq(agentRunSteps.orgId, run.orgId),
        eq(agentRunSteps.runId, run.id),
        eq(agentRunSteps.kind, "tool_result"),
        gt(agentRunSteps.seq, seq),
        sql`${agentRunSteps.data}->>'name' like ${`%${DELIVER_RESULT_TOOL}`}`,
      ),
    )
    .orderBy(asc(agentRunSteps.seq));
  let claim: DeliveryClaim | null = null;
  for (const { data } of rows) {
    const d = data as Record<string, unknown>;
    const made = (d.data as Record<string, unknown> | undefined)?.delivery as DeliveryClaim | undefined;
    if (made && d.isError !== true) claim = made;
  }
  return claim;
}

/** The run's steps as the check reads them. */
async function stepsOf(db: Executor, run: { orgId: string; id: string }): Promise<CheckStep[]> {
  const rows = await db
    .select({ kind: agentRunSteps.kind, data: agentRunSteps.data })
    .from(agentRunSteps)
    .where(
      and(
        eq(agentRunSteps.orgId, run.orgId),
        eq(agentRunSteps.runId, run.id),
        sql`(${agentRunSteps.kind} in ('tool_call', 'tool_result') or (${agentRunSteps.kind} = 'context' and ${agentRunSteps.data} ? 'ownCall'))`,
      ),
    )
    .orderBy(asc(agentRunSteps.seq));
  const inputs = new Map<string, unknown>();
  const steps: CheckStep[] = [];
  for (const row of rows) {
    const data = row.data as Record<string, unknown>;
    if (row.kind === "context") {
      const own = data.ownCall as Record<string, unknown>;
      steps.push({
        name: String(own.name ?? ""),
        input: String(own.input ?? ""),
        output: String(own.output ?? ""),
        isError: own.isError === true,
        data: null,
        ...(own.wrote === true ? { wrote: true } : {}),
      });
      continue;
    }
    const id = typeof data.toolUseId === "string" ? data.toolUseId : "";
    if (row.kind === "tool_call") {
      if (id) inputs.set(id, data.input);
      continue;
    }
    const name = typeof data.name === "string" ? data.name : "";
    const result = (data.data as Record<string, unknown> | undefined) ?? null;
    if (isDeliverResult(name)) continue;
    steps.push({
      name,
      input: inputText(inputs.get(id)),
      output: typeof data.content === "string" ? data.content : "",
      isError: data.isError === true,
      data: result,
    });
  }
  return steps;
}

/** The current version of each file, by id. */
async function versionsOf(db: Executor, orgId: string, ids: string[]) {
  const rows = ids.length
    ? await db
        .select({ id: artifacts.id, version: artifacts.currentVersion })
        .from(artifacts)
        .where(and(eq(artifacts.orgId, orgId), inArray(artifacts.id, ids)))
    : [];
  return new Map(rows.map((r) => [r.id, r.version]));
}

/**
 * The delivery of a run since its last message (`seq`), for the message that says it. `proof` is that message's own
 * (`runProof`): with no claim, it alone decides whether there is a delivery to mark.
 */
export async function runDelivery(
  db: Executor,
  run: { orgId: string; id: string },
  proof: ProofItem[],
  seq = 0,
): Promise<Delivery | null> {
  const claim = await claimSince(db, run, seq);
  // With no claim the proof alone decides: nothing more is read.
  const steps = claim ? await stepsOf(db, run) : [];
  const out = judgeDelivery(claim, steps, proof);
  if (out?.check !== "verified") return out;
  const ids = [
    ...new Set(
      [...proof.filter((p) => p.kind === "file" || p.kind === "image").map((p) => p.ref), out.after?.ref].filter(
        (r): r is string => Boolean(r),
      ),
    ),
  ];
  const versions = await versionsOf(db, run.orgId, ids);
  const files = ids.flatMap((ref) => {
    const version = versions.get(ref);
    return version === undefined ? [] : [{ ref, version }];
  });
  return files.length ? { ...out, files } : out;
}

/**
 * Messages read again: a checked file that has a newer version since (a person saved over it, another run edited it)
 * reads `stale`, never green. Changes each such message's `meta.delivery` in the list given; no query when none checked
 * a file.
 */
export async function staleDeliveries<T extends { meta: Record<string, unknown> }>(
  db: Executor,
  orgId: string,
  list: T[],
): Promise<T[]> {
  const filesOf = (m: T) => {
    const d = m.meta.delivery as Delivery | undefined;
    return d?.check === "verified" && Array.isArray(d.files) ? d.files : [];
  };
  const ids = [...new Set(list.flatMap((m) => filesOf(m).map((f) => f.ref)))];
  if (ids.length === 0) return list;
  const versions = await versionsOf(db, orgId, ids);
  return list.map((m) =>
    filesOf(m).some((f) => (versions.get(f.ref) ?? f.version) > f.version)
      ? { ...m, meta: { ...m.meta, delivery: { ...(m.meta.delivery as Delivery), check: "stale" as const } } }
      : m,
  );
}

/**
 * `deliver_result`: built in for every run with an id, routines included; it changes nothing outside the run (`self` in
 * the run policy). Its whole definition is sent with every call of every agent: keep it under 1,200 characters
 * (`run-delivery.test.ts`).
 */
export function createDeliveryToolSource(): ToolSource {
  const str = (maxLength: number, description?: string) => ({
    type: "string",
    maxLength,
    ...(description ? { description } : {}),
  });
  const tool: ToolDefinition = {
    name: DELIVER_RESULT_TOOL,
    description:
      "Before your final words on work you delivered (file, page, fix) or left halfway: what checked it, or that nothing did. Only what really ran; never call a step a check that did not test the result.",
    scope: "",
    inputSchema: {
      type: "object",
      properties: {
        state: { type: "string", enum: ["done", "stopped"], description: "stopped: halfway." },
        ran: str(RAN_MAX, 'Part of the command or tool name that checked it ("npm test").'),
        not_checked: str(WHY_MAX, "What was not checked, and why."),
        needs: str(NEEDS_MAX, "What is left for the person; required when stopped."),
        link: str(500, "http(s) page of the result."),
        image: str(LABEL_MAX, "Title of a file shown in this work: how it is now."),
        before: str(LABEL_MAX, "Title of the one from before."),
      },
      additionalProperties: false,
    },
    describe: () => ({ title: "Deliver the result" }),
    async execute(input, ctx) {
      const made = claimOf(input);
      if ("error" in made) return { content: made.error, isError: true };
      const { claim } = made;
      const steps = await stepsOf(ctx.db, { orgId: ctx.orgId, id: ctx.runId });
      const seen = judgeDelivery(claim, steps, []);
      const notes: string[] = [];
      if (claim.ran && !seen?.ran)
        notes.push("No step of this run matches `ran`: it shows as not checked. Run the check, or set not_checked.");
      if (seen?.check === "error") notes.push("That step ended in an error and shows as one: fix it, run it again.");
      if (seen?.check === "stale") notes.push("A file changed after that step: check again, then call this again.");
      if (claim.image && !seen?.after) notes.push("No file of that name was shown in this work.");
      return { content: ["Noted.", ...notes].join(" "), data: { delivery: claim } };
    },
  };
  return {
    name: "delivery",
    async tools(ctx) {
      return ctx.runId ? [tool] : [];
    },
  };
}
