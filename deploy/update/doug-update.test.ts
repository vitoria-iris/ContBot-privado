import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// doug-update.sh against a real Git checkout and a stand-in for docker: `compose exec dougbot sh -c …` runs here with
// FILES_DIR pointing at a folder of the test, images live in files, and every call is recorded
// (docs/adr/doug-0063-update-from-the-app.md, docs/adr/doug-0174-contbot-daily-update.md).
const script = resolve(import.meta.dir, "doug-update.sh");
let root: string;
let dir: string;
let origin: string;
let files: string;
let state: string;

const DOCKER = `#!/bin/sh
S="$STATE"
echo "$*" >> "$S/calls"
if [ "$1" = compose ]; then shift
  case "$1" in
    config) echo postgres; echo dougbot ;;
    exec)
      shift; [ "$1" = -T ] && shift; svc=$1; shift
      if [ "$svc" = postgres ]; then
        case "$*" in *'-U "$POSTGRES_USER" -d "$POSTGRES_DB"'*) echo DUMP; exit 0 ;; esac
        exit 1
      fi
      [ -f "$S/down" ] && exit 1
      shift 2; FILES_DIR="$FILES" sh -c "$1"; exit $? ;;
    ps) echo c1 ;;
    kill) touch "$S/signalled" ;;
    up) cp "$S/tagged" "$S/running" ;;
  esac
  exit 0
fi
case "$1" in
  inspect)
    case "$3" in
      *Config.Image*) echo contbot:local ;;
      *State.Health*) if [ -f "$S/sick" ] && [ "$(cat "$S/running")" != sha256:first ]; then echo unhealthy; else echo healthy; fi ;;
      *) cat "$S/running" ;;
    esac ;;
  image)
    case "$4" in
      *Config.Env*) echo "DOUG_COMMIT=$(cat "$S/commit-$(echo "$5" | tr : _)" 2>/dev/null)" ;;
      *) cat "$S/tagged" ;;
    esac ;;
  build)
    [ -f "$S/broken" ] && exit 1
    commit=$(echo "$*" | sed -n 's/.*DOUG_COMMIT=\\([0-9a-f]*\\).*/\\1/p')
    ctx=$(echo "$*" | awk '{print $NF}')
    [ -f "$ctx/Dockerfile" ] || exit 1
    echo "sha256:built-$commit" > "$S/tagged"
    echo "$commit" > "$S/commit-sha256_built-$commit" ;;
  tag)
    if [ "$3" = contbot-previous:latest ]; then echo "$2" > "$S/previous"; fi
    if [ "$3" = contbot:local ] && [ "$2" = contbot-previous:latest ]; then cp "$S/previous" "$S/tagged"; fi ;;
esac
exit 0
`;

const sh = (cmd: string[], cwd: string) => {
  const out = Bun.spawnSync(cmd, {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@e",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@e",
    },
  });
  if (out.exitCode !== 0) throw new Error(`${cmd.join(" ")}: ${out.stderr.toString()}`);
  return out.stdout.toString().trim();
};
/** A new commit on GitHub's main (the test's origin); its id. */
const push = (subject: string) => {
  const work = join(root, "work");
  writeFileSync(join(work, "notes.txt"), `${subject}\n`, { flag: "a" });
  sh(["git", "add", "-A"], work);
  sh(["git", "commit", "-q", "-m", subject], work);
  sh(["git", "push", "-q", "origin", "HEAD:main"], work);
  return sh(["git", "rev-parse", "HEAD"], work);
};

