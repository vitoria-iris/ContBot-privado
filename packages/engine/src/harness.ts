import type { BrainKind } from "./brains/types";
import { sha256 } from "./crypto";

/**
 * A work harness per model family (docs/adr/doug-0199-harness-per-model-family.md): the rules of work, the size of a
 * reply and the self-check an agent runs before it delivers, written once per family instead of one text for every
 * model. The family comes from the model a turn really runs on (after "Automático" and any stand-in), so a run that
 * changes model changes its harness with it.
 *
 * A profile only adds to what every agent already reads: it never overrides `# Conduct`, approvals, tool rules or
 * what a person's own instructions say, and a model no profile knows reads exactly what it read before
 * (`DEFAULT_HARNESS` adds nothing). Whether a profile helps is measured, not assumed: `eval/harness-ab.ts`.
 */

/** How hard a profile checks a reply before it goes out. */
export type VerifyLevel = "off" | "light" | "strict";

export interface HarnessVerify {
  level: VerifyLevel;
  /** What the agent confirms, in order. Short, checkable lines. */
  checklist: readonly string[];
  /** The calls of its own a run needs before "light" asks for the check (a plain answer has nothing to check). */
  minCalls: number;
  /** Self-checks per run. Past it the reply goes out as it is. */
  maxPasses: number;
}

export interface HarnessProfile {
  /** Stable id: kept on the run's record, never shown to a person. */
  id: string;
  /** Whether this profile serves the model (a catalog id, a CLI alias, an OpenRouter-style path). */
  matches: (model: string) => boolean;
  /** The brain's own program serves this family when no model is named (`claude_code`, `codex`). */
  brains?: readonly BrainKind[];
  /** Rules of work for this family, one line each. */
  work: readonly string[];
  reply: {
    /** A reply past `maxWords * OVERRUN` words is flagged to the self-check. Code blocks don't count. */
    maxWords: number;
    /** One line on the shape of a reply. */
    style: string;
  };
  verify: HarnessVerify;
}

/** A reply may pass its profile's size by this much before the self-check says so. */
export const OVERRUN = 1.5;

/** What every profile's block stays under: it rides on every run, so it is bounded like the conduct rules are. */
export const HARNESS_BLOCK_MAX_CHARS = 1400;

/** The harness of a model nobody wrote one for: nothing added, no self-check. A run reads what it always read. */
export const DEFAULT_HARNESS: HarnessProfile = {
  id: "default",
  matches: () => true,
  work: [],
  reply: { maxWords: 0, style: "" },
  verify: { level: "off", checklist: [], minCalls: 0, maxPasses: 0 },
};

/** A model id as the profiles read it: lower case, without the line it is reached through. */
export function modelKey(model: string): string {
  const id = model.trim().toLowerCase();
  const path = id.replace(/^(?:commandcode|opendesign|openrouter):/, "");
  return path.slice(path.lastIndexOf("/") + 1).replace(/\[[^\]]*\]$/, "");
}

const CLAUDE_ID = /^claude[-.]|^(?:opus|sonnet|haiku)\b|^fable[-.]/;
const GPT_ID = /^(?:gpt[-.]|o\d|codex)/;

export const CLAUDE_HARNESS: HarnessProfile = {
  id: "claude",
  matches: (model) => CLAUDE_ID.test(modelKey(model)),
  brains: ["claude_code"],
  work: [
    "Do the whole request in this turn: read what you need first, then act, and call independent tools together.",
    "Lead with the result or the decision, then what the person must know to use it. No preamble, no recap of the request.",
    "When something is unclear but the work can go on, pick the likeliest reading, do it and say which you picked.",
  ],
  reply: {
    maxWords: 180,
    style: "Short paragraphs; a list only for steps or options; detail only where they asked for it.",
  },
  verify: {
    level: "light",
    checklist: [
      "Does the reply answer what was asked, in the person's terms?",
      "Is every figure, name and status in it one a tool returned this run?",
      "Did anything fail or stay undone that the reply doesn't say?",
    ],
    minCalls: 2,
    maxPasses: 1,
  },
};

