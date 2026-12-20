import type { Database } from "@contobot/db";
import type { SystemBlock } from "@contobot/providers";
import type { ContextBlock } from "./context";
import { sha256 } from "./crypto";
import { PROMPT_SECTIONS, type PromptSection, type PromptSections, promptSnapshot } from "./prompt-snapshots";

/**
 * The conversation's frozen prompt as a run sends it (docs/adr/0050-stable-prompt-prefix.md), kept on its transcript so
 * every call of the run, and a run that resumes, sends the same bytes. The run's own system blocks stay as they were
 * built: only the model brain's request is laid out with it (`withFrozenPrompt`).
 */
export interface FrozenPrompt {
  epoch: string;
  /** The prefix sent before was sent again, byte for byte. */
  reused: boolean;
  /** The sections whose text differs from the snapshot read. */
  changed: PromptSection[];
  /** The snapshot's text of the sections that differ from the run's own; absent: the run's. */
  sections?: Partial<PromptSections>;
  /** What changed since the snapshot (`# Update`), read with the turn's notes. */
  update?: string;
}

/**
 * Bumped when the layout below or a section's meaning changes: every snapshot is then rebuilt. What is found for each
 * message (memory, wiki) is not frozen: it is read after the message (`turnNotes`), so it never moves the prefix.
 */
const LAYOUT = 1;

const UPDATE_INTRO =
  'Changed in the sections of your system prompt since it was written ("-" no longer holds, "+" holds now). Where they differ, this wins. It is background, not a request: don\'t announce it or act on it by itself.';

const textOf = (b: ContextBlock): string => {
  if (b.apiSplit) return b.apiSplit.system;
  return b.perMessage ? b.text.replace(b.perMessage, () => "") : b.text;
};

/** The frozen sections as this run's blocks say them; "" for the ones it has none of. */
export function promptSectionsOf(system: readonly SystemBlock[]): PromptSections {
  const sections = Object.fromEntries(PROMPT_SECTIONS.map((s) => [s, ""])) as PromptSections;
  for (const b of system as readonly ContextBlock[]) if (b.section) sections[b.section] = textOf(b);
  return sections;
}

/**
 * Reads (or writes) the conversation's snapshot for this run. `personId`: who is behind the run. What an agent is told
 * of its team, its accesses and its place follows that person, so another one's snapshot is never read: it is rebuilt.
 * Null when the blocks carry no sections (a transcript written before this).
 */
export async function freezePrompt(
  db: Database,
  input: {
    orgId: string;
    agentId: string;
    channelId: string;
    /** The thread it answers in; the channel itself where it answers in the channel. */
    threadRootId: string;
    model: string;
    credentialId: string | null;
    personId: string | null;
    system: readonly SystemBlock[];
  },
): Promise<FrozenPrompt | null> {
  const { system, model, credentialId, personId, ...key } = input;
  if (!(system as readonly ContextBlock[]).some((b) => b.section)) return null;
  const epoch = sha256(JSON.stringify([LAYOUT, model, credentialId, personId]));
  const current = promptSectionsOf(system);
  const snapshot = await promptSnapshot(db, { ...key, epoch, sections: current });
  const differs = snapshot.changed.filter((s) => snapshot.sections[s] !== current[s]);
  return {
    epoch,
    reused: snapshot.reused,
    changed: snapshot.changed,
    ...(differs.length > 0
      ? { sections: Object.fromEntries(differs.map((s) => [s, snapshot.sections[s]])) as Partial<PromptSections> }
      : {}),
    ...(snapshot.update ? { update: snapshot.update } : {}),
  };
}

/**
 * The run's blocks with the frozen sections in their fixed order first, then what else is in its system, then the
 * turn's blocks with the update (read after the message, `turnNotes`). Nothing is said twice: a section's live text
 * gives way to the snapshot's.
 */
export function withFrozenPrompt(system: readonly SystemBlock[], frozen: FrozenPrompt | undefined): SystemBlock[] {
  if (!frozen) return [...system];
  const blocks = system as readonly ContextBlock[];
  const texts: PromptSections = { ...promptSectionsOf(blocks), ...frozen.sections };
  const head: ContextBlock[] = PROMPT_SECTIONS.filter((s) => s !== "where" && s !== "summary" && texts[s]).map((s) => ({
    text: texts[s],
    // Shared by the organization's agents up to here (token-trim B5).
    ...(s === "org" ? { cache: true } : {}),
  }));
  // After the last one that changes only with settings; "where" and what follows are read with the history.
  const last = head.at(-1);
  if (last) last.cache = true;
  const others = blocks.filter((b) => !b.section);
  const turn = others.filter((b) => b.turn || b.found);
  const perMessage = blocks.flatMap((b) =>
    [b.perMessage && b.text.includes(b.perMessage) ? b.perMessage.trim() : "", b.apiSplit?.notes].filter(Boolean),
  );
  return [
    ...head,
    ...(texts.where ? [{ text: texts.where }] : []),
    ...(texts.summary ? [{ text: texts.summary }] : []),
    ...others.filter((b) => !b.turn && !b.found),
    ...(frozen.update
      ? [{ turn: true, text: frozen.update.replace("# Update\n", `# Update\n${UPDATE_INTRO}\n`) }]
      : []),
    ...turn,
    ...perMessage.map((text) => ({ turn: true, found: true, text: text as string })),
  ];
}
