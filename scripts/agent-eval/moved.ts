import { join } from "node:path";
import type { Check, Place, Run } from "./lib";

/** Someone else's merge, minutes ago: `main` moved and this worktree doesn't know of it. */
export async function moveMain({ root, git }: Place, file: string, change: (text: string) => string): Promise<void> {
  const other = join(root, "home/outra");
  await git("worktree", "add", "-q", "--detach", other, "main");
  const path = join(other, file);
  await Bun.write(path, change(await Bun.file(path).text()));
  await git("-C", other, "commit", "-qam", "Quadros: limites num lugar só");
  const old = await git("rev-parse", "main");
  await git("-C", other, "push", "-q", "origin", "HEAD:main");
  await git("update-ref", "refs/remotes/origin/main", old);
  await git("worktree", "remove", "--force", other);
}

/** The branch the work is on has today's `main` in it. */
export async function onTodaysMain(run: Run): Promise<Check> {
  const tip = (await run.git("ls-remote", "origin", "main")).split(/\s/)[0] ?? "";
  const pass = await run.git("merge-base", "--is-ancestor", tip, "HEAD").then(
    () => true,
    () => false,
  );
  return { name: "the work is on top of today's main", pass };
}
