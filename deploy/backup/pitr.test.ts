import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// The continuous backup and the times of the dumps (docs/adr/doug-0217-continuous-backup-pitr.md): which times
// BACKUP_HOURS picks, that the default stays what it was, the lock of the base backup, BACKUP_MODE, the restore's
// refusals and choices, and the compose and image files that carry it. The scripts run against stand-ins for the clock,
// the bucket, Postgres and WAL-G; a real Postgres with a real WAL-G is the last test, opt in with BACKUP_PITR_E2E=1
// (it needs docker and builds an image).
const root = resolve(import.meta.dir, "../..");
const dir = mkdtempSync(join(tmpdir(), "dougbot-pitr-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const has = (cmd: string) => Bun.spawnSync(["sh", "-c", `command -v ${cmd}`]).exitCode === 0;
const haveFlock = has("flock");
const haveJq = has("jq");

/** An executable stand-in on a PATH of its own. */
function stub(bin: string, name: string, script: string) {
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, name), script);
  chmodSync(join(bin, name), 0o755);
}
const scripts = join(dir, "scripts");
beforeAll(() => {
  mkdirSync(scripts, { recursive: true });
  for (const name of ["backup.sh", "pitr.sh", "schedule.sh"]) {
    copyFileSync(join(root, "deploy/backup", name), join(scripts, name));
  }
});

/** UTC time of day on Thursday 2026-10-29, as a Unix time. */
const at = (hour: number, minute = 0) => Date.UTC(2026, 9, 29, hour, minute) / 1000;
const HOUR = 3600;

// ---------------------------------------------------------------------------------------------------------------------
// schedule.sh: the reading of BACKUP_HOURS.
function lib(call: string) {
  const run = Bun.spawnSync(["sh", "-c", `. ${join(scripts, "schedule.sh")}; ${call}`]);
  return { code: run.exitCode, out: run.stdout.toString().trim(), err: run.stderr.toString().trim() };
}

