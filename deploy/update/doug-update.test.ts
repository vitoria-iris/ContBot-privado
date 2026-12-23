import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { INTEGRITY_SQL } from "../../packages/db/src/integrity";

// doug-update.sh against a real Git checkout and a stand-in for docker: `compose exec dougbot sh -c …` runs here with
// FILES_DIR pointing at a folder of the test, images live in files, and every call is recorded
// (docs/adr/doug-0063-update-from-the-app.md, docs/adr/doug-0174-contobot-daily-update.md).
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
        case "$*" in
          *'pg_restore --list'*) cat > "$S/listed"; [ -f "$S/dump_unreadable" ] && exit 1; exit 0 ;;
          *'-f -'*)
            cat >> "$S/integrity_sql"
            case "$*" in
              *_repairing_*) echo copy >> "$S/integrity_runs"; [ -f "$S/copy_broken" ] && exit 1 ;;
              *) echo app >> "$S/integrity_runs"; [ -f "$S/db_broken" ] && exit 1 ;;
            esac
            exit 0 ;;
          *pg_restore*) cat > "$S/restored"; [ -f "$S/restore_fails" ] && exit 1; echo contobot_rolled_back_1; exit 0 ;;
          *'_repaired_'*) rm -f "$S/swapped"; exit 0 ;;
          *'before_repair'*) [ -f "$S/swap_fails" ] && exit 1; touch "$S/swapped"; printf %s contobot_before_repair_1; exit 0 ;;
          *'printf %s "\${POSTGRES_DB}_repairing_'*) printf %s contobot_repairing_1; exit 0 ;;
          *'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'*__drizzle_migrations*) cat "$S/migrations"; exit 0 ;;
          *'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB"'*) [ -f "$S/dump_empty" ] || echo DUMP; exit 0 ;;
        esac
        exit 1
      fi
      [ -f "$S/down" ] && exit 1
      shift 2; FILES_DIR="$FILES" sh -c "$1"; exit $? ;;
    ps) echo c1 ;;
    kill) touch "$S/signalled" ;;
    up)
      cp "$S/tagged" "$S/running"
      # The server migrates as it boots: a new build applies what $S/migrates holds.
      if [ -f "$S/migrates" ] && [ "$(cat "$S/running")" != sha256:first ]; then cp "$S/migrates" "$S/migrations"; fi ;;
  esac
  exit 0
