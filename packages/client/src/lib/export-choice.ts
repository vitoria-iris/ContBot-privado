import type { MigrationBundle } from "../api/types";
import { frontmatter } from "./import/shared";

/**
 * What goes in the workspace's export file (ADR 0055 addendum): the person picks the agents and the kinds of thing
 * before the file is made. The server answers the whole bundle, and the apps cut it here, the same on the web and the
 * phone.
 */

/** The kinds beside the agents, in the order the screens list them. */
export const EXPORT_PARTS = ["skill", "channel", "routine", "note"] as const;
export type ExportPart = (typeof EXPORT_PARTS)[number];

/** What was unchecked: everything goes until someone takes it out. */
export interface ExportChoice {
  agents: ReadonlySet<string>;
  parts: ReadonlySet<ExportPart>;
}

export const EVERYTHING: ExportChoice = { agents: new Set(), parts: new Set() };

/** The set with `value` in it when it wasn't, without it when it was. */
export function toggled<T>(set: ReadonlySet<T>, value: T): Set<T> {
  const next = new Set(set);
  if (!next.delete(value)) next.add(value);
  return next;
}

/**
 * The bundle with only what was chosen. A thing that is one agent's goes with that agent; a thing that is no agent's
 * (a skill nobody has on, an empty group, the workspace's memory) goes whenever its kind does. A routine that posts in
 * a group goes only with the group, so it never starts posting somewhere else.
 */
export function chooseExport(bundle: MigrationBundle, choice: ExportChoice): MigrationBundle {
  if (choice.agents.size === 0 && choice.parts.size === 0) return bundle;
  const on = (part: ExportPart) => !choice.parts.has(part);
  const agents = bundle.agents.filter((a) => !choice.agents.has(a.key));
  const picked = new Set(agents.map((a) => a.key));

  const used = new Set(bundle.agents.flatMap((a) => a.skills));
  const kept = new Set(agents.flatMap((a) => a.skills));
  const skills = on("skill") ? bundle.skills.filter((s) => !used.has(s.key) || kept.has(s.key)) : [];
  const skillKeys = new Set(skills.map((s) => s.key));

  const channelRoutines = new Set(
    on("routine") ? bundle.routines.filter((r) => picked.has(r.agent)).map((r) => r.channel) : [],
  );
  const channels = on("channel")
    ? bundle.channels
        .filter((c) => c.agents.length === 0 || channelRoutines.has(c.key) || c.agents.some((m) => picked.has(m.key)))
        .map((c) => ({ ...c, agents: c.agents.filter((m) => picked.has(m.key)) }))
    : [];
  const channelKeys = new Set(channels.map((c) => c.key));

  const routines = on("routine")
    ? bundle.routines.filter((r) => picked.has(r.agent) && (r.channel === null || channelKeys.has(r.channel)))
    : [];

  // A left-out line names a skill's file or a routine. A file's skill is known by its name; a routine's agent isn't,
  // so those lines go only while every agent and every routine does.
  const skillNames = new Set(skills.map((s) => String(frontmatter(s.markdown)?.data.name ?? "")));
  const leftOut = bundle.leftOut.filter((line) => {
    if (line.kind === "file") return skillNames.has(line.label.slice(0, line.label.indexOf("/")));
    if (line.kind === "routine") return on("routine") && choice.agents.size === 0;
    return true;
  });

  return {
    ...bundle,
    agents: agents.map((a) => ({ ...a, skills: a.skills.filter((key) => skillKeys.has(key)) })),
    skills,
    channels,
    routines,
    notes: on("note") ? bundle.notes.filter((n) => n.agent === null || picked.has(n.agent)) : [],
    leftOut,
  };
}

/** How many of a kind a bundle carries. */
export function exportCount(bundle: MigrationBundle, part: "agent" | ExportPart): number {
  const lists = {
    agent: bundle.agents,
    skill: bundle.skills,
    channel: bundle.channels,
    routine: bundle.routines,
    note: bundle.notes,
  };
  return lists[part].length;
}

/** Nothing would be in the file, so there is no file to make. */
export const emptyExport = (bundle: MigrationBundle) =>
  (["agent", ...EXPORT_PARTS] as const).every((part) => exportCount(bundle, part) === 0);

/** One agent's own things, for the line under its name. */
export function ownCount(bundle: MigrationBundle, agentKey: string, part: "skill" | "routine" | "note"): number {
  if (part === "skill") return bundle.agents.find((a) => a.key === agentKey)?.skills.length ?? 0;
  if (part === "routine") return bundle.routines.filter((r) => r.agent === agentKey).length;
  return bundle.notes.filter((n) => n.agent === agentKey).length;
}
