import { type Database, rowsOf, sql } from "@dougbot/db";
import { sha256 } from "./crypto";

/** The frozen prompt sections, in the fixed order they are sent (docs/adr/0050-stable-prompt-prefix.md). */
export const PROMPT_SECTIONS = [
  "how_you_work",
  "org",
  "instructions",
  "capabilities",
  "team",
  "skills",
  "where",
  "memory",
  "wiki",
  "summary",
] as const;

export type PromptSection = (typeof PROMPT_SECTIONS)[number];
export type PromptSections = Record<PromptSection, string>;

export interface PromptSnapshotInput {
  orgId: string;
  agentId: string;
  channelId: string;
  threadRootId: string;
  epoch: string;
  sections: PromptSections;
}

export interface PromptSnapshotResult {
  sections: PromptSections;
  update?: string;
  reused: boolean;
  changed: PromptSection[];
}

const SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_UPDATE_CHARS = 2000;

/** Sections whose change rebuilds the frozen prefix instead of travelling as an update. */
const REBUILD_SECTIONS = new Set<PromptSection>(["how_you_work", "org", "instructions", "summary"]);

/** Sections whose removed lines must never be resurrected from a frozen prefix. */
const RECALLED_SECTIONS = new Set<PromptSection>(["memory", "wiki"]);

interface StoredSection {
  text: string;
  sha256: string;
}

type StoredSections = Record<PromptSection, StoredSection>;

interface SnapshotRow {
  epoch?: unknown;
  created_at?: unknown;
  sections?: unknown;
}