export const GPT_HARNESS: HarnessProfile = {
  id: "gpt",
  matches: (model) => GPT_ID.test(modelKey(model)),
  brains: ["codex"],
  work: [
    "Split the request into its parts before you start and keep going until each is done; don't stop at the first answer.",
    "Use a tool to get a fact instead of recalling it, and use the result as it came: don't round or reword figures.",
    "Say plainly what you did, what you could not do and why, in that order. No filler, no offers for more help.",
  ],
  reply: {
    maxWords: 140,
    style: "Plain sentences and short bullets; the answer first; no headings for a short reply.",
  },
  verify: {
    level: "strict",
    checklist: [
      "List the parts of the request: is each one done, or said not to be?",
      "Does every figure, date, name and link in the reply match a tool result of this run?",
      "Is the reply as short as it can be and still complete?",
    ],
    minCalls: 1,
    maxPasses: 1,
  },
};

/** The profiles, in the order they are tried. A new family is one more entry here (`docs/harness.md`). */
export const HARNESS_PROFILES: readonly HarnessProfile[] = [CLAUDE_HARNESS, GPT_HARNESS];

export interface HarnessChoice {
  profile: HarnessProfile;
  /** What picked it: the model named, the brain's program, or nothing (the default). */
  by: "model" | "brain" | "default";
}

/**
 * The profile for the model a turn runs on. `model` is a catalog id or a CLI alias; with none (a computer brain on its
 * program's own default) the brain says the family. Unknown, empty or malformed ids fall to `DEFAULT_HARNESS`.
 */
export function harnessFor(
  input: { model?: string | null; brain?: BrainKind | null },
  profiles: readonly HarnessProfile[] = HARNESS_PROFILES,
): HarnessChoice {
  const model = typeof input.model === "string" ? input.model : "";
  if (model && model !== "auto") {
    for (const profile of profiles) {
      try {
        if (profile.matches(model)) return { profile, by: "model" };
      } catch {
        // A profile that throws on an odd id never breaks a run: the next one, then the default.
      }
    }
  }
  if (!model || model === "auto") {
    const byBrain = input.brain ? profiles.find((p) => p.brains?.includes(input.brain as BrainKind)) : undefined;
    if (byBrain) return { profile: byBrain, by: "brain" };
  }
  return { profile: DEFAULT_HARNESS, by: "default" };
}

/** The block a profile adds to a run's prompt; null for a profile with nothing to say (the default). */
export function harnessBlock(profile: HarnessProfile): string | null {
  if (profile.work.length === 0 && !profile.reply.style) return null;
  const lines = [
    "# How you work (for the model you run on)",
    "This refines how you work; it never overrides # Conduct, approvals, tool rules or your own instructions.",
    ...profile.work.map((w) => `- ${w}`),
  ];
  if (profile.reply.style)
    lines.push(`- Replies: about ${profile.reply.maxWords} words unless they asked for more. ${profile.reply.style}`);
  if (profile.verify.level !== "off")
    lines.push("- Before you deliver, check your result once against the request; you may be asked to do it.");
  return lines.join("\n");
}

/** The words of a reply that a person reads: fenced code is not counted. */
export function replyWords(text: string): number {
  const prose = text.replace(/```[\s\S]*?(?:```|$)/g, " ");
  return prose.split(/\s+/).filter(Boolean).length;
}

export type HarnessFinding = "too_long" | "placeholder";

const PLACEHOLDER =
  /\b(?:TODO|TBD|FIXME|XXX)\b|\b[Ll]orem ipsum\b|\[(?:\.{3}|…|insert [^\]]*|inserir [^\]]*)\]|<(?:insert|inserir)[^>]*>/;

