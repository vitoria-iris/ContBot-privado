import {
  CLI_INSTALL_CAUSES,
  CLI_INSTALL_PROTOCOL,
  CLI_INSTALL_STATES,
  type CliInstall,
  cliInstallCause,
  cliInstallsOn,
  type InstallableCli,
  isInstallableCli,
  parseExecutors,
} from "@contobot/adapters";
import type { Database } from "@contobot/db";
import { recordAudit } from "./audit";
import { actingFor } from "./audit-chain";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "./errors";
import { type AccessDeps, cliRequestKey, storeMachineExecutors } from "./machine-access";
import { type MachineCaller, MachineRequestError, requireAwakeForPerson } from "./machine-hub";
import { assertNotPaused, getMachine, MachineOfflineError, type MachineRow } from "./machines";
import { type NotificationDeps, notify } from "./notifications";
import { requirePermission } from "./organizations";

type Deps = AccessDeps & { hub: Pick<MachineCaller, "call" | "status"> };

/** The computer, refused where nobody installs from here: the workspace's own (ours installs by itself) and old apps. */
async function installable(db: Database, actorId: string, orgId: string, machineId: string): Promise<MachineRow> {
  await requirePermission(db, actorId, orgId, "read");
  const machine = await getMachine(db, orgId, machineId);
  if (!machine) throw new NotFoundError("Computer not found", "machine.not_found");
  if (machine.kind === "managed") {
    throw new ForbiddenError(
      "This is the workspace's own computer: it installs its programs itself",
      "machine.managed_access",
    );
  }
  if (machine.protocol < CLI_INSTALL_PROTOCOL) {
    throw new ValidationError(
      "This computer's app is too old to install or look for programs from here. Update the app on it.",
      "machine.cli_outdated",
      { name: machine.name },
    );
  }
  return machine;
}

/**
 * `POST …/machines/{machineId}/clis/check` ("Já instalei, verificar de novo"): the computer reads its PATH again and
 * looks for its coding CLIs now. Anyone who may read the workspace: it changes nothing but what we know. What it finds
 * is stored at once (the runner's `executors.changed` may come later or, with nothing new, never).
 */
export async function checkMachineClis(deps: Deps, actorId: string, orgId: string, machineId: string) {
  const machine = await installable(deps.db, actorId, orgId, machineId);
  const executors = await lookForClis(deps, machine);
  return { found: Object.keys(executors).filter((k) => k !== "broken") };
}

async function lookForClis(deps: Deps, machine: MachineRow) {
  await requireAwakeForPerson(deps.hub, machine);
  const reply: { executors?: unknown } = await deps.hub.call(machine.id, { op: "clis.check" });
  // Checked like `hello.executors`: the row's other fields (`mode`, `ownUsage`…) are never the runner's to set here.
  if (!reply?.executors || typeof reply.executors !== "object" || Array.isArray(reply.executors))
    throw new ValidationError("The computer could not check its programs", "machine.cli_outdated", {
      name: machine.name,
    });
  const executors = parseExecutors(reply.executors as Record<string, unknown>);
  await storeMachineExecutors(deps, machine.id, executors);
  return executors;
}

/** The runner's answer, checked: it comes from the person's computer. */
function installOf(r: { install?: unknown } | undefined, tool: InstallableCli): CliInstall | null {
  const f = r?.install as Record<string, unknown> | null | undefined;
  if (!f || typeof f !== "object") return null;
  const state = CLI_INSTALL_STATES.find((s) => s === f.state) ?? "failed";
  const cause =
    CLI_INSTALL_CAUSES.find((c) => c === f.cause) ?? cliInstallCause(typeof f.message === "string" ? f.message : "");
  return {
    tool: isInstallableCli(f.tool) ? f.tool : tool,
    state,
    ...(state === "failed" ? { cause } : {}),
  };
}

