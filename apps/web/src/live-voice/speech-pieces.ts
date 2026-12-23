/**
 * How what a voice writes is cut to be spoken, and how its words are told while the audio plays
 * (docs/adr/doug-0221-elevenlabs-voice.md).
 */

/** Shorter than this waits for what follows: a "Sim." on its own costs a round trip. */
const SHORTEST = 24;
/** Longer than this is cut at a space, so the first sound never waits for a paragraph. */
const LONGEST = 280;

/** The first whole piece of `written` and what is left; null while it isn't one yet. */
export function cutPiece(written: string): { piece: string; rest: string } | null {
  const stop = /[.!?…;:]["')\]]?\s|\n/g;
  for (let m = stop.exec(written); m; m = stop.exec(written)) {
    const end = m.index + m[0].length;
    if (end >= SHORTEST && end <= LONGEST) return { piece: written.slice(0, end), rest: written.slice(end) };
    if (end > LONGEST) break;
  }
  if (written.length <= LONGEST) return null;
  const space = written.lastIndexOf(" ", LONGEST);
  const end = space > 0 ? space + 1 : LONGEST;
  return { piece: written.slice(0, end), rest: written.slice(end) };
}

/** Each word of a piece and when in its audio it is said, by where it falls among the letters. */
export function spokenSteps(text: string, durationMs: number): { text: string; atMs: number }[] {
  const words = text.match(/\s*\S+\s*/g) ?? [];
  const total = words.reduce((n, w) => n + w.length, 0);
  let before = 0;
  return words.map((word) => {
    const atMs = Math.round((before / Math.max(1, total)) * durationMs);
    before += word.length;
    return { text: word, atMs };
  });
}