fi
case "$1" in
  inspect)
    case "$3" in
      *Config.Image*) echo contobot:local ;;
      *State.Health*)
        if [ -f "$S/sick" ] && [ "$(cat "$S/running")" != sha256:first ]; then echo unhealthy
        elif [ -f "$S/repair_sick" ] && [ -f "$S/swapped" ]; then echo unhealthy
        else echo healthy; fi ;;
      *) cat "$S/running" ;;
    esac ;;
  image)
    case "$4" in
      *Config.Env*) echo "DOUG_COMMIT=$(cat "$S/commit-$(echo "$5" | tr '/:' _)" 2>/dev/null)" ;;
      *) cat "$S/tagged" ;;
    esac ;;
  pull)
    [ -f "$S/broken" ] && exit 1
    commit=$(cat "$S/remote_commit")
    echo "sha256:pulled-$commit" > "$S/tagged"
    echo "$commit" > "$S/commit-$(echo "$2" | tr '/:' _)"
    echo "$commit" > "$S/commit-sha256_pulled-$commit" ;;
  build)
    [ -f "$S/broken" ] && exit 1
    commit=$(echo "$*" | sed -n 's/.*DOUG_COMMIT=\\([0-9a-f]*\\).*/\\1/p')
    ctx=$(echo "$*" | awk '{print $NF}')
    [ -f "$ctx/Dockerfile" ] || exit 1
    echo "sha256:built-$commit" > "$S/tagged"
    echo "$commit" > "$S/commit-sha256_built-$commit" ;;
  tag)
    if [ "$3" = contobot-previous:latest ]; then echo "$2" > "$S/previous"; fi
    if [ "$2" = contobot-previous:latest ]; then cp "$S/previous" "$S/tagged"; fi ;;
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
  dir = join(root, "contobot");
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
  writeFileSync(join(root, "bin", "flock"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(root, "bin", "docker"), 0o755);
  chmodSync(join(root, "bin", "sleep"), 0o755);
  chmodSync(join(root, "bin", "flock"), 0o755);
  writeFileSync(join(dir, ".env"), "CONTOBOT_IMAGE=contobot:local\n");
  writeFileSync(join(state, "running"), "sha256:first\n");
  writeFileSync(join(state, "tagged"), "sha256:first\n");
  writeFileSync(join(state, "commit-sha256_first"), `${first}\n`);
  writeFileSync(join(state, "calls"), "");
  writeFileSync(join(state, "migrations"), "7\n");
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
  expect(order).toContain(`build -q -t contobot:local --build-arg DOUG_COMMIT=${next}`);
  // The integrity check comes first, then the build, then the backup.
  expect(order.indexOf("-f -")).toBeLessThan(order.indexOf("build -q"));
  expect(order.indexOf("build -q")).toBeLessThan(order.indexOf("pg_dump"));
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

test("a published image: pulled, not built, then swapped", () => {
  const next = "a".repeat(40);
  writeFileSync(join(dir, ".env"), "CONTOBOT_IMAGE=ghcr.io/vitoria-iris/contobot:latest\n");
  writeFileSync(join(state, "remote_commit"), `${next}\n`);
  ask();
  expect(run("run").exitCode).toBe(0);
  expect(JSON.parse(read("agent")).source).toBeUndefined();
  expect(JSON.parse(read("status"))).toMatchObject({ state: "done", from: first, to: next });
  expect(calls()).toContain("pull ghcr.io/vitoria-iris/contobot:latest");
  expect(calls()).not.toContain("build");
  expect(calls().indexOf("-f -")).toBeLessThan(calls().indexOf("pull "));
  expect(calls().indexOf("pull ")).toBeLessThan(calls().indexOf("pg_dump"));
  expect(readFileSync(join(state, "running"), "utf8").trim()).toBe(`sha256:pulled-${next}`);
});

test("the published image already running: pulled, nothing swapped", () => {
  writeFileSync(join(dir, ".env"), "CONTOBOT_IMAGE=ghcr.io/vitoria-iris/contobot:latest\n");
  writeFileSync(join(state, "remote_commit"), `${first}\n`);
  ask();
  run("run");
  expect(JSON.parse(read("status")).state).toBe("done");
  expect(calls()).toContain("pull ghcr.io/vitoria-iris/contobot:latest");
  expect(calls()).not.toContain("compose up");
  expect(calls()).not.toContain("pg_dump");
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
  expect(calls()).toContain("tag contobot-previous:latest contobot:local");
});

const backups = () => (existsSync(join(dir, "backups")) ? readdirSync(join(dir, "backups")).sort() : []);
const log = () => readFileSync(join(dir, "update.log"), "utf8");

test("a new build that migrated and isn't healthy: the backup is restored before the old one comes back", () => {
  push("Sick and migrated");
  writeFileSync(join(state, "sick"), "");
  writeFileSync(join(state, "migrates"), "8\n");
  ask();
  expect(run("run").exitCode).toBe(0);
  const order = ["compose stop dougbot", "pg_restore", "tag contobot-previous:latest contobot:local"].map((c) =>
    calls().indexOf(c),
  );
  expect(order.every((at) => at >= 0)).toBe(true);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
  expect(readFileSync(join(state, "restored"), "utf8")).toBe("DUMP\n");
  expect(readFileSync(join(state, "running"), "utf8").trim()).toBe("sha256:first");
  expect(JSON.parse(read("status")).state).toBe("failed");
  expect(log()).toContain("stays as contobot_rolled_back_1");
});

test("a new build that migrated nothing goes back without a restore", () => {
  push("Sick");
  writeFileSync(join(state, "sick"), "");
  ask();
  run("run");
  expect(calls()).not.toContain("pg_restore");
  expect(calls()).not.toContain("compose stop");
});

for (const [name, setup] of [
  ["a restore that fails", () => writeFileSync(join(state, "restore_fails"), "")],
  [
    "AUTO_UPDATE_RESTORE=off in .env",
    () => writeFileSync(join(dir, ".env"), 'CONTOBOT_IMAGE=contobot:local\nAUTO_UPDATE_RESTORE="off"\n'),
  ],
] as const) {
  test(`${name}: the app stays up on the version its database is of, and the log says what to do`, () => {
    const next = push("Sick and migrated");
    writeFileSync(join(state, "sick"), "");
    writeFileSync(join(state, "migrates"), "8\n");
    setup();
    ask();
    run("run");
    expect(calls()).toContain("compose start dougbot");
    expect(calls()).not.toContain("tag contobot-previous:latest contobot:local");
    expect(readFileSync(join(state, "running"), "utf8").trim()).toBe(`sha256:built-${next}`);
    expect(JSON.parse(read("status")).state).toBe("failed");
    expect(log()).toContain("Backups and restore");
  });
}

test("a backup is its owner's alone, the last 7 stay unless .env says, and an empty one stops the update", () => {
  mkdirSync(join(dir, "backups"));
  for (let i = 1; i <= 8; i++) writeFileSync(join(dir, "backups", `contobot-2026010${i}-000000-before-x.dump`), "");
  push("New");
  ask();
  run("run");
  expect(backups()).toHaveLength(7);
  const made = backups().find((f) => !f.startsWith("contobot-2026010"));
  expect(made).toBeDefined();
  expect(statSync(join(dir, "backups", made as string)).mode & 0o077).toBe(0);
  writeFileSync(join(dir, ".env"), "CONTOBOT_IMAGE=contobot:local\nAUTO_UPDATE_KEEP_DUMPS=2\n");
  push("Newer");
  ask();
  run("run");
  expect(backups()).toHaveLength(2);

  writeFileSync(join(state, "dump_empty"), "");
  writeFileSync(join(state, "calls"), "");
  push("Newest");
  ask();
  run("run");
  expect(JSON.parse(read("status")).state).toBe("failed");
  expect(calls()).not.toContain("compose up");
  expect(log()).toContain("backup failed: not updating");
});

// The integrity check and "Reparar banco" (docs/adr/doug-0216-database-integrity-and-repair.md).
const integrityRuns = () =>
  existsSync(join(state, "integrity_runs"))
    ? readFileSync(join(state, "integrity_runs"), "utf8").trim().split("\n")
    : [];
const askRepair = () => {
  mkdirSync(join(files, ".doug-update"), { recursive: true });
  writeFileSync(join(files, ".doug-update", "repair"), JSON.stringify({ at: new Date().toISOString() }));
};
const repairBackups = () => backups().filter((f) => f.startsWith("repair-"));

test("the updater reads the same tables the server does", () => {
  const text = readFileSync(script, "utf8");
  const copy = /<<'SQL'\n([\s\S]*?)\nSQL\n/.exec(text)?.[1];
  expect(copy).toBe(INTEGRITY_SQL);
});

test("a healthy database is checked before the build, and the update goes on as before", () => {
  const next = push("Fine");
  ask();
  run("run");
  expect(integrityRuns()).toEqual(["app"]);
  expect(readFileSync(join(state, "integrity_sql"), "utf8").trim()).toBe(INTEGRITY_SQL);
  expect(calls().indexOf("-f -")).toBeLessThan(calls().indexOf("build -q"));
  expect(log()).toContain("database integrity check passed");
  expect(JSON.parse(read("status"))).toMatchObject({ state: "done", to: next });
});

test("a database that fails the check holds the update: nothing built, backed up, stopped or swapped", () => {
  push("Held");
  writeFileSync(join(state, "db_broken"), "");
  ask();
  expect(run("run").exitCode).toBe(0);
  expect(JSON.parse(read("status"))).toMatchObject({ state: "held", reason: "database", from: first });
  expect(readFileSync(join(state, "running"), "utf8").trim()).toBe("sha256:first");
  for (const never of ["build", "pg_dump", "compose stop", "compose up", "compose kill", "dropdb"]) {
    expect(calls()).not.toContain(never);
  }
  expect(backups()).toEqual([]);
  expect(log()).toContain("update held");
});

test("Reparar banco: a backup file read back, the copy built and checked, then the names swap; nothing is dropped", () => {
  push("Held");
  writeFileSync(join(state, "db_broken"), "");
  ask();
  run("run");
  expect(JSON.parse(read("status")).state).toBe("held");

  askRepair();
  expect(run("run").exitCode).toBe(0);
  expect(existsSync(join(files, ".doug-update", "repair"))).toBe(false);
  const [dump] = repairBackups();
  expect(dump).toMatch(/^repair-\d{14}\.dump$/);
  expect(readFileSync(join(dir, "backups", dump as string), "utf8")).toBe("DUMP\n");
  expect(statSync(join(dir, "backups", dump as string)).mode & 0o077).toBe(0);
  expect(readFileSync(join(state, "listed"), "utf8")).toBe("DUMP\n");
  expect(readFileSync(join(state, "restored"), "utf8")).toBe("DUMP\n");
  const steps = [
    "pg_dump",
    "pg_restore --list",
    "compose stop dougbot",
    "createdb",
    "-f -",
    "before_repair",
    "compose up -d dougbot",
  ];
  const at = steps.map((c) => calls().lastIndexOf(c));
  expect(at.every((i) => i >= 0)).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
  expect(integrityRuns().at(-1)).toBe("copy");
  expect(calls()).not.toContain("dropdb");
  expect(calls()).not.toContain("build");
  expect(JSON.parse(read("status"))).toMatchObject({ state: "done", reason: "database" });
  expect(log()).toContain("stays as contobot_before_repair_1");

  // The held update goes through now that the database passes.
  rmSync(join(state, "db_broken"));
  ask();
  run("run");
  expect(JSON.parse(read("status")).state).toBe("done");
});

test("a repair needs no request file from the terminal", () => {
  expect(run("repair").exitCode).toBe(0);
  expect(repairBackups()).toHaveLength(1);
  expect(JSON.parse(read("status"))).toMatchObject({ state: "done", reason: "database" });
});

test("a backup that can't be read back stops the repair before the app is touched", () => {
  writeFileSync(join(state, "dump_unreadable"), "");
  askRepair();
  run("run");
  expect(JSON.parse(read("status"))).toMatchObject({ state: "failed", reason: "database" });
  expect(calls()).not.toContain("compose stop");
  expect(calls()).not.toContain("createdb");
  // The partial file stays; nothing is deleted.
  expect(backups().some((f) => f.endsWith(".dump.part"))).toBe(true);
  expect(log()).toContain("nothing changed");
});

for (const [name, flag, said] of [
  ["a copy that doesn't restore", "restore_fails", "didn't restore"],
  ["a copy that fails the integrity check", "copy_broken", "didn't pass the integrity check"],
] as const) {
  test(`${name}: the original database is never swapped, the app comes back, the files stay`, () => {
    writeFileSync(join(state, flag), "");
    askRepair();
    run("run");
    expect(calls()).not.toContain("before_repair");
    expect(calls()).not.toContain("dropdb");
    expect(calls().lastIndexOf("compose up -d dougbot")).toBeGreaterThan(calls().indexOf("compose stop dougbot"));
    expect(JSON.parse(read("status"))).toMatchObject({ state: "failed", reason: "database" });
    expect(repairBackups()).toHaveLength(1);
    expect(log()).toContain(said);
  });
}

test("a swap that fails leaves the original database in place", () => {
  writeFileSync(join(state, "swap_fails"), "");
  askRepair();
  run("run");
  expect(existsSync(join(state, "swapped"))).toBe(false);
  expect(JSON.parse(read("status")).state).toBe("failed");
  expect(log()).toContain("original is as it was");
  expect(calls()).not.toContain("dropdb");
});

test("a rebuilt database the app can't run on is swapped back out", () => {
  writeFileSync(join(state, "repair_sick"), "");
  askRepair();
  run("run");
  expect(calls()).toContain("_repaired_");
  expect(existsSync(join(state, "swapped"))).toBe(false);
  expect(JSON.parse(read("status")).state).toBe("failed");
  expect(calls()).not.toContain("dropdb");
});
