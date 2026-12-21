import { sha256 } from "./crypto";
import { canonicalJson } from "./tools/json-schema";
import type { ToolOutput } from "./tools/types";

/**
 * A file, page or excerpt read again in the same run: when its content is the same as the last time this run was
 * given it, the model gets a short note instead of the whole text. The match is the hash of what would be sent
 * (text and pictures), never the path or the address alone. The earlier full result stays in the run, so the agent
 * can still answer from it; once that result is cut or removed to fit the window, the next read sends the content
 * again. Kept in this process only, per run.
 */

const MAX_SEEN = 2000;
/** A read older than this is not something the agent still has in mind: the whole content again. */
const SEEN_TTL_MS = 30 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads of a file, a page or an excerpt of one. Other tools keep sending their results as they are. */
export const UNCHANGED_READ_TOOLS: ReadonlySet<string> = new Set([
  "read_file",
  "read_artifact",
  "read_document",
  "read_spreadsheet",
  "read_presentation",
  "read_canvas",
  "read_skill_file",
  "read_wiki_page",
  "web_fetch",
  "web_crawl",
  "browser_read",
  "person_browser_read",
  "desktop_read",
]);

interface SeenRead {
  hash: string;
  chars: number;
  toolUseId: string;
  at: number;
}

const seen = new Map<string, SeenRead>();

const entryKey = (runId: string, tool: string, input: Record<string, unknown>) =>
  `${runId}\n${tool}\n${canonicalJson(input)}`;

/** Hash of what the model would see: the result text, then each picture. */
export function readContentHash(output: Pick<ToolOutput, "content" | "images">): string {
  const images = (output.images ?? []).map((image) => `${image.mediaType}:${image.data}`).join("\n");
  return sha256(`${output.content}\n${images}`);
}

const excerptOf = (input: Record<string, unknown>) =>
  ["offset", "section", "find", "lines", "selector"].some((key) => input[key] !== undefined && input[key] !== "");

const kindOf = (tool: string, input: Record<string, unknown>) => {
  if (excerptOf(input)) return "excerpt";
  if (tool === "web_fetch" || tool === "web_crawl" || tool.endsWith("_read") || tool === "read_wiki_page")
    return "page";
  return "file";
};

/** The short note the model reads instead of the same content again. */
export function unchangedReadNote(opts: {
  tool: string;
  input: Record<string, unknown>;
  hash: string;
  chars: number;
  of: string;
}): string {
  const kind = kindOf(opts.tool, opts.input);
  return `Same ${kind} as your earlier read in this run (tool call ${opts.of}, ${opts.chars} characters, sha256 ${opts.hash.slice(0, 16)}): the content has not changed. Use that earlier result.`;
}

function remember(key: string, value: SeenRead) {
  seen.delete(key);
  seen.set(key, value);
  while (seen.size > MAX_SEEN) seen.delete(seen.keys().next().value as string);
}

/**
 * The result the model gets: the tool's own, or a short note when this run already received the same content for
 * this call. Errors and empty results always go as they are. `savedChars` is how much shorter the note is.
 */
export function reuseUnchangedRead(opts: {
  runId: string;
  tool: string;
  input: Record<string, unknown>;
  toolUseId: string;
  output: ToolOutput;
  now?: number;
}): ToolOutput {
  const { runId, tool, input, toolUseId, output } = opts;
  if (!UNCHANGED_READ_TOOLS.has(tool) || !UUID.test(runId) || output.isError || output.content.trim() === "") {
    return output;
  }
  const now = opts.now ?? Date.now();
  const key = entryKey(runId, tool, input);
  const hash = readContentHash(output);
  const previous = seen.get(key);
  if (previous && now - previous.at < SEEN_TTL_MS && previous.hash === hash) {
    const note = unchangedReadNote({
      tool,
      input,
      hash,
      chars: previous.chars,
      of: previous.toolUseId,
    });
    if (note.length < output.content.length) {
      remember(key, { ...previous, at: now });
      const { images: _images, ...rest } = output;
      return {
        ...rest,
        content: note,
        data: {
          ...output.data,
          unchangedRead: {
            hash: hash.slice(0, 16),
            chars: previous.chars,
            savedChars: output.content.length - note.length,
            of: previous.toolUseId,
          },
        },
      };
    }
  }
  remember(key, { hash, chars: output.content.length, toolUseId, at: now });
  return output;
}

/** Drop remembered reads of a run, or only those whose earlier full result is no longer in the model's view. */
export function forgetUnchangedReads(runId: string, toolUseIds?: Iterable<string>): void {
  if (!toolUseIds) {
    for (const key of [...seen.keys()]) if (key.startsWith(`${runId}\n`)) seen.delete(key);
    return;
  }
  const drop = new Set(toolUseIds);
  if (drop.size === 0) return;
  for (const [key, value] of seen) {
    if (key.startsWith(`${runId}\n`) && drop.has(value.toolUseId)) seen.delete(key);
  }
}