/**
 * `POST`, `GET` and `DELETE …/machines/{machineId}/cli-install`: install a coding CLI on the computer through its
 * vendor's installer, run as the person there, see where it stands, or stop it. Only the person who connected it, the
 * rule that turns its programs on (`allowMachineTool`): an admin asks them (`askMachineCliInstall`). Offline: to start,
 * `MachineOfflineError`; to ask about, none.
 */
export async function machineCliInstall(
  deps: Deps,
  actorId: string,
  orgId: string,
  machineId: string,
  action: "start" | "status" | "cancel",
  tool: InstallableCli,
): Promise<{ install: CliInstall | null }> {
  const machine = await installable(deps.db, actorId, orgId, machineId);
  if (machine.pairedByUserId !== actorId) {
    throw new ForbiddenError(
      "Only the person who connected this computer can install programs on it",
      "machine.not_owner",
      {
        ownerId: machine.pairedByUserId ?? null,
      },
    );
  }
  const system = machine.executors?.mode === "system";
  if (!cliInstallsOn({ protocol: machine.protocol, os: machine.os, system }).includes(tool)) {
    // Nothing of it can be under way there; starting it needs a newer app (or has no installer on that system).
    if (action !== "start") return { install: null };
    throw new ValidationError(
      "This computer can't install this program from here. Update the app on it, or install it there by hand.",
      "machine.cli_outdated",
      { name: machine.name },
    );
  }
  if (action === "start") {
    await assertNotPaused(deps.db, machine);
    if (!machine.execAllowed && !machine.access?.tools)
      return { install: { tool, state: "failed", cause: "permission" } };
    // The page may have been open while the person installed it elsewhere. Ask the target itself before any write.
    const executors = await lookForClis(deps, machine);
    if (executors[tool]) return { install: { tool, state: "done" } };
    if (executors.broken?.[tool] !== undefined)
      return {
        install: {
          tool,
          state: "failed",
          cause: executors.broken[tool] === "git_missing" ? "git_missing" : "still_missing",
        },
      };
  }
  let reply: { install?: unknown };
  try {
    reply = await deps.hub.call(machine.id, { op: "cli.install", action, tool });
  } catch (error) {
    if (action !== "start" && (error instanceof MachineRequestError || error instanceof MachineOfflineError))
      return { install: null };
    throw error;
  }
  if (action === "start") {
    await recordAudit(deps.db, {
      orgId,
      ...actingFor(actorId),
      action: "machine.cli_install",
      target: { type: "machine", id: machine.id },
      details: { tool },
    });
  }
  return { install: installOf(reply, tool) };
}

/**
 * `POST …/machines/{machineId}/cli-install/ask`: someone else needs a program installed on a person's computer ("Pedir
 * ao Rui"). Its owner gets one inbox row per computer and program (`device.cli_request`) with the install button;
 * done once the program is found there (`storeMachineExecutors`). Refused to the owner themselves (they install it).
 */
export async function askMachineCliInstall(
  deps: AccessDeps & Pick<NotificationDeps, "now">,
  actorId: string,
  orgId: string,
  machineId: string,
  tool: InstallableCli,
): Promise<{ ownerId: string }> {
  await requirePermission(deps.db, actorId, orgId, "read");
  const machine = await getMachine(deps.db, orgId, machineId);
  if (!machine) throw new NotFoundError("Computer not found", "machine.not_found");
  const ownerId = machine.pairedByUserId;
  if (machine.kind === "managed" || !ownerId) {
    throw new ForbiddenError("This computer's programs stay as they are", "machine.managed_access");
  }
  if (ownerId === actorId) throw new ConflictError("It's your computer: install it yourself", "machine.ask_self");
  await notify(deps, {
    orgId,
    userIds: [ownerId],
    kind: "device.cli_request",
    groupKey: cliRequestKey(machine.id, tool),
    waiting: true,
    actor: { type: "user", id: actorId },
    source: { machineId: machine.id, label: machine.name },
    latest: { reason: tool },
  });
  await recordAudit(deps.db, {
    orgId,
    ...actingFor(actorId),
    action: "machine.cli_ask",
    target: { type: "machine", id: machine.id },
    details: { tool },
  });
  return { ownerId };
}
