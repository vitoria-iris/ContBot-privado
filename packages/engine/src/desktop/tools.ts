import {
  type AgentScope,
  DESKTOP_AGENT_BROWSER,
  DESKTOP_LIMITS,
  type DesktopAction,
  type DesktopConfirm,
  type DesktopLookReply,
  type PubSub,
} from "@contobot/adapters";
import { and, eq, inArray, schema } from "@contobot/db";
import { recordAudit } from "../audit";
import { handedBackSince, markPageRead, requirePageRead, waitIfPersonInControl } from "../browser/handoff";
import { agentFolderPath, MAX_PAGE_TEXT, MAX_PLAN_STEPS } from "../browser/tools";
import { DESKTOP_SCOPE, DESKTOP_TOOL_INFO } from "../browser/types";
import { checkDeviceUse, type DeviceComputer, noteDeviceInUse, pickDevice, workspaceDevices } from "../device-resolve";
import { ToolOffError } from "../errors";
import type { Judge } from "../judge";
import { callWhenBack, type MachineCaller, MachineRequestError } from "../machine-hub";
import { MachineOfflineError, MachinePausedError } from "../machines";
import { personBehindCall } from "../requester";
import { machineScope, screenKey } from "../right-hand-seats";
import { getSandboxSettings, SANDBOX_SCOPE, SandboxUnavailableError } from "../sandbox";
import {
  actsBeforeOpening,
  createLookMemory,
  createTargetCache,
  FRESH_LOOK_MS,
  findInPage,
  formatPlanReport,
  KNOWN_LOOK_MS,
  MAX_WAIT_MS,
  type PlanReport,
  runPlan,
  type ScreenStep,
  type ScreenVerb,
  screenStepOf,
  type TargetCache,
} from "../screen";
import { canonicalJson, type JsonSchema } from "../tools/json-schema";
import { accessWithNeeds, grantedScopeKeys, isAllowed, toolAccess } from "../tools/scopes";
import type { ListedFor, ToolContext, ToolDefinition, ToolOutput, ToolSource } from "../tools/types";
import { untrustedBlock } from "../untrusted";
import { SHARE_HINT, SHARE_INPUT, shareSavedFile } from "../uploads";
import { agentDesktopUseStatus, desktopUseUnavailableText, isWindowsScreen, machineDesktopUseStatus } from "./status";
import { BROWSER_HINT, type DesktopLink, desktopSurface, observationOf } from "./surface";

export {
  type AgentDesktopUseStatus,
  agentDesktopUseStatus,
  type DesktopUseUnavailable,
  desktopUseUnavailableText,
  machineDesktopUseStatus,
} from "./status";

export interface DesktopToolDeps {
  /** Connected machines (ADR 0025); without them the source offers nothing. */
  machines?: { hub: MachineCaller };
  /** A take over moving to the run that waits on it is told to its conversation (the card follows). */
  pubsub?: PubSub;
  /** Targets in words, checks and finds on the screen (ADR 0054), as for the browser. */
  judge?: Judge;
  /**
   * Whether the judge sees images now (Jev's vision model): a target the screen's text lacks is looked for on a
   * screenshot. Asked on each call, since the installation's Jev key can come and go.
   */
  vision?: (orgId: string) => boolean;
  /** Tests: the memory of targets per app (default: one per source, in memory). */
  targets?: TargetCache;
  now?: () => number;
  /** Our public base URL: a shared screenshot goes to its upload URL there, as `upload_file`'s files do. */
  publicUrl?: string;
  /**
   * A connected Windows computer's own screen, under the Mac's rules and one more: the first look of each run is asked
   * too (`WINDOWS_SCREEN_ENABLED`; off by default).
   */
  windowsScreen?: boolean;
}

/** Driving a desktop runs commands (a terminal window, "Open Terminal Here"): only for agents that may run code. */
const RUN_CODE = { name: "run_code", scope: SANDBOX_SCOPE };
/** The longest one action may take: starting an app waits for its window, long text is typed key by key. */
const ACT_MS = 240_000;
const MAX_WAIT_SECONDS = MAX_WAIT_MS / 1000;

const VERBS: readonly ScreenVerb[] = [
  "open",
  "click",
  "double_click",
  "right_click",
  "hover",
  "focus",
  "fill",
  "type",
  "select",
  "check",
  "uncheck",
  "press",
  "scroll",
  "drag",
  "wait",
  "read",
];

const targetProp = {
  type: "string",
  description:
    "What to act on: its number from the screen (`e7`) or plain words (`the Save button`, `the File menu`, `Documents in the file list`). For something that can't be undone (delete, discard, overwrite), give its number.",
  maxLength: 500,
} as const;