/** What the code can see wrong in a draft before the agent re-reads it: too long for its profile, unfilled blanks. */
export function reviewReply(text: string, profile: HarnessProfile): HarnessFinding[] {
  const found: HarnessFinding[] = [];
  if (profile.reply.maxWords > 0 && replyWords(text) > profile.reply.maxWords * OVERRUN) found.push("too_long");
  if (PLACEHOLDER.test(text.replace(/```[\s\S]*?(?:```|$)/g, " "))) found.push("placeholder");
  return found;
}

/** What a run keeps of its harness (on its transcript): the choice, and the self-check's state. Never the reply. */
export interface HarnessState {
  profile: string;
  /** The model the profile was chosen for. */
  model: string;
  /** Self-checks asked so far. */
  asked: number;
  /** The draft the last check was asked about, as a hash: to tell whether the agent changed it. */
  draft?: string;
  /** Set once the reply that followed the check was read. */
  resolved?: boolean;
}

/** Whether (and about what) a run's reply is checked before it goes out. Null: nothing to ask. */
export function selfCheck(input: {
  profile: HarnessProfile;
  state: HarnessState | undefined;
  reply: string;
  /** Calls the run made of its own, repeats left out. */
  calls: number;
}): { findings: HarnessFinding[]; nudge: string } | null {
  const { profile, state, reply, calls } = input;
  const { verify } = profile;
  if (verify.level === "off" || !reply.trim()) return null;
  if ((state?.asked ?? 0) >= verify.maxPasses) return null;
  const findings = reviewReply(reply, profile);
  const worked = calls >= Math.max(1, verify.minCalls);
  if (findings.length === 0 && !worked) return null;
  const notes = findings.map((f) =>
    f === "too_long"
      ? `It runs past about ${profile.reply.maxWords} words: cut what they didn't ask for.`
      : "It has a blank left to fill (TODO, a [...] or <insert>): fill it from what you know or take it out.",
  );
  const nudge = [
    "Not posted yet: nobody has seen your reply above. Check it once before it goes out:",
    ...verify.checklist.map((c, i) => `${i + 1}. ${c}`),
    ...notes,
    "If it all holds, end your turn without any text and it is posted as it is; otherwise write the whole corrected reply.",
  ].join("\n");
  return { findings, nudge };
}

/** A draft's identity for the record: a hash of its words with the spacing folded, never the words. */
export const draftHash = (text: string): string => sha256(text.replace(/\s+/g, " ").trim()).slice(0, 16);

/**
 * Reads the reply that followed a self-check: whether the agent changed its draft. An empty reply means "it holds"
 * (the held draft is posted as it is).
 */
export function checkOutcome(state: HarnessState, reply: string): { revised: boolean } {
  const trimmed = reply.trim();
  return { revised: trimmed.length > 0 && draftHash(trimmed) !== state.draft };
}

/** The heading of the block a profile adds: how a run's system finds it again when its model changes. */
export const HARNESS_HEADING = "# How you work (for the model you run on)";

/**
 * Puts the harness of the model a turn runs on into a run's system blocks, replacing the one of a model it left. It is a
 * stable block (no `turn`), placed after the last stable one so the turn's own blocks stay last. Returns the choice
 * when it changed (first time, or a new family) so the caller records it once; null when nothing changed.
 */
export function syncHarness(
  t: { system: { text: string; turn?: boolean }[]; harness?: HarnessState },
  input: { model?: string | null; brain?: BrainKind | null; enabled: boolean },
): HarnessChoice | null {
  const choice = input.enabled ? harnessFor(input) : { profile: DEFAULT_HARNESS, by: "default" as const };
  const model = input.model ?? "";
  if (t.harness?.profile === choice.profile.id && t.harness.model === model) return null;
  t.system = t.system.filter((b) => !b.text.startsWith(HARNESS_HEADING));
  const text = harnessBlock(choice.profile);
  if (text) {
    let at = t.system.length;
    while (at > 0 && t.system[at - 1]?.turn) at--;
    t.system.splice(at, 0, { text });
  }
  t.harness = { ...(t.harness ?? { asked: 0 }), profile: choice.profile.id, model };
  return choice;
}