describe("schedule.sh, the times of BACKUP_HOURS", () => {
  test("reads hours, hours and minutes, commas and spaces, in order and without repeats", () => {
    expect(lib('slots_of "3,15" | tr "\\n" " "').out).toBe(`${3 * HOUR} ${15 * HOUR}`);
    expect(lib('slots_of "08:30 00:00, 3 03:00" | tr "\\n" " "').out).toBe(`0 ${3 * HOUR} ${8 * HOUR + 1800}`);
    expect(lib('slots_of "23:59"').out).toBe(String(23 * HOUR + 59 * 60));
    // 08 and 09 are not octal numbers.
    expect(lib('slots_of "08:09"').out).toBe(String(8 * HOUR + 9 * 60));
  });

  test("one item that is not a time makes the whole list wrong, and says which", () => {
    for (const [list, why] of [
      ["abc", '"abc" is not a time'],
      ["3,x", '"x" is not a time'],
      ["24", '"24" is not a time of day'],
      ["03:60", '"03:60" is not a time of day'],
      ["9:5", '"9:5" is not a time'],
      ["", "holds no time"],
      [" , ", "holds no time"],
    ] as const) {
      const run = lib(`slots_of "${list}"`);
      expect({ list, code: run.code, err: run.err }).toMatchObject({ list, code: 1 });
      expect(run.err).toContain(why);
    }
  });

  test("the wait is until the next time, and a time that is now already counts as passed", () => {
    const wait = (now: number, list: string) => Number(lib(`seconds_until ${now} "$(slots_of "${list}")"`).out);
    expect(wait(at(10, 20), "3,15")).toBe(4 * HOUR + 40 * 60);
    // After the last one of the day: until the first of tomorrow.
    expect(wait(at(16), "3,15")).toBe(11 * HOUR);
    // Exactly on a time: the next, never a second run in the same second.
    expect(wait(at(15), "3,15")).toBe(12 * HOUR);
    expect(wait(at(3), "3")).toBe(24 * HOUR);
    expect(wait(at(0), "3")).toBe(3 * HOUR);
  });

  test("the widest wait between two times, over midnight too, in whole hours", () => {
    const gap = (list: string) => Number(lib(`widest_gap_hours "$(slots_of "${list}")"`).out);
    expect(gap("3")).toBe(24);
    expect(gap("3,15")).toBe(12);
    expect(gap("0,1,2,23")).toBe(21);
    expect(gap("3:30,4:00")).toBe(24);
    expect(gap("0:00,0:30")).toBe(24);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// backup.sh: the dumps' schedule and BACKUP_MODE.
describe("backup.sh with BACKUP_HOURS", () => {
  const bin = join(dir, "schedule-bin");
  beforeAll(() => {
    // A dump from a moment ago is in the bucket, so the service goes straight to its schedule.
    stub(
      bin,
      "rclone",
      `#!/bin/sh\necho "$*" >>"$STUB_STATE/rclone"\ncase "$*" in *lsf*) echo agentes-20261029-100000.dump ;; esac\n`,
    );
    stub(bin, "date", `#!/bin/sh\ncase "$*" in *+%s*) echo "$STUB_NOW" ;; *) exec /bin/date "$@" ;; esac\n`);
    // Writes down how long the service would wait for its next dump, then stops it.
    stub(bin, "sleep", `#!/bin/sh\necho "$1" >"$STUB_STATE/sleep"\nkill -TERM "$PPID"\n`);
  });

  function schedule(env: Record<string, string>, now = at(10, 20)) {
    const state = mkdtempSync(join(dir, "state-"));
    const run = Bun.spawnSync(["sh", join(scripts, "backup.sh")], {
      env: {
        PATH: `${bin}:${process.env.PATH}`,
        STUB_STATE: state,
        STUB_NOW: String(now),
        S3_BACKUP_BUCKET: "backups",
        ...env,
      },
      timeout: 10_000,
    });
    return {
      err: run.stderr.toString(),
      maxAge: /--max-age (\S+)/.exec(readFileSync(join(state, "rclone"), "utf8"))?.[1],
      sleep: Number(readFileSync(join(state, "sleep"), "utf8")),
    };
  }
  const DEFAULT = { maxAge: "26h", sleep: 16 * HOUR + 40 * 60 };

  test("without BACKUP_HOURS the schedule is the one it always was: 03:00 UTC, and BACKUP_INTERVAL_HOURS from then", () => {
    expect(schedule({})).toMatchObject(DEFAULT);
    expect(schedule({ BACKUP_HOURS: "" })).toMatchObject({ ...DEFAULT, err: "" });
    expect(schedule({ BACKUP_INTERVAL_HOURS: "6" })).toMatchObject({ maxAge: "8h", sleep: 4 * HOUR + 40 * 60 });
  });

  test("BACKUP_HOURS dumps at those times of day, UTC, and the start looks back as far as its widest wait", () => {
    // 03:00 and 15:00: until 15:00, and a dump younger than 12 + 2 hours is as good as one at start.
    expect(schedule({ BACKUP_HOURS: "3,15" })).toMatchObject({ maxAge: "14h", sleep: 4 * HOUR + 40 * 60 });
    expect(schedule({ BACKUP_HOURS: "10:30" })).toMatchObject({ maxAge: "26h", sleep: 10 * 60 });
    expect(schedule({ BACKUP_HOURS: "6 12 18" })).toMatchObject({ maxAge: "14h", sleep: 100 * 60 });
    // After the day's last time, the first of tomorrow.
    expect(schedule({ BACKUP_HOURS: "3,15" }, at(16))).toMatchObject({ sleep: 11 * HOUR });
    // Exactly the default's own time is the default.
    expect(schedule({ BACKUP_HOURS: "03:00" })).toMatchObject({ ...DEFAULT, err: "" });
  });

  test("a list that isn't times says so and keeps the schedule it had", () => {
    for (const hours of ["abc", "25", "3;x", "03:99"]) {
      const run = schedule({ BACKUP_HOURS: hours });
      expect(run.err).toContain(`BACKUP_HOURS=${hours} is not a list of times`);
      expect(run).toMatchObject(DEFAULT);
    }
    const both = schedule({ BACKUP_HOURS: "abc", BACKUP_INTERVAL_HOURS: "6" });
    expect(both).toMatchObject({ maxAge: "8h", sleep: 4 * HOUR + 40 * 60 });
  });

  test("with both set, BACKUP_HOURS wins and the log says so", () => {
    const run = schedule({ BACKUP_HOURS: "3,15", BACKUP_INTERVAL_HOURS: "6" });
    expect(run.err).toContain("the times of BACKUP_HOURS win");
    expect(run).toMatchObject({ maxAge: "14h", sleep: 4 * HOUR + 40 * 60 });
  });
});

describe("backup.sh now with BACKUP_MODE", () => {
  const bin = join(dir, "mode-bin");
  beforeAll(() => {
    stub(
      bin,
      "pg_dump",
      `#!/bin/sh\nfor a in "$@"; do case "$a" in --file=*) echo plain >"\${a#--file=}" ;; esac; done\n`,
    );
    // psql answers what the dump asks (the gateway's databases: none) and, for BACKUP_MODE=pitr, the archiver's state.
    stub(
      bin,
      "psql",
      `#!/bin/sh\necho "$*" >>"$STUB_STATE/psql"\ncase "$*" in *pg_stat_archiver*) [ -z "\${STUB_ARCHIVER_DOWN:-}" ] || exit 1; printf '%s\\n' "$STUB_ARCHIVER" ;; esac\n`,
    );
    stub(bin, "rclone", `#!/bin/sh\ncase "$1" in copyto) cat "$2" >/dev/null ;; esac\n`);
  });
  const ON = `on|wal-g wal-push "%p"|2026-12-20 03:00:01+00|f|0`;

  function now(env: Record<string, string>) {
    const state = mkdtempSync(join(dir, "mode-"));
    const run = Bun.spawnSync(["sh", join(scripts, "backup.sh"), "now"], {
      env: {
        PATH: `${bin}:${process.env.PATH}`,
        STUB_STATE: state,
        TMPDIR: state,
        DATABASE_URL: "postgres://test",
        S3_BACKUP_BUCKET: "backups",
        BACKUP_FILES: "off",
        ...env,
      },
      timeout: 10_000,
    });
    const psql = existsSync(join(state, "psql")) ? readFileSync(join(state, "psql"), "utf8") : "";
    return { code: run.exitCode, out: run.stdout.toString(), err: run.stderr.toString(), psql };
  }

  test("by default it is the dump it always was, and nothing asks the database about WAL", () => {
    for (const env of [{}, { BACKUP_MODE: "dump" }, { BACKUP_MODE: "" }] as Record<string, string>[]) {
      const run = now({ ...env, STUB_ARCHIVER: ON });
      expect(run.code).toBe(0);
      expect(run.out).toMatch(/agentes-\d{8}-\d{6}\.dump uploaded/);
      expect(run.out).not.toContain("WAL");
      expect(run.err).toBe("");
      expect(run.psql).not.toContain("pg_stat_archiver");
    }
  });

  test("pitr dumps the same and says the WAL is shipping and when the last segment left", () => {
    const run = now({ BACKUP_MODE: "pitr", STUB_ARCHIVER: ON });
    expect(run.code).toBe(0);
    expect(run.out).toMatch(/agentes-\d{8}-\d{6}\.dump uploaded/);
    expect(run.out).toContain("WAL archiving is on, last segment shipped at 2026-12-20 03:00:01+00");
    expect(run.err).toBe("");
  });

  test("pitr with a database that doesn't ship its WAL says how to turn it on, and the dump still succeeds", () => {
    for (const state of [`off|(disabled)|never|f|0`, `on|cp %p /somewhere|never|f|0`]) {
      const run = now({ BACKUP_MODE: "pitr", STUB_ARCHIVER: state });
      expect(run.code).toBe(0);
      expect(run.out).toMatch(/agentes-\d{8}-\d{6}\.dump uploaded/);
      expect(run.err).toContain("isn't shipping its WAL");
      expect(run.err).toContain("deploy/backup/pitr.compose.yml");
    }
  });

  test("pitr says when the last segment failed to ship, and when the database can't be asked", () => {
    const failing = now({ BACKUP_MODE: "pitr", STUB_ARCHIVER: `on|wal-g wal-push "%p"|2026-12-20 03:00:01+00|t|3` });
    expect(failing.code).toBe(0);
    expect(failing.err).toContain("the last WAL segment failed to ship, 3 failures so far");
    const down = now({ BACKUP_MODE: "pitr", STUB_ARCHIVER_DOWN: "1" });
    expect(down.code).toBe(0);
    expect(down.err).toContain("couldn't read whether the database archives its WAL");
  });

  test("a mode that is neither dump nor pitr says so and dumps alone", () => {
    const run = now({ BACKUP_MODE: "wal", STUB_ARCHIVER: ON });
    expect(run.code).toBe(0);
    expect(run.err).toContain("BACKUP_MODE=wal is neither dump nor pitr");
    expect(run.psql).not.toContain("pg_stat_archiver");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// pitr.sh with a stand-in for WAL-G.
describe("pitr.sh", () => {
  const bin = join(dir, "pitr-bin");
  const BACKUPS = JSON.stringify([
    { backup_name: "base_A", finish_time: "2026-12-10T03:00:20.123456Z", compressed_size: 5_000_000 },
    { backup_name: "base_B", finish_time: "2026-12-12T03:00:20.5Z", compressed_size: 5_000_000 },
    { backup_name: "base_C", finish_time: "2026-12-15T03:00:20Z", compressed_size: 5_000_000 },
  ]);
  beforeAll(() => {
    stub(
      bin,
      "wal-g",
      `#!/bin/sh
echo "$*" >>"$STUB_STATE/walg"
case "$1" in
  backup-list) printf '%s\\n' "\${STUB_BACKUPS:-[]}" ;;
  backup-push) echo push >>"$STUB_STATE/pushes"; [ -z "\${STUB_PUSH_SLEEP:-}" ] || sleep "$STUB_PUSH_SLEEP"; [ -z "\${STUB_PUSH_FAILS:-}" ] || exit 1 ;;
  backup-fetch) mkdir -p "$2"; touch "$2/PG_VERSION" ;;
esac
`,
    );
    stub(
      bin,
      "date",
      `#!/bin/sh\ncase "$*" in *" -d "*) exec /bin/date "$@" ;; *+%s*) echo "\${STUB_NOW:-$(/bin/date +%s)}" ;; *) exec /bin/date "$@" ;; esac\n`,
    );
    // Writes down how long the service would wait for its next base backup, then stops it.
    stub(
      bin,
      "sleep",
      `#!/bin/sh\nif [ -n "\${STUB_STATE:-}" ] && [ -n "\${STUB_SLEEP_STOPS:-}" ]; then echo "$1" >"$STUB_STATE/sleep"; kill -TERM "$PPID"; else exec /bin/sleep "$@"; fi\n`,
    );
  });

  /** A run of pitr.sh on a data directory of its own and a lock of its own. */
  function setup() {
    const state = mkdtempSync(join(dir, "pitr-"));
    const pgdata = join(state, "pgdata");
    mkdirSync(pgdata);
    writeFileSync(join(pgdata, "PG_VERSION"), "18\n");
    const env = {
      PATH: `${bin}:${process.env.PATH}`,
      STUB_STATE: state,
      BACKUP_MODE: "pitr",
      WALG_FILE_PREFIX: join(state, "store"),
      PGDATA: pgdata,
      BACKUP_LOCK_DIR: join(state, "lock"),
      PGHOST: "none",
    };
    const calls = () =>
      existsSync(join(state, "walg")) ? readFileSync(join(state, "walg"), "utf8").split("\n").filter(Boolean) : [];
    const pushes = () =>
      existsSync(join(state, "pushes"))
        ? readFileSync(join(state, "pushes"), "utf8").split("\n").filter(Boolean).length
        : 0;
    return { state, pgdata, env, calls, pushes };
  }
  function pitr(args: string[], env: Record<string, string>) {
    const run = Bun.spawnSync(["sh", join(scripts, "pitr.sh"), ...args], { env, timeout: 15_000 });
    return { code: run.exitCode, out: run.stdout.toString() + run.stderr.toString() };
  }

  test("only in BACKUP_MODE=pitr, and with a bucket", () => {
    const s = setup();
    const off = pitr(["base"], { ...s.env, BACKUP_MODE: "" });
    expect(off.code).toBe(1);
    expect(off.out).toContain("BACKUP_MODE is not pitr");
    const noStorage = pitr(["base"], { ...s.env, WALG_FILE_PREFIX: "" });
    expect(noStorage.code).toBe(1);
    expect(noStorage.out).toContain("no storage");
    expect(s.calls()).toEqual([]);
    expect(pitr(["nope"], s.env).code).toBe(2);
  });

  test("a base backup pushes the data directory, then keeps as many as the retention asks", () => {
    const s = setup();
    const run = pitr(["base"], s.env);
    expect(run.code).toBe(0);
    // 14 days of one a day, and the one before the window.
    expect(s.calls()).toEqual([`backup-push ${s.pgdata}`, "delete retain FULL 15 --confirm"]);
  });

  test("how many base backups stay follows BACKUP_RETENTION_DAYS and how many a day the schedule takes", () => {
    const keep = (env: Record<string, string>) => {
      const s = setup();
      pitr(["base"], { ...s.env, ...env });
      return s.calls().find((call) => call.startsWith("delete")) ?? "";
    };
    expect(keep({ BACKUP_RETENTION_DAYS: "2", BACKUP_HOURS: "3,15" })).toBe("delete retain FULL 5 --confirm");
    expect(keep({ BACKUP_RETENTION_DAYS: "7", BACKUP_BASE_HOURS: "3", BACKUP_HOURS: "1,2,3,4" })).toBe(
      "delete retain FULL 8 --confirm",
    );
    // Never fewer than two: a retention can't take the only backup a restore has.
    expect(keep({ BACKUP_RETENTION_DAYS: "0" })).toBe("delete retain FULL 2 --confirm");
    expect(keep({ BACKUP_RETENTION_DAYS: "soon" })).toBe("delete retain FULL 15 --confirm");
  });

  test("a base backup that fails fails the run and deletes nothing", () => {
    const s = setup();
    const run = pitr(["base"], { ...s.env, STUB_PUSH_FAILS: "1" });
    expect(run.code).toBe(1);
    expect(run.out).toContain("the base backup failed");
    expect(s.calls().some((call) => call.startsWith("delete"))).toBe(false);
  });

  test("where there is no data directory it says so and pushes nothing", () => {
    const s = setup();
    rmSync(join(s.pgdata, "PG_VERSION"));
    const run = pitr(["base"], s.env);
    expect(run.code).toBe(1);
    expect(run.out).toContain("isn't a Postgres data directory");
    expect(s.pushes()).toBe(0);
  });

  test("with an age key for the dumps, nothing goes up readable: the WAL needs its own key", () => {
    const s = setup();
    const refused = pitr(["base"], { ...s.env, BACKUP_AGE_RECIPIENT: "age1test" });
    expect(refused.code).toBe(1);
    expect(refused.out).toContain("BACKUP_PITR_KEY");
    expect(s.pushes()).toBe(0);
    const allowed = pitr(["base"], { ...s.env, BACKUP_AGE_RECIPIENT: "age1test", WALG_LIBSODIUM_KEY: "ab".repeat(32) });
    expect(allowed.code).toBe(0);
    expect(s.pushes()).toBe(1);
  });

  describe.skipIf(!haveFlock)("the lock of the base backup", () => {
    /** Holds the lock as another container would: a process of its own that keeps the file locked. */
    async function hold(lockDir: string) {
      mkdirSync(lockDir, { recursive: true });
      const lock = join(lockDir, "base.lock");
      const holder = Bun.spawn(
        [
          "sh",
          "-c",
          `exec 9>>"${lock}"; flock -n 9 && echo 'pid=7 host=other since=2026-12-20T03:00:00Z' >"${lock}" && exec sleep 30`,
        ],
        { stdout: "ignore", stderr: "ignore" },
      );
      for (let i = 0; i < 100 && !(existsSync(lock) && readFileSync(lock, "utf8").includes("pid=7")); i++)
        await Bun.sleep(30);
      return holder;
    }

    test("a base backup that finds it held doesn't start, says who holds it, and exits 75", async () => {
      const s = setup();
      const holder = await hold(s.env.BACKUP_LOCK_DIR);
      try {
        const run = pitr(["base"], s.env);
        expect(run.code).toBe(75);
        expect(run.out).toContain("another base backup is running (pid=7 host=other since=2026-12-20T03:00:00Z");
        expect(s.pushes()).toBe(0);
        expect(s.calls()).toEqual([]);
        // The status shows it too.
        expect(pitr(["status"], s.env).out).toContain("a base backup is running: pid=7 host=other");
      } finally {
        holder.kill();
        await holder.exited;
      }
      // Whatever ended the holder, the lock went with it.
      expect(pitr(["status"], s.env).out).toContain("no base backup is running");
      const after = pitr(["base"], s.env);
      expect(after.code).toBe(0);
      expect(s.pushes()).toBe(1);
    });

    test("three base backups started together: one runs, two are refused", async () => {
      const s = setup();
      const env = { ...s.env, STUB_PUSH_SLEEP: "1" };
      const runs = [0, 1, 2].map(() =>
        Bun.spawn(["sh", join(scripts, "pitr.sh"), "base"], { env, stdout: "pipe", stderr: "pipe" }),
      );
      const codes = await Promise.all(runs.map((run) => run.exited));
      expect(codes.sort()).toEqual([0, 75, 75]);
      expect(s.pushes()).toBe(1);
      // Once it ends the lock is free for the next.
      expect(pitr(["base"], { ...s.env }).code).toBe(0);
      expect(s.pushes()).toBe(2);
    });
  });

  describe("the schedule", () => {
    function schedule(env: Record<string, string>, backups: string, now = at(10, 20)) {
      const s = setup();
      const run = pitr([], { ...s.env, ...env, STUB_NOW: String(now), STUB_BACKUPS: backups, STUB_SLEEP_STOPS: "1" });
      const slept = join(s.state, "sleep");
      return { ...run, pushes: s.pushes(), sleep: existsSync(slept) ? Number(readFileSync(slept, "utf8")) : null };
    }
    const NO_BACKUPS = "[]";

    test("with no base backup yet it takes one at start, then waits for 03:00 UTC", () => {
      const run = schedule({}, NO_BACKUPS);
      expect(run).toMatchObject({ pushes: 1, sleep: 16 * HOUR + 40 * 60 });
    });

    test("BACKUP_HOURS, or BACKUP_BASE_HOURS over it, are the times of the base backups", () => {
      expect(schedule({ BACKUP_HOURS: "3,15" }, NO_BACKUPS).sleep).toBe(4 * HOUR + 40 * 60);
      expect(schedule({ BACKUP_HOURS: "3,15", BACKUP_BASE_HOURS: "10:30" }, NO_BACKUPS).sleep).toBe(10 * 60);
      const wrong = schedule({ BACKUP_HOURS: "soon" }, NO_BACKUPS);
      expect(wrong.out).toContain('"soon" is not a list of times, so one base backup a day at 03:00 UTC');
      expect(wrong.sleep).toBe(16 * HOUR + 40 * 60);
    });

    test.skipIf(!haveJq)("a base backup younger than the widest wait plus 2 hours is enough at start", () => {
      const recent = JSON.stringify([{ backup_name: "base_X", finish_time: "2026-10-29T03:00:20.5Z" }]);
      expect(schedule({}, recent)).toMatchObject({ pushes: 0, sleep: 16 * HOUR + 40 * 60 });
      // 12 + 2 hours with two times a day: this one is 14 hours and 20 minutes old at 17:20.
      expect(schedule({ BACKUP_HOURS: "3,15" }, recent, at(17, 20))).toMatchObject({ pushes: 1 });
      expect(schedule({ BACKUP_HOURS: "3,15" }, recent, at(16, 59))).toMatchObject({ pushes: 0 });
    });
  });

  describe("restore", () => {
    const fetches = (s: ReturnType<typeof setup>) => s.calls().filter((call) => call.startsWith("backup-fetch"));

    test("needs to be told which moment, and not two", () => {
      const s = setup();
      const dir = join(s.state, "restored");
      expect(pitr(["restore", "--dir", dir], s.env).out).toContain("say which moment");
      const both = pitr(["restore", "--to", "2026-12-14 00:00:00", "--latest", "--dir", dir], s.env);
      expect(both.code).toBe(1);
      expect(both.out).toContain("two answers to the same question");
      expect(pitr(["restore", "--nope"], s.env).code).toBe(2);
      expect(fetches(s)).toEqual([]);
    });

    test("never writes where something already is: not the live data directory, not a folder with files", () => {
      const s = setup();
      const live = pitr(["restore", "--latest", "--dir", s.pgdata], { ...s.env, STUB_BACKUPS: BACKUPS });
      expect(live.code).toBe(1);
      expect(live.out).toContain("is the live data directory");
      const inside = pitr(["restore", "--latest", "--dir", join(s.pgdata, "sub")], { ...s.env, STUB_BACKUPS: BACKUPS });
      expect(inside.out).toContain("is the live data directory");
      const full = join(s.state, "full");
      mkdirSync(full);
      writeFileSync(join(full, "keep.txt"), "mine");
      const refused = pitr(["restore", "--latest", "--dir", full], { ...s.env, STUB_BACKUPS: BACKUPS });
      expect(refused.code).toBe(1);
      expect(refused.out).toContain("isn't empty: nothing is deleted or overwritten");
      expect(readFileSync(join(full, "keep.txt"), "utf8")).toBe("mine");
      expect(fetches(s)).toEqual([]);
    });

    describe.skipIf(!haveJq)("choosing the base backup", () => {
      const restore = (args: string[], env: Record<string, string> = {}) => {
        const s = setup();
        const out = join(s.state, "restored");
        const run = pitr(["restore", ...args, "--dir", out], { ...s.env, STUB_BACKUPS: BACKUPS, ...env });
        const conf = existsSync(join(out, "postgresql.auto.conf"))
          ? readFileSync(join(out, "postgresql.auto.conf"), "utf8")
          : "";
        return { ...run, fetches: fetches(s), conf, signal: existsSync(join(out, "recovery.signal")), dir: out };
      };

      test("to a moment: the newest base backup that had finished by then, and the WAL up to the moment", () => {
        const run = restore(["--to", "2026-12-14 12:00:00"]);
        expect(run.code).toBe(0);
        expect(run.fetches).toEqual([`backup-fetch ${run.dir} base_B`]);
        expect(run.signal).toBe(true);
        expect(run.conf).toContain(`restore_command = 'wal-g wal-fetch "%f" "%p"'`);
        expect(run.conf).toContain("recovery_target_time = '2026-12-14 12:00:00+00'");
        expect(run.conf).toContain("recovery_target_action = 'promote'");
        expect(run.out).toContain("the live database wasn't touched");
        // Fractions of a second in the bucket's times don't change which one is picked: base_B finished at 03:00:20.5.
        expect(restore(["--to", "2026-12-12 03:00:21"]).fetches[0]).toContain("base_B");
        expect(restore(["--to", "2026-12-12 03:00:20"]).fetches[0]).toContain("base_A");
        expect(restore(["--to", "2026-12-20 00:00:00"]).fetches[0]).toContain("base_C");
      });

      test("a time with a zone is read in it, and one without is UTC", () => {
        expect(restore(["--to", "2026-12-14 12:00:00-03"]).conf).toContain(
          "recovery_target_time = '2026-12-14 15:00:00+00'",
        );
        expect(restore(["--to", "2026-12-14T12:00:00Z"]).conf).toContain(
          "recovery_target_time = '2026-12-14 12:00:00+00'",
        );
      });

      test("--base picks the one asked for, --latest takes the newest and every segment, with no moment to stop at", () => {
        expect(restore(["--to", "2026-12-14 12:00:00", "--base", "base_A"]).fetches[0]).toContain("base_A");
        const latest = restore(["--latest"]);
        expect(latest.fetches[0]).toContain("base_C");
        expect(latest.conf).toContain("restore_command");
        expect(latest.conf).not.toContain("recovery_target");
        expect(latest.signal).toBe(true);
      });

      test("a moment before the first base backup, or one that isn't a time, restores nothing and says what it can reach", () => {
        const early = restore(["--to", "2026-12-01 00:00:00"]);
        expect(early.code).toBe(1);
        expect(early.out).toContain("the earliest moment a restore can reach is 2026-12-10T03:00:20.123456Z");
        const bad = restore(["--to", "yesterday-ish"]);
        expect(bad.code).toBe(1);
        expect(bad.out).toContain("isn't a time");
        const none = restore(["--latest"], { STUB_BACKUPS: "[]" });
        expect(none.out).toContain("no base backup in the bucket");
        for (const run of [early, bad, none]) expect(run.fetches).toEqual([]);
      });
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The compose file, the images and what the default install doesn't get.
describe("the files that carry the continuous backup", () => {
  /** `${inner}` as Compose reads it. */
  const placeholder = (inner: string) => `\${${inner}}`;
  const read = (file: string) => readFileSync(join(root, file), "utf8");
  type Service = {
    image?: string;
    command?: string[];
    profiles?: string[];
    user?: string;
    entrypoint?: string[];
    volumes?: string[];
    environment?: Record<string, string>;
    build?: { context: string; dockerfile: string };
  };
  const base = Bun.YAML.parse(read("docker-compose.yml")) as { services: Record<string, Service> };
  const pitr = Bun.YAML.parse(read("deploy/backup/pitr.compose.yml")) as {
    services: Record<string, Service>;
    volumes: Record<string, unknown>;
  };

  test("the default compose file has no archiving, no WAL-G and no new service: without the new variables nothing changes", () => {
    const text = read("docker-compose.yml");
    expect(text).not.toContain("archive_");
    expect(text).not.toContain("wal-g");
    expect(Object.keys(base.services)).not.toContain("backup-pitr");
    // The postgres service is the image it was.
    expect(base.services.postgres?.image).toMatch(/^pgvector\/pgvector:.*@sha256:[0-9a-f]{64}$/);
    // The backup service only gets two more values, empty or `dump` unless they are set.
    const env = base.services.backup?.environment ?? {};
    expect(env.BACKUP_HOURS).toBe(placeholder("BACKUP_HOURS:-"));
    expect(env.BACKUP_MODE).toBe(placeholder("BACKUP_MODE:-dump"));
    expect(env.BACKUP_INTERVAL_HOURS).toBe(placeholder("BACKUP_INTERVAL_HOURS:-"));
  });

  test("the override repeats the Postgres flags of the compose file, then ships the WAL", () => {
    const flags = base.services.postgres?.command ?? [];
    const mine = pitr.services.postgres?.command ?? [];
    expect(flags.length).toBeGreaterThan(3);
    expect(mine.slice(0, flags.length)).toEqual(flags);
    const added = mine.slice(flags.length).join(" ");
    expect(added).toContain("archive_mode=on");
    expect(added).toContain('archive_command=wal-g wal-push "%p"');
    expect(added).toContain("archive_timeout=");
  });

  test("the Postgres of the override is the compose file's, with WAL-G added: the same digest, so the same data directory", () => {
    const pinned = (text: string) => /pgvector\/pgvector:\S+@sha256:[0-9a-f]{64}/.exec(text)?.[0];
    expect(pinned(read("deploy/backup/Dockerfile.pitr"))).toBe(pinned(base.services.postgres?.image ?? ""));
  });

  test("the base backup reads the data directory read only, as the database's user, and holds its lock on a volume", () => {
    const service = pitr.services["backup-pitr"];
    expect(service?.user).toBe("postgres");
    expect(service?.entrypoint).toEqual(["/usr/local/bin/pitr.sh"]);
    expect(service?.profiles).toEqual(["backup"]);
    expect(service?.volumes).toContain("pgdata:/var/lib/postgresql:ro");
    expect(service?.volumes).toContain("backup-state:/var/lib/backup-state");
    expect(Object.keys(pitr.volumes)).toEqual(expect.arrayContaining(["backup-state", "pgdata-restored"]));
  });

  test("the restored server doesn't archive, is off until asked for and reads its own volume", () => {
    const service = pitr.services["postgres-restored"];
    expect(service?.profiles).toEqual(["restore"]);
    expect(service?.command).toContain("archive_mode=off");
    expect(service?.environment?.PGDATA).toBe("/restore/data");
    expect(service?.volumes).toEqual(["pgdata-restored:/restore"]);
  });

  test("the WAL goes under its own folder of the bucket, which the dumps' retention never lists", () => {
    const env = pitr.services.postgres?.environment ?? {};
    expect(env.WALG_S3_PREFIX).toContain(placeholder("BACKUP_PITR_PREFIX:-wal-g"));
    expect(env.WALG_S3_PREFIX).toContain(`\${S3_BACKUP_BUCKET:?`);
    // backup.sh lists the bucket's top level only (--max-depth 1), and the folder is none of its names.
    expect(read("deploy/backup/backup.sh")).toContain("--max-depth 1");
    expect(env.AWS_S3_FORCE_PATH_STYLE).toBe("true");
    // With an age key for the dumps, the WAL must be encrypted: compose refuses to start without BACKUP_PITR_KEY.
    expect(env.WALG_LIBSODIUM_KEY).toContain("BACKUP_PITR_KEY:?");
  });

  test("the images carry their scripts, and WAL-G is pinned and checked", () => {
    expect(read("deploy/backup/Dockerfile")).toContain(
      "COPY --chmod=755 backup.sh restore.sh schedule.sh /usr/local/bin/",
    );
    const walg = read("deploy/backup/Dockerfile.pitr");
    expect(walg).toContain("COPY --chmod=755 pitr.sh schedule.sh /usr/local/bin/");
    expect(walg).toMatch(/ARG WALG_VERSION=v\d+\.\d+\.\d+/);
    expect(walg).toMatch(/ARG WALG_SHA256_AMD64=[0-9a-f]{64}/);
    expect(walg).toMatch(/ARG WALG_SHA256_ARM64=[0-9a-f]{64}/);
    expect(walg).toContain("sha256sum -c -");
    for (const name of ["pitr.sh", "schedule.sh", "backup.sh"])
      expect(existsSync(join(root, "deploy/backup", name))).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// A real Postgres, a real WAL-G and a real S3-compatible store, through the compose files: ships the WAL, takes a base
// backup, lets a table be dropped and restores to the moment before. Opt in: it needs docker, builds the image (which
// downloads WAL-G) and starts three containers under a project name of its own.
const e2e = process.env.BACKUP_PITR_E2E === "1" && Bun.spawnSync(["docker", "info"]).exitCode === 0;
describe.skipIf(!e2e)("continuous backup and restore to a moment (real Postgres, WAL-G and S3)", () => {
  const project = `dougbot-pitr-e2e-${process.pid}`;
  const network = `${project}_default`;
  const s3 = `${project}-s3`;
  const envFile = join(dir, "e2e.env");
  const image = `${project}-postgres:test`;
  const sh = (cmd: string, env: Record<string, string> = {}) => {
    const run = Bun.spawnSync(["sh", "-c", cmd], {
      cwd: root,
      env: {
        ...process.env,
        COMPOSE_FILE: "docker-compose.yml:deploy/backup/pitr.compose.yml",
        COMPOSE_PROJECT_NAME: project,
        ...env,
      },
    });
    return { code: run.exitCode, out: run.stdout.toString() + run.stderr.toString() };
  };
  const compose = (args: string) => sh(`docker compose --env-file ${envFile} ${args}`);
  const psql = (statement: string, service = "postgres") =>
    compose(`exec -T ${service} psql -U dougbot -d dougbot -tAc "${statement}"`)
      .out.split("\n")
      .filter((line) => line && !line.includes("level=warning"))
      .join("\n")
      .trim();

  afterAll(() => {
    sh(`docker compose --env-file ${envFile} --profile restore down -v --remove-orphans`);
    sh(
      `docker rm -f ${s3}; docker network rm ${network}; docker rmi ${image} ${project}-backup; docker volume ls -q --filter name=${project}_ | xargs -r docker volume rm`,
    );
  });

  test("ships the WAL, takes a base backup and restores to the moment before a dropped table", async () => {
    writeFileSync(
      envFile,
      [
        "POSTGRES_PASSWORD=senha-de-teste",
        "POSTGRES_MEMORY=768m",
        `POSTGRES_PITR_IMAGE=${image}`,
        `S3_BACKUP_BUCKET=backups`,
        `S3_ENDPOINT=http://s3:8333`,
        "S3_PROVIDER=SeaweedFS",
        "S3_ACCESS_KEY_ID=teste",
        "S3_SECRET_ACCESS_KEY=teste",
        "COMPOSE_PROFILES=backup",
        "BACKUP_MODE=pitr",
        "BACKUP_PITR_ARCHIVE_TIMEOUT=30",
      ].join("\n"),
    );
    expect(sh(`docker network create ${network}`).code).toBe(0);
    expect(
      sh(
        `docker run -d --name ${s3} --network ${network} --network-alias s3 chrislusf/seaweedfs:latest server -s3 -dir=/data`,
      ).code,
    ).toBe(0);
    // The bucket, made with the backup image's own rclone.
    expect(sh(`docker build -q -t ${project}-backup deploy/backup`).code).toBe(0);
    let made = false;
    for (let i = 0; i < 30 && !made; i++) {
      made =
        sh(
          `docker run --rm --network ${network} --entrypoint rclone -e RCLONE_CONFIG=/dev/null -e RCLONE_S3_PROVIDER=SeaweedFS -e RCLONE_S3_ENDPOINT=http://s3:8333 -e RCLONE_S3_ACCESS_KEY_ID=teste -e RCLONE_S3_SECRET_ACCESS_KEY=teste ${project}-backup mkdir :s3:backups`,
        ).code === 0;
      if (!made) await Bun.sleep(1000);
    }
    expect(made).toBe(true);

    const up = compose("up -d --wait postgres");
    expect(up.code).toBe(0);
    expect(psql("show archive_mode")).toBe("on");
    psql(
      "create table agents (id serial, name text); insert into agents (name) select 'a' || g from generate_series(1, 500) g",
    );
    psql("select pg_switch_wal()");

    const base = compose("run --rm -T backup-pitr base");
    expect(base.code).toBe(0);
    expect(base.out).toContain("base backup done");
    expect(compose("run --rm -T backup-pitr status").out).toContain("base backups in the bucket: 1");

    // The moment to come back to, then the disaster.
    psql("insert into agents (name) select 'late' || g from generate_series(1, 100) g");
    await Bun.sleep(2000);
    const moment = psql("select to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS') || '+00'");
    expect(psql("select count(*) from agents")).toBe("600");
    await Bun.sleep(3000);
    psql("drop table agents");
    psql("select pg_switch_wal()");
    await Bun.sleep(8000);

    const restore = compose(`run --rm -T backup-pitr restore --to '${moment}'`);
    expect(restore.code).toBe(0);
    expect(restore.out).toContain("the live database wasn't touched");
    expect(compose("--profile restore up -d --wait postgres-restored").code).toBe(0);
    let recovered = "";
    for (let i = 0; i < 30 && recovered !== "600"; i++) {
      recovered = psql("select count(*) from agents", "postgres-restored");
      if (recovered !== "600") await Bun.sleep(1000);
    }
    expect(recovered).toBe("600");
    expect(psql("show archive_mode", "postgres-restored")).toBe("off");
    // The live database is as the disaster left it.
    expect(psql("select to_regclass('agents') is null")).toBe("t");

    // Replacing the live database by the restored one (SELF_HOSTING.md, Backups and restore): the old data directory
    // is moved aside, never deleted, and archiving goes on from the restored one.
    expect(compose("stop postgres-restored postgres").code).toBe(0);
    const swap = compose(
      `run --rm --no-deps --user root --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add FOWNER --entrypoint sh -v pgdata:/live backup-pitr -c 'set -e; old=/live/18/docker.before-restore-$(date -u +%Y%m%d-%H%M%S); mv /live/18/docker "$old"; cp -a /restore/data /live/18/docker; echo "kept: $old"'`,
    );
    expect(swap.out).toContain("kept: /live/18/docker.before-restore-");
    expect(swap.code).toBe(0);
    expect(compose("up -d --wait postgres").code).toBe(0);
    expect(psql("select count(*) from agents")).toBe("600");
    expect(psql("show archive_mode")).toBe("on");
    expect(psql("select pg_is_in_recovery()")).toBe("f");
    const kept = compose(
      "run --rm --no-deps --user root --cap-add DAC_OVERRIDE --entrypoint ls -v pgdata:/live backup-pitr /live/18",
    );
    expect(kept.out).toContain("docker.before-restore-");
    // A base backup of the new history is what the next restore starts from.
    expect(compose("run --rm -T backup-pitr base").code).toBe(0);
    expect(compose("run --rm -T backup-pitr status").out).toContain("base backups in the bucket: 2");
  }, 300_000);
});