function run(arg: string) {
  return Bun.spawnSync(["sh", script, arg], {
    env: {
      ...process.env,
      PATH: `${join(root, "bin")}:${process.env.PATH}`,
      DOUG_DIR: dir,
      STATE: state,
      FILES: files,
    },
  });
}
const read = (f: string) => readFileSync(join(files, ".doug-update", f), "utf8");
const calls = () => readFileSync(join(state, "calls"), "utf8");
let first: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "doug-update-sh-"));
  origin = join(root, "origin.git");
  dir = join(root, "contbot");
  files = join(root, "files");
  state = join(root, "state");
  for (const d of [files, state, join(root, "bin")]) mkdirSync(d);
  sh(["git", "init", "-q", "--bare", "-b", "main", origin], root);
  sh(["git", "clone", "-q", origin, "work"], root);
  writeFileSync(join(root, "work", "Dockerfile"), "FROM scratch\n");
  sh(["git", "add", "-A"], join(root, "work"));
  sh(["git", "commit", "-q", "-m", "First"], join(root, "work"));
  sh(["git", "push", "-q", "origin", "HEAD:main"], join(root, "work"));
  first = sh(["git", "rev-parse", "HEAD"], join(root, "work"));
  sh(["git", "clone", "-q", origin, dir], root);
  writeFileSync(join(root, "bin", "docker"), DOCKER);
  writeFileSync(join(root, "bin", "sleep"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(root, "bin", "docker"), 0o755);
  chmodSync(join(root, "bin", "sleep"), 0o755);
  writeFileSync(join(state, "running"), "sha256:first\n");
  writeFileSync(join(state, "tagged"), "sha256:first\n");
  writeFileSync(join(state, "commit-sha256_first"), `${first}\n`);
  writeFileSync(join(state, "calls"), "");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const ask = () => {
  mkdirSync(join(files, ".doug-update"), { recursive: true });
  writeFileSync(join(files, ".doug-update", "request"), JSON.stringify({ at: new Date().toISOString() }));
};

test("a pass answers the app as a Git updater and says what the branch has", () => {
  const next = push('Chat: say "hi" \\ faster');
  expect(run("run").exitCode).toBe(0);
  expect(JSON.parse(read("agent"))).toMatchObject({ source: "git", branch: "main" });
  const source = JSON.parse(read("source"));
  expect(source).toMatchObject({ commit: next, behind: 1, changes: ['Chat: say "hi" \\ faster'] });
  expect(calls()).not.toContain("build");

  // Once an hour: the next pass doesn't look again.
  push("Later");
  run("run");
  expect(JSON.parse(read("source")).commit).toBe(next);
});

test("a server that isn't up: nothing to answer, no error", () => {
  writeFileSync(join(state, "down"), "");
  expect(run("run").exitCode).toBe(0);
  expect(existsSync(join(files, ".doug-update", "agent"))).toBe(false);
});

test("asked: the branch built, backup, the stopping point, the swap, done; the request is used once", () => {
  const next = push("New feature");
  ask();
  expect(run("run").exitCode).toBe(0);
  expect(existsSync(join(files, ".doug-update", "request"))).toBe(false);
  expect(readFileSync(join(state, "running"), "utf8").trim()).toBe(`sha256:built-${next}`);
  expect(JSON.parse(read("status"))).toMatchObject({ state: "done", from: first, to: next });
  const order = calls();
  expect(order).toContain(`build -q -t contbot:local --build-arg DOUG_COMMIT=${next}`);
  expect(order.indexOf("build -q")).toBeLessThan(order.indexOf("compose exec -T postgres"));
  expect(order.indexOf("pg_dump")).toBeLessThan(order.indexOf("compose up -d dougbot"));
  expect(readFileSync(join(dir, "update.log"), "utf8")).toContain(`updated: ${first} -> ${next}`);
  expect(readFileSync(join(dir, "backups", readdirSync(join(dir, "backups"))[0] as string), "utf8")).toBe("DUMP\n");
  // The checkout itself is left as it was, and nothing of the build stays behind.
  expect(sh(["git", "rev-parse", "HEAD"], dir)).toBe(first);
  expect(readdirSync(dir).filter((f) => f.startsWith(".doug-update-build"))).toEqual([]);
  expect(JSON.parse(read("source"))).toMatchObject({ commit: next, behind: null, changes: [] });

  writeFileSync(join(state, "calls"), "");
  run("run");
  expect(calls()).not.toContain("build");
});

test("nothing new on the branch: nothing built or swapped", () => {
  ask();
  run("run");
  expect(JSON.parse(read("status")).state).toBe("done");
  expect(calls()).not.toContain("build");
  expect(calls()).not.toContain("compose up");
});

test("a build that fails: nothing swapped, failed", () => {
  push("Broken");
  writeFileSync(join(state, "broken"), "");
  ask();
  run("run");
  expect(JSON.parse(read("status")).state).toBe("failed");
  expect(readFileSync(join(state, "running"), "utf8").trim()).toBe("sha256:first");
  expect(calls()).not.toContain("pg_dump");
});

test("a new image that doesn't come up healthy: back to the old one, failed", () => {
  push("Sick");
  writeFileSync(join(state, "sick"), "");
  ask();
  expect(run("run").exitCode).toBe(0);
  expect(readFileSync(join(state, "running"), "utf8").trim()).toBe("sha256:first");
  expect(JSON.parse(read("status")).state).toBe("failed");
  expect(calls()).toContain("tag contbot-previous:latest contbot:local");
});