interface LineDiff {
  removed: string[];
  added: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseDate(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "string" && value.length > 0) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

function parseStoredSections(raw: unknown): PromptSections | null {
  if (!isRecord(raw)) return null;
  const keys = Object.keys(raw);
  if (keys.length !== PROMPT_SECTIONS.length) return null;
  const sections = {} as Partial<PromptSections>;
  for (const key of PROMPT_SECTIONS) {
    if (!Object.hasOwn(raw, key)) return null;
    const entry = raw[key];
    if (!isRecord(entry)) return null;
    const entryKeys = Object.keys(entry);
    if (entryKeys.length !== 2 || !Object.hasOwn(entry, "text") || !Object.hasOwn(entry, "sha256")) return null;
    const { text, sha256: hash } = entry;
    if (typeof text !== "string" || typeof hash !== "string") return null;
    if (sha256(text) !== hash) return null;
    sections[key] = text;
  }
  return sections as PromptSections;
}

function splitLines(text: string): string[] {
  return text.length === 0 ? [] : text.split("\n");
}

/**
 * Ordered line diff without a quadratic LCS: matches the earliest unused occurrence of each line after the last
 * matched one. Duplicates and order are preserved; every unmatched old line is removed and every unmatched new line
 * is added.
 */
function diffLines(before: string, after: string): LineDiff {
  const oldLines = splitLines(before);
  const newLines = splitLines(after);
  const positions = new Map<string, number[]>();
  for (let i = 0; i < oldLines.length; i++) {
    const line = oldLines[i] as string;
    const list = positions.get(line);
    if (list) list.push(i);
    else positions.set(line, [i]);
  }
  const cursors = new Map<string, number>();
  const matched = new Uint8Array(oldLines.length);
  let last = -1;
  const added: string[] = [];
  for (const line of newLines) {
    const list = positions.get(line);
    if (!list) {
      added.push(line);
      continue;
    }
    let cursor = cursors.get(line) ?? 0;
    while (cursor < list.length && (list[cursor] as number) <= last) cursor++;
    if (cursor < list.length) {
      const position = list[cursor] as number;
      matched[position] = 1;
      last = position;
      cursors.set(line, cursor + 1);
    } else {
      cursors.set(line, cursor);
      added.push(line);
    }
  }
  const removed: string[] = [];
  for (let i = 0; i < oldLines.length; i++) {
    if (!matched[i]) removed.push(oldLines[i] as string);
  }
  return { removed, added };
}

function storedSections(sections: PromptSections, hashes: Record<PromptSection, string>): StoredSections {
  const stored = {} as StoredSections;
  for (const key of PROMPT_SECTIONS) stored[key] = { text: sections[key], sha256: hashes[key] };
  return stored;
}

async function readSnapshot(db: Database, input: PromptSnapshotInput): Promise<SnapshotRow | null> {
  try {
    const result = await db.execute(sql`
      select epoch, created_at, sections
      from prompt_snapshots
      where org_id = ${input.orgId}
        and agent_id = ${input.agentId}
        and channel_id = ${input.channelId}
        and thread_root_id = ${input.threadRootId}
      limit 1
    `);
    return rowsOf<SnapshotRow>(result)[0] ?? null;
  } catch {
    return null;
  }
}

async function saveSnapshot(
  db: Database,
  input: PromptSnapshotInput,
  stored: StoredSections,
  now: Date,
): Promise<void> {
  try {
    await db.execute(sql`
      insert into prompt_snapshots (org_id, agent_id, channel_id, thread_root_id, epoch, created_at, sections)
      values (
        ${input.orgId},
        ${input.agentId},
        ${input.channelId},
        ${input.threadRootId},
        ${input.epoch},
        ${now.toISOString()}::timestamptz,
        ${JSON.stringify(stored)}::jsonb
      )
      on conflict (org_id, agent_id, channel_id, thread_root_id)
      do update set epoch = excluded.epoch, created_at = excluded.created_at, sections = excluded.sections
    `);
  } catch {
    // The snapshot is cache, not truth: a failed write never breaks the response.
  }
}

/**
 * Reuses the frozen prompt sections of a thread while an epoch lasts, or rebuilds them. Valid mutable changes
 * travel as one cumulative `# Update` block from the stored base; anything unsafe rebuilds from the current
 * sections. A database failure falls back to the current sections without throwing (ADR 0050).
 */
export async function promptSnapshot(db: Database, input: PromptSnapshotInput): Promise<PromptSnapshotResult> {
  const now = new Date();
  const current = {} as PromptSections;
  const hashes = {} as Record<PromptSection, string>;
  for (const key of PROMPT_SECTIONS) {
    const text = typeof input.sections?.[key] === "string" ? input.sections[key] : "";
    current[key] = text;
    hashes[key] = sha256(text);
  }
  const currentStored = storedSections(current, hashes);

  const row = await readSnapshot(db, input);
  const old = row ? parseStoredSections(row.sections) : null;
  if (!old) {
    await saveSnapshot(db, input, currentStored, now);
    return { sections: current, reused: false, changed: [...PROMPT_SECTIONS] };
  }

  const oldHashes = {} as Record<PromptSection, string>;
  const changed: PromptSection[] = [];
  for (const key of PROMPT_SECTIONS) {
    oldHashes[key] = sha256(old[key]);
    if (oldHashes[key] !== hashes[key]) changed.push(key);
  }

  const createdAt = parseDate(row?.created_at);
  const sameEpoch = row !== null && typeof row.epoch === "string" && row.epoch === input.epoch;
  const fresh =
    createdAt !== null &&
    createdAt.getTime() <= now.getTime() &&
    now.getTime() - createdAt.getTime() < SNAPSHOT_TTL_MS;

  if (!sameEpoch || !fresh || changed.some((key) => REBUILD_SECTIONS.has(key))) {
    await saveSnapshot(db, input, currentStored, now);
    return { sections: current, reused: false, changed };
  }

  let update: string | undefined;
  if (changed.length > 0) {
    const parts: string[] = ["# Update"];
    for (const key of changed) {
      const diff = diffLines(old[key], current[key]);
      if (RECALLED_SECTIONS.has(key) && diff.removed.length > 0) {
        await saveSnapshot(db, input, currentStored, now);
        return { sections: current, reused: false, changed };
      }
      if (diff.removed.length === 0 && diff.added.length === 0) continue;
      parts.push("", `## ${key}`);
      for (const line of diff.removed) parts.push(`- ${line}`);
      for (const line of diff.added) parts.push(`+ ${line}`);
    }
    if (parts.length > 1) {
      const candidate = parts.join("\n");
      if (candidate.length > MAX_UPDATE_CHARS) {
        await saveSnapshot(db, input, currentStored, now);
        return { sections: current, reused: false, changed };
      }
      update = candidate;
    }
  }

  const result: PromptSnapshotResult = { sections: old, reused: true, changed };
  if (update !== undefined) result.update = update;
  return result;
}
