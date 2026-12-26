import { afterEach, describe, expect, test } from "bun:test";
import { type AutoPairDeps, type AutoPairState, startAutoPair } from "../src/control/auto-pair";
import type { ServerWorkspaces } from "../src/control/server";
import { DesktopStore, pairedHomes } from "../src/control/store";
import { FAKE_SERVER } from "../src/dev/fake-runner";
import { createFakeHost } from "../src/host/fake";
import { until } from "./until";

const NORTE = { id: "o-norte", name: "Estúdio Norte", logo: null, unread: 0, waiting: 0, pair: true };
const KEY = `${FAKE_SERVER} o-norte`;
const server = (over: Partial<ServerWorkspaces> = {}): ServerWorkspaces => ({
  server: FAKE_SERVER,
  signedIn: true,
  agentsHere: true,
  orgs: [NORTE],
  ...over,
});
const signedOut = server({ signedIn: false, orgs: [] });

const ends: (() => void)[] = [];
afterEach(() => {
  for (const end of ends.splice(0)) end();
});

/** The watcher over the fake app: `read` is the workspaces' next answer, as after a sign-in. */
function watch(
  first: ServerWorkspaces[],
  options: { servers?: string[]; state?: AutoPairState; offered?: string[]; fail?: number } = {},
) {
  const host = createFakeHost("popover", "selfhost");
  const store = new DesktopStore(host, {});
  const stopStore = store.start();
  const changed = new Set<() => void>();
  const real = host.confirmPair;
  let list = first;
  let fail = options.fail ?? 0;
  const seen = { state: options.state ?? null, asked: 0, paired: [] as string[] };
  const deps: AutoPairDeps = {
    host: {
      servers: async () => ({ current: null, servers: options.servers ?? [] }),
      workspaces: async () => list,
      onWorkspaces: (cb) => {
        changed.add(cb);
        return () => changed.delete(cb);
      },
      confirmPair: async (...args) => {
        seen.asked += 1;
        if (fail-- > 0) throw "offline";
        return real(...args);
      },
    },
    store,
    load: () => seen.state,
    save: (state) => {
      seen.state = state;
    },
    offered: () => options.offered ?? [],
    onPaired: (target, machineId) => {
      expect(machineId).toBeTruthy();
      seen.paired.push(target.orgId);
    },
    retryMs: [10, 10],
  };
  const start = () => {
    const auto = startAutoPair(deps);
    ends.push(auto.stop);
    return auto;
  };
  const auto = start();
  ends.push(() => {
    stopStore();
    for (const runner of host.runners.values()) runner.stop();
  });
  const read = (next: ServerWorkspaces[]) => {
    list = next;
    for (const cb of changed) cb();
  };
  const works = () => pairedHomes(store.getSnapshot()).some((h) => h.status?.org?.id === "o-norte");
  return { store, seen, read, works, auto, start };
}
const settledOn = (seen: { state: AutoPairState | null }) => seen.state?.settled.includes(KEY) === true;
/** Long enough for a pass, and a pairing if there were one. */
const quiet = () => new Promise((resolve) => setTimeout(resolve, 300));

describe("this computer connects by itself", () => {
  test("a new account on a server: paired with no click, commands on, once", async () => {
    const w = watch([]);
    w.read([server()]);
    await until(w.works);
    expect(w.seen.paired).toEqual(["o-norte"]);
    const norte = () => pairedHomes(w.store.getSnapshot()).find((h) => h.status?.org?.id === "o-norte");
    await until(() => norte()?.access?.tools.commands === true);
    w.read([server({ orgs: [{ ...NORTE, unread: 2 }] })]);
    await quiet();
    expect(w.seen.asked).toBe(1);
  });

  test("disconnected by the person: it stays disconnected, after a restart too", async () => {
    const w = watch([]);
    w.read([server()]);
    await until(w.works);
    const home = pairedHomes(w.store.getSnapshot()).find((h) => h.status?.org?.id === "o-norte");
    await w.store.removeHome(home?.homeId ?? "");
    w.auto.stop();
    w.start();
    await quiet();
    expect(w.works()).toBe(false);
    expect(w.seen.asked).toBe(1);
  });

  test("signed in while the app was closed or restarting: connected at the next start", async () => {
    const w = watch([server()], { state: { before: [], settled: [] } });
    await until(w.works);
    expect(w.seen.paired).toEqual(["o-norte"]);
  });

  test("an app updated to this version leaves what was signed in as it was, even read late", async () => {
    const w = watch([], { servers: [FAKE_SERVER] });
    w.read([server({ offlineSince: 1 })]);
    await quiet();
    w.read([server()]);
    await until(() => settledOn(w.seen));
    await quiet();
    expect(w.seen.asked).toBe(0);
    // A workspace made there afterwards connects.
    const nova = { ...NORTE, id: "o-norte-2", name: "Nova" };
    w.read([server({ orgs: [NORTE, nova] })]);
    await until(() => w.seen.asked > 0);
  });

  test("an updated app signed out there: the next sign-in connects, unless the old card got Not now", async () => {
    const w = watch([signedOut], { servers: [FAKE_SERVER] });
    await until(() => w.seen.state?.before.length === 0);
    w.read([server()]);
    await until(w.works);

    const no = watch([], { offered: [KEY] });
    no.read([server()]);
    await quiet();
    expect(no.seen.asked).toBe(0);
  });

  test("a try that failed goes again, and says it connected only once", async () => {
    const w = watch([], { fail: 1 });
    w.read([server()]);
    await until(w.works);
    expect(w.seen.asked).toBe(2);
    expect(w.seen.paired).toEqual(["o-norte"]);
  });

  test("two new workspaces at once: each gets a home of its own", async () => {
    const w = watch([]);
    const orgs = () => pairedHomes(w.store.getSnapshot()).map((h) => h.status?.org?.id);
    await until(() => orgs().includes("org_horizonte"));
    const old = pairedHomes(w.store.getSnapshot()).find((h) => h.status?.org?.id === "org_horizonte");
    await w.store.removeHome(old?.homeId ?? "");
    w.seen.state = { before: [], settled: [] };
    w.read([server({ orgs: [NORTE, { ...NORTE, id: "org_horizonte", name: "Horizonte" }] })]);
    await until(() => w.seen.paired.length === 2);
    expect(w.seen.paired).toEqual(["o-norte", "org_horizonte"]);
    expect(orgs()).toEqual(expect.arrayContaining(["o-norte", "org_horizonte"]));
  });

  test("the site pairs this computer itself: ours waits until it is done", async () => {
    const w = watch([]);
    const release = await w.auto.hold();
    w.read([server()]);
    await quiet();
    expect(w.seen.asked).toBe(0);
    release();
    await until(w.works);
    expect(w.seen.asked).toBe(1);
  });

  test("never where agents can't work here or the person may not connect a computer", async () => {
    const w = watch([]);
    w.read([server({ agentsHere: false })]);
    await quiet();
    w.read([server({ orgs: [{ ...NORTE, pair: false }] })]);
    await quiet();
    expect(w.seen.asked).toBe(0);
  });
});