/** One step of `desktop_do`. */
const STEP_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    do: { type: "string", enum: [...VERBS] },
    target: targetProp,
    to: { ...targetProp, description: "`drag`: where to drop it, as a number or in words like `target`." },
    app: {
      type: "string",
      description: "`open`: an app by its name (`Files`, `Terminal`, `Text Editor`).",
      maxLength: 200,
    },
    path: {
      type: "string",
      description: "`open`: a file or folder in your folder (`reports/q3.ods`), opened in its app.",
      maxLength: DESKTOP_LIMITS.path,
    },
    url: { type: "string", description: "Not here: web pages open in your browser (browser_do).", maxLength: 2048 },
    text: {
      type: "string",
      description:
        "`fill`: the field's whole text. `type`: what to type, into `target` or wherever the focus is; a line break presses Enter, which sends in a chat or a form (there, `press` `shift+Enter` between lines). `wait`: wait until this text shows.",
      maxLength: DESKTOP_LIMITS.text,
    },
    value: { type: "string", description: "`select`: the option's visible text.", maxLength: 1000 },
    key: {
      type: "string",
      description: "`press`: key names joined by +: `Enter`, `Escape`, `ctrl+s`, `alt+F4`.",
      maxLength: DESKTOP_LIMITS.key,
    },
    direction: { type: "string", enum: ["up", "down", "left", "right"] },
    pixels: { type: "integer", minimum: 50, maximum: 10_000 },
    until: {
      type: "string",
      description: "`wait`: until this is true on the screen, in words (`the download finished`).",
      maxLength: 500,
    },
    seconds: { type: "integer", minimum: 1, maximum: MAX_WAIT_SECONDS, description: "`wait`: at most this long." },
    find: {
      type: "string",
      description:
        "`read`: what to get from the screen (`the command's output`, `the error message`): only the lines that answer it.",
      maxLength: 500,
    },
    require_control: {
      type: "string",
      minLength: 1,
      maxLength: 200,
      description:
        "With window_title, wait up to about two seconds for one control with this exact name before acting. Ambiguity stops the plan.",
    },
    window_title: {
      type: "string",
      minLength: 1,
      maxLength: 500,
      description:
        "Optional exact active window title required before this step. Read it first. Stops if missing or changed.",
    },
    expect: {
      type: "string",
      description:
        "After this step the screen should show this (`a folder reports in Documents`, `the file is saved`). It is checked; the plan stops there when it isn't true.",
      maxLength: 500,
    },
  },
  required: ["do"],
  additionalProperties: false,
};

/** A step that opens a web address: the browser's work, refused before anything runs. */
const opensWebPage = (s: ScreenStep) =>
  s.do === "open" &&
  !s.app?.trim() &&
  !s.path?.trim() &&
  (s.url !== undefined || /^\s*[a-z][\w+.-]*:\/\//i.test(s.target ?? ""));

/** Without a judge, words can't be matched: only numbers and exact names work. */
const NO_JUDGE: Judge = {
  name: "none",
  ask() {
    return Promise.reject(new Error("name it by its number from desktop_read: this server can't match words"));
  },
};

/** Screen text is untrusted: any app or web page can put words on the screen (window titles included). */
const screenBlock = (text: string) => untrustedBlock("desktop screen", text, MAX_PAGE_TEXT);

/** Said when a plan stopped with the agent's browser on the screen: what is in its window is the browser's. */
const BROWSER_WINDOW = "Your browser's window is on this screen: what is in it is for browser_do, not the desktop.";

/** A failed call as its result, carrying a switch off on the computer for the reply's one-click card. */
const refusedOutput = (error: unknown): ToolOutput => ({
  content: error instanceof Error ? error.message : String(error),
  isError: true,
  ...(error instanceof ToolOffError ? { data: { toolOff: error.toolOff } } : {}),
});

/** Runner refusals → what the agent reads. A step's own failure (a stale element, what covers it) stays as said. */
function explain(error: unknown, machineName: string, windows = false): string {
  if (error instanceof MachineOfflineError || error instanceof MachinePausedError) return error.message;
  if (!(error instanceof MachineRequestError)) return error instanceof Error ? error.message : String(error);
  // A Windows computer's own refusals say what happened and what to do: another agent there, a lock, a hand.
  if (windows && ["desktop_unavailable", "desktop_busy", "user_interrupted"].includes(error.code)) {
    return `On the computer ${machineName}: ${error.message}`;
  }
  switch (error.code) {
    case "not_allowed":
      return `The desktop or commands are turned off on the computer ${machineName}. Whoever connected it turns them on with the button under your reply; tell the people.`;
    case "desktop_unavailable":
      return `Your desktop isn't available on the computer ${machineName}: ${error.message}`;
    case "desktop_busy":
      return `The computer ${machineName} runs as many desktops as its memory allows; try again later, or tell the people.`;
    case "paused":
      return `The owner paused the computer ${machineName}: nothing new can start there until they resume it. Tell the people.`;
    case "user_interrupted":
      return `Paused immediately because physical mouse or keyboard input (or the Notch Stop button) was triggered on ${machineName}. Wait for the owner before resuming.`;
    case "timeout":
      return `The desktop took too long (${error.message}). Look at it again (desktop_read) before going on.`;
    default:
      return error.message;
  }
}

/** Verbs the message's trail tells as another: a hover is pointing, unchecking is checking. */
const TRAIL_AS: Partial<Record<ScreenVerb, ScreenVerb>> = { hover: "click", uncheck: "check" };

/**
 * The steps for the message's trail of the desktop (`desktopTrail`, then `meta.desktop.steps`): each
 * as `desktop_<verb>`, a file opened as `desktop_open_file`, and the app an `open` started in the
 * agent's words; never what was typed or read.
 */
function trailOf(report: PlanReport) {
  return report.steps
    .filter((s) => s.status !== "skipped")
    .map(({ step, status, ran }) => {
      const app = step.do === "open" ? step.app?.trim() : undefined;
      const verb = step.do === "open" && !app && step.path?.trim() ? "open_file" : (TRAIL_AS[step.do] ?? step.do);
      return {
        tool: `desktop_${verb}`,
        ...(app ? { detail: app.slice(0, 100) } : {}),
        ...(status === "failed" && !ran ? { failed: true as const } : {}),
      };
    });
}

/**
 * What a plan started on the computer, in the org's audit log: an app (its desktop entry) or a file
 * in the agent's folder, for whoever watches what agents run.
 */
async function auditOpened(ctx: ToolContext, machineId: string, opened: DesktopAction[]) {
  for (const a of opened) {
    if (a.kind !== "launch" && a.kind !== "open_file") continue;
    await recordAudit(ctx.db, {
      orgId: ctx.orgId,
      actor: { type: "agent", id: ctx.agentId },
      action: a.kind === "launch" ? "desktop.app_opened" : "desktop.file_opened",
      target: { type: "machine", id: machineId },
      details: {
        ...(a.kind === "launch" ? { app: a.app } : { path: a.path }),
        ...(ctx.runId ? { runId: ctx.runId } : {}),
      },
    }).catch(() => {});
  }
}

/**
 * The agent's own desktop as tools (ADR 0062): `desktop_do` (plans on the
 * screen layer, ADR 0054), `desktop_read` and `desktop_screenshot`, under
 * `desktop:use`; `desktop_ask_person` is the handoff's own source. Driving a
 * desktop runs commands as the agent, on any site, so the tools are offered,
 * and allowed on each call, only while the agent may also run code, the
 * organization's code environment is on and its computer serves desktop use
 * with its desktop and commands switches on. Screen text reaches the model only
 * as untrusted content; a dialog in the way is never closed on a guess; a
 * person in control of the screen makes the agent wait.
 */
/**
 * What a card on a person's Windows computer names besides the steps. The computer decides when one is needed and
 * checks it against its screen: here it is only well formed, and on a call that does nothing else.
 */
const CONFIRM_SCHEMA = {
  type: "object",
  description:
    "Only on a Windows computer, and only as its refusal told you: the press that needs a confirmation of its own (delete, record, send, close a period, import…), with that one step alone in `steps`. The owner's card names this program and button, and the computer presses nothing else.",
  properties: {
    what: { type: "string", enum: ["button", "unknown_button", "unknown_field"] },
    program: { type: "string", minLength: 1, maxLength: 100 },
    button: { type: "string", minLength: 1, maxLength: 100 },
  },
  required: ["what", "program"],
  additionalProperties: false,
} as const;

function confirmOf(value: unknown): DesktopConfirm | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  const program = typeof v.program === "string" ? v.program.trim() : "";
  const button = typeof v.button === "string" ? v.button.trim() : "";
  if (!program) return null;
  if (v.what === "button") return button ? { what: "button", program, button } : null;
  if (v.what === "unknown_button" || v.what === "unknown_field") return { what: v.what, program };
  return null;
}

