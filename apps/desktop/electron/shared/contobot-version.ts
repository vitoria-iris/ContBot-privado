/**
 * ContoBot's version as a person reads it. Each build is numbered by how many commits its revision has on `main`
 * (`git rev-list --count`), which only grows along the branch the GitHub update follows, so "0.8.26.13566" is newer
 * than "0.8.26.13565" at a glance, where two commit hashes say nothing about which came first.
 */

/** The app's version string (`app.getVersion()`): unique per build, so the embedded server keeps one copy per build. */
export const contobotVersion = (base: string, build: number): string => `${base}-contobot.${build}`;

/** The label people see: "0.8.26.13566". */
export const versionLabel = (base: string, build: number): string => `${base}.${build}`;

/**
 * A version string as people read it: `0.8.26-contobot.13566` → `0.8.26.13566`. Anything else (an older build named
 * by its commit, `0.8.26-contobot.67c9844fb0`) is shown as written.
 */
export function readableVersion(version: string): string {
  const { base, build } = versionParts(version);
  return build === null ? version : versionLabel(base, build);
}

/**
 * A version string's two parts: `0.8.26-contobot.13566` → 0.8.26 and 13566; any other string whole, with no build.
 * Installations built before the rename carry `-contbot.`, read the same way.
 */
export function versionParts(version: string): { base: string; build: number | null } {
  const m = /^(.+)-cont(?:o)?bot\.(\d+)$/.exec(version);
  return m?.[1] && m[2] ? { base: m[1], build: Number(m[2]) } : { base: version, build: null };
}

/** The commit count `git rev-list --count` printed, or null when it is not a whole positive number. */
export function buildNumber(output: string): number | null {
  const n = Number(output.trim());
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Older source folders where a manual package-mac-local build can look up a missing build number. */
export const CLONE_FOLDERS: readonly (readonly string[])[] = [
  ["orca", "ContoBot"],
  ["t3code", "ContoBot"],
  ["orca", "ContBot"],
  ["t3code", "ContBot"],
];
