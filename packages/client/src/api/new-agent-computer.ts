import { useState } from "react";
import { NO_COMPUTER, newAgentComputers, setupView } from "../lib/computer";
import { can } from "../lib/permissions";
import { useComputerSetup, useMachines } from "./feature-queries";
import type { Edition, Machine, OrgSummary } from "./types";

/**
 * The computer a new agent works on (docs/adr/doug-0228-new-agent-computer.md): chosen before it is made, everywhere
 * agents are made. A single one is already chosen, and shown; with several nothing is until the person says which, but
 * for `preferred` (the computer of the plan they start from). `value` is a computer's id or `NO_COMPUTER`, the
 * workspace's own still on its way.
 */
export function useNewAgentComputer({
  org,
  meId,
  edition,
  preferred,
  kept,
  pollMs = false,
  enabled = true,
}: {
  org: OrgSummary | null;
  meId: string | null;
  edition: Edition | null;
  preferred?: string | null | undefined;
  /** What was chosen before the page was left and came back. */
  kept?: string | null | undefined;
  /** Where no socket says a computer was connected meanwhile. */
  pollMs?: number | false;
  enabled?: boolean;
}) {
  const on = enabled && org !== null;
  const machines = useMachines(org?.id ?? "", on, pollMs);
  const setup = useComputerSetup(org?.id ?? "", on, pollMs);
  const [picked, pick] = useState<string | null>(kept ?? null);
  const options = newAgentComputers({
    meId,
    managesAgents: can(org, "manage_agents"),
    administrator: can(org, "administrator"),
    edition,
    machines: machines.data ?? [],
    setup: setupView(setup.data, setup.dataUpdatedAt),
  }).map(({ machine }) => ({ value: machine?.id ?? NO_COMPUTER, machine }));
  // The workspace's own on its way may be the only one there is: nothing is said before it is known.
  const loading = !machines.data ? !machines.isError : setup.isPending && on;
  const has = (value: string | null | undefined) => value != null && options.some((o) => o.value === value);
  const only = options.length === 1 ? options[0]?.value : undefined;
  const value = loading ? null : has(picked) ? picked : (only ?? (has(preferred) ? preferred : null) ?? null);
  const state: NewAgentComputerState = loading
    ? "loading"
    : !machines.data
      ? "failed"
      : options.length === 0
        ? "none"
        : "choose";
  return {
    state,
    options,
    value,
    /** What the server is told; null: the workspace's own, on its way (or nothing chosen: see `ready`). */
    machineId: value === NO_COMPUTER ? null : value,
    ready: value !== null,
    pick,
    retry: () => void machines.refetch(),
  };
}

export type NewAgentComputerState = "loading" | "failed" | "none" | "choose";
export type NewAgentComputerOption = { value: string; machine: Machine | null };
/** What a request that makes agents says; `machineId` null: the workspace's own computer, still on its way. */
export interface ChosenComputer {
  machineId?: string | null;
}
export type NewAgentComputer = ReturnType<typeof useNewAgentComputer>;