function confirmRefusal(input: Record<string, unknown>): string | null {
  const confirm = confirmOf(input.confirm);
  if (!confirm)
    return "`confirm` is exactly what the computer's refusal said: `what`, `program` and, for a button, `button`.";
  if (confirm.what !== "unknown_field" && (!Array.isArray(input.steps) || input.steps.length !== 1)) {
    return "A press that needs its own confirmation goes alone: one step in `steps`.";
  }
  return null;
}

/** The card's words where an app has none of its own (`approval.titles.desktop_*`). */
function describeCall(input: Record<string, unknown>) {
  const c = confirmOf(input.confirm);
  const detail = canonicalJson(input);
  if (!c) return { title: "desktop_do", detail };
  if (c.what === "button") return { title: `Press "${c.button}" in ${c.program}`, detail };
  return {
    title:
      c.what === "unknown_button"
        ? `Press a button that can't be identified in ${c.program}`
        : `Type in ${c.program}: it can't be told whether the field is a password's`,
    detail,
  };
}

export function createDesktopToolSource(deps: DesktopToolDeps): ToolSource {
  const hub = deps.machines?.hub;
  const judge = deps.judge ?? NO_JUDGE;
  const targets = deps.targets ?? createTargetCache();
  const now = deps.now ?? Date.now;
  /** The screen each agent last saw: what changes are counted from, and the first target found on. */
  const seen = createLookMemory(now);
  const seenKey = async (ctx: ToolContext, remoteMachineId?: string) => {
    const base = await screenKey(ctx);
    return remoteMachineId ? `${base}:${remoteMachineId}` : base;
  };

  const screens = { windowsScreen: deps.windowsScreen === true };
  type Computer = { kind?: string; os: string | null };
  /** A person's own computer, whose screen is its owner's alone. */
  const isPersonal = (c: Computer) => (c.kind === "connected" && c.os === "darwin") || isWindowsScreen(c, screens);
  const ownerOnly = (c?: Computer) =>
    `Screen control on a connected ${c?.os === "windows" ? "Windows computer" : "Mac"} is strictly restricted to its owner, never other workspace members or routines.`;
  const statusOf = (ctx: ToolContext, machineId: string) => machineDesktopUseStatus(hub, ctx.orgId, machineId, screens);
  const ownStatus = (ctx: ToolContext) => agentDesktopUseStatus(ctx.db, hub, ctx.orgId, ctx.agentId, screens);

  /** Interactive person behind this call (null for routines or background triggers). */
  async function interactivePerson(ctx: ToolContext): Promise<string | null> {
    return personBehindCall({
      db: ctx.db,
      orgId: ctx.orgId,
      runId: ctx.runId,
      triggerMessageId: ctx.triggerMessageId,
    }).catch(() => null);
  }

  /** The interactive requester's own Macs (and Windows computers) that currently serve their screen. */
  async function ownedComputers(ctx: ToolContext): Promise<DeviceComputer[]> {
    if (!hub) return [];
    const person = await interactivePerson(ctx);
    if (!person) return [];
    const { computers } = await workspaceDevices(ctx.db, ctx.orgId);
    const out: DeviceComputer[] = [];
    for (const c of computers) {
      if (!isPersonal(c)) continue;
      if (c.pairedByUserId !== person) continue;
      const st = await statusOf(ctx, c.id);
      if (st.available) out.push(c);
    }
    return out;
  }

  /**
   * The computer named in `computer`, once the call may use it: a person's own (a Mac, a Windows
   * computer) is its owner's alone; any other goes
   * by its own rule of who uses it (`checkDeviceUse`), as the browser's, the code's and the Mac's tools do.
   */
  async function resolveTarget(
    ctx: ToolContext,
    computer: string,
  ): Promise<{ ok: true; computer: DeviceComputer; requester: string | null } | { ok: false; text: string }> {
    const { computers } = await workspaceDevices(ctx.db, ctx.orgId);
    const picked = pickDevice(computers, computer, "computer");
    if (!picked.ok) return { ok: false, text: picked.message };
    const comp = picked.item;
    if (isPersonal(comp)) {
      const person = await interactivePerson(ctx);
      if (!person || !comp.pairedByUserId || comp.pairedByUserId !== person) {
        return { ok: false, text: ownerOnly(comp) };
      }
      return { ok: true, computer: comp, requester: person };
    }
    const allowed = await checkDeviceUse(
      { db: ctx.db, ...(deps.pubsub ? { pubsub: deps.pubsub } : {}) },
      ctx,
      { kind: "computer", computer: comp },
      "Use the desktop on this computer",
    );
    if (!allowed.ok) return { ok: false, text: allowed.message };
    return { ok: true, computer: comp, requester: allowed.requester };
  }

  /** Resolves a person's own computer by machineId and verifies owner-only access. */
  async function verifyOwner(
    ctx: ToolContext,
    machineId: string,
  ): Promise<{ ok: true; ownerUserId: string; name: string } | { ok: false; text: string }> {
    const { computers } = await workspaceDevices(ctx.db, ctx.orgId);
    const comp = computers.find((c) => c.id === machineId);
    if (!comp?.pairedByUserId) return { ok: false, text: ownerOnly(comp) };
    const person = await interactivePerson(ctx);
    if (!person || comp.pairedByUserId !== person) return { ok: false, text: ownerOnly(comp) };
    return { ok: true, ownerUserId: comp.pairedByUserId, name: comp.name };
  }

  /** Whether this agent may drive its desktop now, and whether driving it asks a person first, as code does. */
  async function gateOf(
    ctx: ToolContext,
    granted?: Set<string>,
    run?: ListedFor,
  ): Promise<{ refused: string } | { approvals: boolean }> {
    const keys = granted ?? (await grantedScopeKeys(ctx.db, ctx.orgId, ctx.agentId));
    if (!isAllowed(toolAccess(keys, RUN_CODE))) {
      return {
        refused:
          "Using your desktop runs commands on your computer, and you may not run code. An admin or your owner can give you Run code; say so.",
      };
    }
    const settings = await (run?.sandbox?.() ?? getSandboxSettings(ctx.db, ctx.orgId));
    if (!settings.enabled) {
      return {
        refused:
          "Using your desktop runs commands on your computer, and running code is turned off for this organization. Tell the people.",
      };
    }
    return { approvals: settings.requireApproval };
  }

  const { approvals } = schema;
  const DESKTOP_TOOLS = ["desktop_do", "desktop_read", "desktop_screenshot"];

  /**
   * Whether its owner already approved this run on the Windows computer `machineId`: one yes lets the run look again
   * (never act), so the next task asks again. A yes to another computer's screen isn't one to this.
   */
  async function lookAllowed(ctx: ToolContext, machineId: string, ownerUserId: string): Promise<boolean> {
    if (!ctx.runId) return false;
    const rows = await ctx.db
      .select({ params: approvals.params })
      .from(approvals)
      .where(
        and(
          eq(approvals.orgId, ctx.orgId),
          eq(approvals.runId, ctx.runId),
          eq(approvals.agentId, ctx.agentId),
          eq(approvals.status, "approved"),
          eq(approvals.decidedByUserId, ownerUserId),
          inArray(approvals.tool, DESKTOP_TOOLS),
        ),
      );
    if (rows.length === 0) return false;
    const { computers } = await workspaceDevices(ctx.db, ctx.orgId);
    for (const { params } of rows) {
      const asked = strArg(params.computer);
      const picked = asked ? pickDevice(computers, asked, "computer") : null;
      const own = asked ? null : await ownStatus(ctx);
      if ((picked?.ok ? picked.item.id : own?.machineId) === machineId) return true;
    }
    return false;
  }

  /** The agent's desktop for this call (its computer and agent bound), or why it can't be used. */
  async function linkFor(
    ctx: ToolContext,
    computer: string | undefined,
    use: "act" | "look",
    confirm?: DesktopConfirm,
  ): Promise<
    | {
        ok: true;
        link: DesktopLink;
        machineId: string;
        remoteMachineId?: string;
        windows: boolean;
        write(path: string, base64: string): Promise<unknown>;
      }
    | { ok: false; text: string }
  > {
    const gate = await gateOf(ctx);
    if ("refused" in gate) return { ok: false, text: gate.refused };
    if (!hub) return { ok: false, text: "Connected computers are not available on this server." };
    const asked = computer?.trim() ?? "";
    let status: Awaited<ReturnType<typeof machineDesktopUseStatus>>;
    let remoteMachineId: string | undefined;
    let named: { computer: DeviceComputer; requester: string | null } | undefined;
    if (asked) {
      const target = await resolveTarget(ctx, asked);
      if (!target.ok) return target;
      status = await statusOf(ctx, target.computer.id);
      remoteMachineId = target.computer.id;
      named = target;
    } else {
      status = await ownStatus(ctx);
    }
    if (!status.available) return { ok: false, text: desktopUseUnavailableText(status) };
    const windows = isWindowsScreen(status, screens);
    if (isPersonal(status)) {
      const owned = await verifyOwner(ctx, status.machineId);
      if (!owned.ok) return owned;
      // The card is the gateway's; whatever way a call came by, none reaches a person's Windows without one.
      const yes = ctx.approved === true && ctx.approvedBy === owned.ownerUserId;
      if (windows && !yes && (use === "act" || !(await lookAllowed(ctx, status.machineId, owned.ownerUserId)))) {
        return { ok: false, text: "Nothing was done: the owner of this Windows computer has to approve this first." };
      }
    }
    const caller = hub;
    const { machineId, machineName } = status;
    // The right hand's desktop is the seat's its run works in, a person's own or the shared one (ADR 0175).
    let agent: AgentScope;
    try {
      agent = await machineScope(caller, ctx, machineId);
    } catch (error) {
      if (error instanceof SandboxUnavailableError) return { ok: false, text: error.message };
      throw error;
    }
    if (named) {
      await noteDeviceInUse(
        { db: ctx.db, ...(deps.pubsub ? { pubsub: deps.pubsub } : {}) },
        ctx,
        { kind: "computer", computer: named.computer },
        named.requester,
        "Desktop",
      );
    }
    const options = { signal: ctx.signal };
    // Which call this is, and that its owner approved it: the computer stops one call and takes the next approved one.
    const grant = windows
      ? {
          grant: {
            id: ctx.toolUseId ?? crypto.randomUUID(),
            approved: ctx.approved === true,
            ...(confirm ? { confirm } : {}),
          },
        }
      : {};
    // A computer just gone or asleep in standby is waited for, as the browser's and the sandbox's calls do (ADR 0161).
    const told = async <T>(call: () => Promise<T>) => {
      try {
        return await callWhenBack(caller, machineId, call, ctx.signal);
      } catch (error) {
        if (error instanceof MachineRequestError && error.code === "not_allowed")
          throw new ToolOffError(
            explain(error, machineName, windows),
            { machineId, tool: "desktop" },
            { cause: error },
          );
        throw new Error(explain(error, machineName, windows));
      }
    };
    return {
      ok: true,
      machineId,
      windows,
      ...(remoteMachineId ? { remoteMachineId } : {}),
      link: {
        look: () =>
          told(() => caller.call<"desktop.look">(machineId, { op: "desktop.look", agent, ...grant }, options)),
        act: (action, settle) =>
          told(() =>
            caller.call<"desktop.act">(
              machineId,
              { op: "desktop.act", agent, action, settle, ...grant },
              { ...options, timeoutMs: ACT_MS },
            ),
          ),
        capture: (region) =>
          told(() =>
            caller.call<"desktop.capture">(
              machineId,
              { op: "desktop.capture", agent, ...(region ? { region } : {}), ...grant },
              options,
            ),
          ),
        apps: async () =>
          (await told(() => caller.call<"desktop.apps">(machineId, { op: "desktop.apps", agent, ...grant }, options)))
            .apps,
      },
      write: (path, base64) =>
        told(() => caller.call<"write">(machineId, { op: "write", agent, path, base64 }, options)),
    };
  }

  /** Runs steps on the agent's desktop (`runPlan`) and answers with the report and the screen at the end. */
  async function plan(
    ctx: ToolContext,
    steps: ScreenStep[],
    computer?: string,
    confirm?: DesktopConfirm,
  ): Promise<ToolOutput> {
    const linked = await linkFor(ctx, computer, "act", confirm);
    if (!linked.ok) return { content: linked.text, isError: true };
    const key = await seenKey(ctx, linked.remoteMachineId);
    let paused: ToolOutput | null = null;
    // A take over that begins and ends within one step leaves no open handoff to see: it is checked too.
    const started = new Date();
    let handedBack = false;
    const acted: DesktopAction[] = [];
    const report = await runPlan(
      {
        judge,
        orgId: ctx.orgId,
        agentId: ctx.agentId,
        runId: ctx.runId,
        surface: desktopSurface({
          link: linked.link,
          signal: ctx.signal,
          onLook: (o) => seen.remember(key, o),
          onAct: (a) => acted.push(a),
        }),
        cache: targets,
        scope: key,
        signal: ctx.signal,
        // A person taking the desktop stops the plan at the next step; the run waits on them.
        hold: async () => {
          const wait = await waitIfPersonInControl(ctx.db, ctx, deps.pubsub, "desktop");
          if (wait) {
            paused = wait;
            return "a person took over the desktop";
          }
          if (await handedBackSince(ctx.db, ctx, started, "desktop")) {
            handedBack = true;
            return "a person had the desktop meanwhile and changed it: read it (desktop_read) before acting again";
          }
          return null;
        },
        last: seen.within(key, FRESH_LOOK_MS),
        before: seen.within(key, KNOWN_LOOK_MS),
        // A person's Windows screen isn't shown to the judge as a picture: only its text is searched.
        vision: !linked.windows && deps.vision?.(ctx.orgId) === true,
        // What covers a target on a desktop is usually a real dialog ("Save changes?"): never closed on a guess.
        dismiss: false,
        now,
      },
      steps,
    );
    await auditOpened(ctx, linked.machineId, acted);
    // The agent has seen the screen (the report shows it); not when a person changed it meanwhile.
    if (!handedBack && report.after) await markPageRead(ctx.db, ctx, "desktop");
    const f = formatPlanReport(report);
    const steer =
      report.stopped && report.after?.lines.some((l) => l.includes(DESKTOP_AGENT_BROWSER)) ? `\n${BROWSER_WINDOW}` : "";
    const content = `${f.summary}${steer}${f.screen ? `\n${screenBlock(f.screen)}` : ""}`;
    const data: Record<string, unknown> = {
      desktopTrail: trailOf(report),
      timing: { ms: report.ms, steps: report.steps.map((s) => s.ms) },
    };
    const waiting = paused as ToolOutput | null;
    if (waiting) {
      return {
        content: `${content}\n${waiting.content}`,
        ...(waiting.isError ? { isError: true } : {}),
        data: { ...data, ...(waiting.data ?? {}) },
      };
    }
    // A step that ran and only failed its check was done: not an error (it must not be done again).
    const nothingDone = report.steps.every((s) => s.status !== "done" && !s.ran);
    return { content, ...(f.failed && nothingDone ? { isError: true } : {}), data };
  }

  /** A desktop tool: a person in control of the screen, or asked to take it, makes the agent wait first. */
  const tool = (
    name: "desktop_do" | "desktop_read" | "desktop_screenshot",
    description: string,
    inputSchema: JsonSchema,
    execute: (input: Record<string, unknown>, ctx: ToolContext) => Promise<ToolOutput>,
  ): ToolDefinition => ({
    name,
    description,
    inputSchema,
    scope: DESKTOP_SCOPE,
    needs: RUN_CODE,
    readsOutside: true,
    execute: async (input, ctx) =>
      (await waitIfPersonInControl(ctx.db, ctx, deps.pubsub, "desktop")) ?? execute(input, ctx),
  });

  const changes =
    "Each step waits for the screen to settle, and the answer says what changed on it (or, in another app or dialog, what you can act on there), so you rarely need to read the screen again.";

  const computerProp = {
    type: "string",
    description: deps.windowsScreen
      ? "Name or id of the person's connected Mac or Windows computer (to use its own screen instead of the workspace desktop). Its owner alone: they approve every desktop_do there and, on Windows, the first look of each task. ContoBot, web browsers, terminals, File Explorer, Windows' own tools and settings and programs opened as administrator are never used there, and nothing is typed in a password's or a code's field: the person does that. When the person touches the mouse or the keyboard you stop."
      : "Name or id of your connected Mac (when acting on your own Mac's screen instead of the workspace desktop). Restricted strictly to the Mac's owner.",
    maxLength: 200,
  } as const;

  const strArg = (v: unknown) => (typeof v === "string" ? v.trim() : "");

  const notWindows = {
    ok: false as const,
    message: "`confirm` is only for a connected Windows computer, and only when it asked for it: leave it out.",
  };

  /** Whether the call may use its computer, checked before the gateway creates any approval card. */
  async function checkAccess(input: Record<string, unknown>, ctx: ToolContext) {
    const asked = strArg(input.computer);
    if (input.confirm !== undefined) {
      const message = confirmRefusal(input);
      if (message) return { ok: false as const, message };
    }
    if (asked) {
      const target = await resolveTarget(ctx, asked);
      if (!target.ok) return { ok: false as const, message: target.text };
      if (input.confirm !== undefined && !isWindowsScreen(target.computer, screens)) return notWindows;
      return { ok: true as const };
    }
    const own = await ownStatus(ctx);
    if (input.confirm !== undefined && !(own.available && isWindowsScreen(own, screens))) return notWindows;
    if (own.available && isPersonal(own)) {
      const owned = await verifyOwner(ctx, own.machineId);
      if (!owned.ok) return { ok: false as const, message: owned.text };
    }
    return { ok: true as const };
  }

  /** Its owner alone approves a call on a person's own computer. */
  async function ownerApprovers(input: Record<string, unknown>, ctx: ToolContext, requestedBy: string | null) {
    const asked = strArg(input.computer);
    let computer: { ownerUserId: string; name: string } | null = null;
    if (asked) {
      const target = await resolveTarget(ctx, asked);
      if (!target.ok) return { ok: false as const, message: target.text };
      if (isPersonal(target.computer)) {
        if (!target.computer.pairedByUserId) return { ok: false as const, message: ownerOnly(target.computer) };
        computer = { ownerUserId: target.computer.pairedByUserId, name: target.computer.name };
      }
    } else {
      const own = await ownStatus(ctx);
      if (own.available && isPersonal(own)) {
        const owned = await verifyOwner(ctx, own.machineId);
        if (!owned.ok) return { ok: false as const, message: owned.text };
        computer = { ownerUserId: owned.ownerUserId, name: owned.name };
      }
    }
    if (!computer) return { ok: true as const, approvers: null };
    return {
      ok: true as const,
      approvers: {
        userIds: [computer.ownerUserId],
        label: computer.name,
        requestedBy,
        requesterDecides: true,
        required: true,
        personal: true,
      },
    };
  }

  const definitions: ToolDefinition[] = [
    tool(
      "desktop_do",
      `${DESKTOP_TOOL_INFO.desktop_do.description} For apps with no API or web version (native apps, file and system dialogs, a terminal window); web pages go to browser_do, and commands to run_code. Write the whole task as \`steps\` in one call, from the \`open\` (an app by its name, or a file) to the last click, the way you'd do it by hand: name each target in words (\`the File menu\`, \`Save\`) or by its number, and it is found on the screen as it is at that step. Give \`expect\` on steps whose result matters: it's checked, and the plan stops at the first step that fails or doesn't show it, saying why and what's on the screen then. A dialog in the way is never closed for you: the plan stops and names it, and you decide. ${changes}`,
      {
        type: "object",
        properties: {
          steps: { type: "array", minItems: 1, maxItems: MAX_PLAN_STEPS, items: STEP_SCHEMA },
          computer: computerProp,
          ...(deps.windowsScreen ? { confirm: CONFIRM_SCHEMA } : {}),
        },
        required: ["steps"],
        additionalProperties: false,
      },
      async (input, ctx) => {
        const raw = Array.isArray(input.steps) ? input.steps : [];
        const steps = raw.map((s) => screenStepOf(s, VERBS));
        if (steps.length === 0 || steps.some((s) => s === null)) {
          return { content: "Give `steps`, each with a known `do`.", isError: true };
        }
        const valid = steps as ScreenStep[];
        if (valid.some(opensWebPage)) return { content: `Nothing was done: ${BROWSER_HINT}.`, isError: true };
        if (actsBeforeOpening(valid)) {
          const stale = await requirePageRead(ctx.db, ctx, "desktop");
          if (stale) return stale;
        }
        return plan(ctx, valid, strArg(input.computer) || undefined, confirmOf(input.confirm) ?? undefined);
      },
    ),
    tool(
      "desktop_read",
      `${DESKTOP_TOOL_INFO.desktop_read.description} The windows in front, their menus, buttons and fields, and the text of terminals and fields; windows behind are one line each. Act on an element by its number (\`e7\`) or name it in words. To get one thing (a command's output, a status, an error), say it in \`find\`: you get just the lines that answer it.`,
      {
        type: "object",
        properties: {
          find: {
            type: "string",
            description: "What you're looking for (`the last command's output`, `whether the export finished`).",
            maxLength: 500,
          },
          computer: computerProp,
        },
        additionalProperties: false,
      },
      async (input, ctx) => {
        const linked = await linkFor(ctx, strArg(input.computer) || undefined, "look");
        if (!linked.ok) return { content: linked.text, isError: true };
        let look: DesktopLookReply;
        try {
          look = await linked.link.look();
        } catch (error) {
          return refusedOutput(error);
        }
        const screen = observationOf(look);
        seen.remember(await seenKey(ctx, linked.remoteMachineId), screen);
        await markPageRead(ctx.db, ctx, "desktop");
        const question = typeof input.find === "string" ? input.find.trim() : "";
        if (question && deps.judge) {
          const found = await findInPage({
            judge,
            orgId: ctx.orgId,
            agentId: ctx.agentId,
            runId: ctx.runId,
            question,
            observation: screen,
          }).catch(() => null);
          const part = found?.searched
            ? ` (searched ${found.searched.lines} of the screen's ${found.searched.of} lines)`
            : "";
          if (found && found.answered !== "no") {
            const partly = found.answered === "partly" ? " (it may only partly answer it)" : "";
            return { content: `Where the screen answers "${question}"${partly}${part}:\n${screenBlock(found.text)}` };
          }
          if (found) {
            return {
              content: `Nothing on the screen answers "${question}"${part}. Read the whole screen (no \`find\`) to look yourself, or open where it would be.`,
            };
          }
        }
        const head = `Now in ${look.address}${look.title ? ` — ${look.title}` : ""}`;
        return { content: screenBlock(`${head}\n${look.snapshot.trim() || "(nothing on the screen)"}`) };
      },
    ),
    tool(
      "desktop_screenshot",
      `${DESKTOP_TOOL_INFO.desktop_screenshot.description} A JPEG of the whole screen, for how something looks or to show it to people; to know what the screen says, desktop_read is faster and exact. When people want to see it (a screenshot here, in the chat), give \`share\`: in the same call it goes to the Drive and shows in this conversation with your reply.`,
      {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "Where in your folder (a .jpg; default `screenshots/<time>.jpg`).",
            maxLength: 1000,
          },
          share: SHARE_INPUT,
          computer: computerProp,
        },
        additionalProperties: false,
      },
      async (input, ctx) => {
        const given = typeof input.path === "string" ? input.path : "";
        const chosen = given
          ? agentFolderPath(given)
          : `screenshots/${new Date().toISOString().replace(/[:.]/g, "-")}.jpg`;
        if (!chosen) return { content: "Give a path inside your own folder (relative, without `..`).", isError: true };
        // The image is a JPEG, whatever the name asked for.
        const path = /\.jpe?g$/i.test(chosen) ? chosen : `${chosen.replace(/\.[^./]*$/, "")}.jpg`;
        const linked = await linkFor(ctx, strArg(input.computer) || undefined, "look");
        if (!linked.ok) return { content: linked.text, isError: true };
        try {
          const shot = await linked.link.capture();
          await linked.write(path, shot.data);
          const saved = {
            content: `Saved ${path} in your folder: the whole screen as a JPEG (${shot.width}×${shot.height}). ${
              // A computer brain (Claude Code, Codex) sees pictures with its own Read; read_file gives text only.
              ctx.bridge
                ? "Open it with your own Read tool to look at it."
                : "You can't see pictures from here: desktop_read tells what the screen says."
            }`,
            data: { path },
          };
          if (input.share !== true) return { ...saved, content: `${saved.content} ${SHARE_HINT}` };
          return shareSavedFile(deps, ctx, linked.machineId, path, saved);
        } catch (error) {
          return refusedOutput(error);
        }
      },
    ),
  ];

  return {
    name: "desktop",
    loadPart: "computer",
    async tools(ctx, run) {
      if (!hub) return [];
      // Most agents have no desktop: the cached grants decide before any lookup. Without them (its own, or
      // Run code's) the gateway keeps these from the agent, and `find_tools` names them as not allowed yet.
      const granted = await grantedScopeKeys(ctx.db, ctx.orgId, ctx.agentId);
      if (!definitions.some((t) => isAllowed(accessWithNeeds(granted, t).state))) return definitions;
      const gate = await gateOf(ctx, granted, run);
      if ("refused" in gate) return [];
      const own = await ownStatus(ctx);
      const owned = await ownedComputers(ctx);
      const ownIsPersonal = own.available && isPersonal(own);
      if (!own.available && owned.length === 0) return [];
      if (ownIsPersonal && !(await verifyOwner(ctx, own.machineId)).ok && owned.length === 0) return [];
      const hasPersonal = ownIsPersonal || owned.length > 0;
      const alwaysApprove = ownIsPersonal || (!own.available && owned.length > 0);
      // A person's screen is asked for on every call: only a card of the agent's own desktop is kept, by the tool.
      const onPersonal = (input: Record<string, unknown>) =>
        alwaysApprove || pickDevice(owned, strArg(input.computer), "computer").ok;
      const windows = owned.filter((c) => isWindowsScreen(c, screens));
      const ownIsWindows = own.available && isWindowsScreen(own, screens);
      const onWindows = (input: Record<string, unknown>) => {
        const asked = strArg(input.computer);
        return asked ? pickDevice(windows, asked, "computer").ok : ownIsWindows;
      };
      const hasWindows = ownIsWindows || windows.length > 0;
      const rememberTarget = (input: Record<string, unknown>) => (onPersonal(input) ? null : undefined);
      return definitions.map((t) => {
        const withCheck: ToolDefinition = { ...t, checkCall: checkAccess };
        if (t.name !== "desktop_do") {
          if (!hasWindows) return withCheck;
          return {
            ...withCheck,
            sensitive: true,
            asksNobody: (input) => !onWindows(input),
            asksAlways: onWindows,
            rememberTarget,
            approvers: ownerApprovers,
            standingRule: async (input, call) => {
              const target = strArg(input.computer);
              const at = target ? pickDevice(windows, target, "computer") : null;
              const machineId = at ? (at.ok ? at.item.id : null) : own.machineId;
              const owner = machineId ? await verifyOwner(call, machineId) : null;
              if (!machineId || !owner?.ok || !(await lookAllowed(call, machineId, owner.ownerUserId))) return null;
              return "its owner already let this task look at this computer's screen";
            },
          };
        }
        if (!gate.approvals && !hasPersonal) return withCheck;
        return {
          ...withCheck,
          describe: describeCall,
          sensitive: true,
          ...(hasPersonal && !alwaysApprove && !gate.approvals
            ? { asksNobody: (input: Record<string, unknown>) => !strArg(input.computer) }
            : {}),
          ...(hasPersonal ? { rememberTarget, approvers: ownerApprovers } : {}),
          ...(hasWindows ? { asksAlways: onWindows } : {}),
        };
      });
    },
  };
}
