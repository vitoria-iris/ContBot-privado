/**
 * ContBot's version as a person reads it. Each build is numbered by how many commits its revision has on `main`
 * (`git rev-list --count`), which only grows along the branch the GitHub update follows, so "0.8.26 (13566)" is newer
 * than "0.8.26 (13565)" at a glance, where two commit hashes say nothing about which came first.
 */

/** The app's version string (`app.getVersion()`): unique per build, so the embedded server keeps one copy per build. */
export const contbotVersion = (base: string, build: number): string => `${base}-contbot.${build}`;

/** The label people see: "0.8.26 (13566)". */
export const versionLabel = (base: string, build: number): string => `${base} (${build})`;

/**
 * A version string as people read it: `0.8.26-contbot.13566` → `0.8.26 (13566)`. Anything else (an older build named
 * by its commit, `0.8.26-contbot.67c9844fb0`) is shown as written.
 */
export function readableVersion(version: string): string {
  const { base, build } = versionParts(version);
  return build === null ? version : versionLabel(base, build);
}

/** A version string's two parts: `0.8.26-contbot.13566` → 0.8.26 and 13566; any other string whole, with no build. */
export function versionParts(version: string): { base: string; build: number | null } {
  const m = /^(.+)-contbot\.(\d+)$/.exec(version);
  return m?.[1] && m[2] ? { base: m[1], build: Number(m[2]) } : { base: version, build: null };
}

/** The commit count `git rev-list --count` printed, or null when it is not a whole positive number. */
export function buildNumber(output: string): number | null {
  const n = Number(output.trim());
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Where the local clone the GitHub update builds from may be, under the home folder; the first git checkout wins. */
export const CLONE_FOLDERS: readonly (readonly string[])[] = [
  ["orca", "ContBot"],
  ["t3code", "ContBot"],
];
