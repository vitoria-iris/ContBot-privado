import type { TFunction } from "i18next";
import type { Agent, Member } from "../api/types";

/**
 * Archiving an agent with its outstanding work decided (docs/adr/doug-0209-archive-agent-dependencies.md): what the
 * server lists, the choice a person makes per group and the plan sent back. Pure, for every app.
 */

/** An item the caller can't open comes counted, with no id or title. */
export interface ArchiveDependencyItem {
  id: string | null;
  title: string | null;
}

export interface AgentArchiveDependencies {
  revision: string;
  routines: ArchiveDependencyItem[];
  tasks: (ArchiveDependencyItem & { number: number | null })[];
  channels: (ArchiveDependencyItem & { lead: boolean; browser: boolean })[];
  approvals: (ArchiveDependencyItem & { scheduled: boolean })[];
  /** False when a routine can only be paused by this person (made by someone else, or a widget's). */
  canTransferRoutines: boolean;
}

export type ArchiveGroup = "routines" | "tasks" | "channels" | "approvals";
export const ARCHIVE_GROUPS: readonly ArchiveGroup[] = ["routines", "tasks", "channels", "approvals"];

/** What the server takes: a group left out is undecided, null leaves it without anyone on purpose. */
export interface AgentArchivePlan {
  revision: string;
  routines?: string | null;
  tasks?: { type: "agent" | "person"; id: string } | null;
  channels?: string | null;
  approvals?: "cancel";
}

/** One group's decision on the screen: nobody chosen yet, nobody on purpose, or who takes it. */
export type ArchiveChoice =
  | { kind: "none" }
  | { kind: "agent"; id: string }
  | { kind: "person"; id: string }
  | { kind: "cancel" };

export type ArchiveChoices = Partial<Record<ArchiveGroup, ArchiveChoice>>;

/** The groups with something in them, in the screen's order. */
export const pendingArchiveGroups = (deps: AgentArchiveDependencies): ArchiveGroup[] =>
  ARCHIVE_GROUPS.filter((g) => deps[g].length > 0);

function canTransfer(deps: AgentArchiveDependencies, group: ArchiveGroup) {
  // Changing ownership requires access to every item in the group.
  return (group !== "routines" || deps.canTransferRoutines) && deps[group].every((item) => item.id !== null);
}

function fits(deps: AgentArchiveDependencies, group: ArchiveGroup, choice: ArchiveChoice | undefined): boolean {
  if (!choice) return false;
  if (group === "approvals") return choice.kind === "cancel";
  if (choice.kind === "none") return true;
  if (choice.kind === "cancel" || !canTransfer(deps, group)) return false;
  if (choice.kind === "person") return group === "tasks";
  return true;
}

/** The groups still without a decision: archiving waits for none. */
export const missingArchiveDecisions = (deps: AgentArchiveDependencies, choices: ArchiveChoices): ArchiveGroup[] =>
  pendingArchiveGroups(deps).filter((g) => !fits(deps, g, choices[g]));

/** The plan for `POST …/archive`, or null while a group is undecided. */
export function archivePlanOf(deps: AgentArchiveDependencies, choices: ArchiveChoices): AgentArchivePlan | null {
  if (missingArchiveDecisions(deps, choices).length > 0) return null;
  const plan: AgentArchivePlan = { revision: deps.revision };
  const agentOrNone = (c: ArchiveChoice | undefined) => (c?.kind === "agent" ? c.id : null);
  for (const g of pendingArchiveGroups(deps)) {
    const c = choices[g];
    if (g === "routines") plan.routines = agentOrNone(c);
    else if (g === "channels") plan.channels = agentOrNone(c);
    else if (g === "approvals") plan.approvals = "cancel";
    else plan.tasks = c?.kind === "agent" || c?.kind === "person" ? { type: c.kind, id: c.id } : null;
  }
  return plan;
}

/** The groups a server refusal (`agent.dependencies_required`) names, in the screen's order. */
export const refusedArchiveGroups = (params: Record<string, unknown> | undefined): ArchiveGroup[] => {
  const named = Array.isArray(params?.groups) ? params.groups : [];
  return ARCHIVE_GROUPS.filter((g) => named.includes(g));
};

export const archiveChoiceValue = (choice: ArchiveChoice) =>
  "id" in choice ? `${choice.kind}:${choice.id}` : choice.kind;

interface ArchiveOption {
  choice: ArchiveChoice;
  label: string;
  group?: string;
  image?: string | null;
}

/** The same destinations in the browser and on the phone, including the explicit way to leave each group. */
export function archiveOptions(
  t: TFunction,
  deps: AgentArchiveDependencies,
  group: ArchiveGroup,
  agentId: string,
  agents: readonly Agent[],
  people: Iterable<Member>,
) {
  const options: ArchiveOption[] = [];
  if (group === "approvals") {
    options.push({ choice: { kind: "cancel" }, label: t("agentPage.archive.deps.cancelApprovals") });
  } else {
    if (canTransfer(deps, group)) {
      for (const agent of agents) {
        if (agent.id === agentId || agent.listed === false) continue;
        if (group === "routines" && (agent.canManageRoutines === false || agent.canTalk === false)) continue;
        options.push({
          choice: { kind: "agent", id: agent.id },
          label: agent.name,
          group: t("agentPage.archive.deps.agents"),
        });
      }
      if (group === "tasks") {
        for (const person of people) {
          options.push({
            choice: { kind: "person", id: person.userId },
            label: person.name,
            image: person.avatarUrl ?? person.image,
            group: t("agentPage.archive.deps.people"),
          });
        }
      }
    }
    options.push({ choice: { kind: "none" }, label: t(`agentPage.archive.deps.leave.${group}`) });
  }
  return options.map((option) => ({ ...option, value: archiveChoiceValue(option.choice) }));
}

export type ArchiveItem = AgentArchiveDependencies[ArchiveGroup][number];

export function archiveItemLabel(t: TFunction, item: ArchiveItem) {
  const title = item.title || t("agentPage.archive.deps.untitled");
  if ("number" in item && item.number !== null) return `#${item.number} ${title}`;
  if ("lead" in item) return `#${title}`;
  return title;
}

export function archiveChannelRole(t: TFunction, item: AgentArchiveDependencies["channels"][number]) {
  const role = item.lead && item.browser ? "both" : item.browser ? "browser" : "lead";
  return t(`agentPage.archive.deps.role.${role}`);
}
