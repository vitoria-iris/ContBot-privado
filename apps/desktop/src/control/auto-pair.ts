/**
 * This computer connected on its own to each workspace the person signs in to or makes
 * (docs/adr/doug-0227-computer-connects-on-sign-in.md): no card, no click. Once per workspace: one they disconnect, or
 * said Not now to in an app from before, stays that way until they allow it in Preferences. A server that was in the
 * app before this version keeps what it had: only what the person signs in to from then on connects by itself.
 */
import type { Host } from "../host/types";
import { type PairTarget, targetKey, unpairedWorkspaces, worksFor } from "./pair";
import { homeServer, type ServerWorkspaces } from "./server";
import { type DesktopStore, isPairedHome, type Snapshot } from "./store";
import { connect } from "./this-mac";

export const AUTO_PAIR_PREF = "autoPair";
/** The workspaces an app from before this one offered this computer to, with a card. */
export const PAIR_OFFERED_PREF = "pairOffered";

/** Kept across starts, so a restart in the middle of a sign-in loses nothing. */
export interface AutoPairState {
  /** Servers from before this version not read yet: what the person is signed in to there is left as it is. */
  before: string[];
  /** Workspaces (`targetKey`) never connected by the app again: connected once, or left as they were. */
  settled: string[];
}

/** A try that failed (offline, a runner that didn't start) goes again after these waits, then at the next start. */
export const RETRY_MS = [5_000, 30_000, 120_000, 600_000];

const pairedKeys = (snap: Snapshot) =>
  snap.homes
    .filter(isPairedHome)
    .map((h) => targetKey({ server: homeServer(h) ?? "", orgId: h.status?.org?.id ?? "" }));

/** `state` after reading `list`: the servers from before read once, and every workspace this computer works for. */
export function settle(state: AutoPairState, list: readonly ServerWorkspaces[], snap: Snapshot): AutoPairState {
  const read = list.filter((s) => s.offlineSince === undefined && state.before.includes(s.server));
  const had = read.flatMap((s) =>
    [s.orgs, ...(s.accounts ?? []).map((a) => a.orgs)].flat().map((o) => targetKey({ server: s.server, orgId: o.id })),
  );
  const settled = [...new Set([...state.settled, ...had, ...pairedKeys(snap)])];
  if (read.length === 0 && settled.length === state.settled.length) return state;
  return { before: state.before.filter((server) => !read.some((s) => s.server === server)), settled };
}

/** After the server's yes, how long the runner may take to pick up its token. */
const JOIN_MS = 30_000;

/** Every running home said whether it is paired: one still starting would read as a workspace not connected here. */
export const homesKnown = (snap: Snapshot) => snap.loaded && !snap.homes.some((h) => h.running && !h.status);

export interface AutoPairDeps {
  host: Pick<Host, "servers" | "workspaces" | "onWorkspaces" | "confirmPair">;
  store: DesktopStore;
  load(): AutoPairState | null;
  save(state: AutoPairState): void;
  /** The workspaces an older app offered already (`PAIR_OFFERED_PREF`). */
  offered(): string[];
  /** `target`'s server took the computer in, as `machineId`. */
  onPaired(target: PairTarget, machineId: string): void;
  retryMs?: readonly number[];
}

export interface AutoPair {
  stop(): void;
  /**
   * Another pairing is about to start (the site's This computer): resolves once none of ours is under way, and keeps
   * new ones from starting until the returned release. Two at once would share the one home left unpaired.
   */
  hold(): Promise<() => void>;
}

/**
 * Resolves once this computer's own list says it works for `orgId`: until then its home still reads as unpaired, and
 * the next pairing would take that home over. Rejects after `ms`.
 */
export function joined(store: DesktopStore, server: string, orgId: string, ms = JOIN_MS): Promise<void> {
  const is = () => worksFor(store.getSnapshot(), server, orgId);
  return new Promise((resolve, reject) => {
    if (is()) return resolve();
    const timer = setTimeout(() => {
      off();
      reject(new Error("timeout"));
    }, ms);
    const off = store.subscribe(() => {
      if (!is()) return;
      clearTimeout(timer);
      off();
      resolve();
    });
  });
}

/** Watches the workspaces the person is signed in to and connects this computer to the new ones. */
export function startAutoPair(deps: AutoPairDeps): AutoPair {
  const { host, store, retryMs = RETRY_MS } = deps;
  const tries = new Map<string, { failed: number; at: number }>();
  let stopped = false;
  let running = false;
  let again = false;
  let waitsForHomes = false;
  let holds = 0;
  let pairing: Promise<void> = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const stateNow = async (): Promise<AutoPairState> => {
    const kept = deps.load();
    if (kept) return kept;
    const first = { before: (await host.servers()).servers, settled: deps.offered() };
    deps.save(first);
    return first;
  };

  const pair = async (target: PairTarget) => {
    const key = targetKey(target);
    try {
      const { userCode } = await connect({ store }, target.orgId, target.server);
      const machineId = userCode ? await host.confirmPair(target.server, target.orgId, userCode) : null;
      if (machineId) await joined(store, target.server, target.orgId);
      const state = await stateNow();
      deps.save({ ...state, settled: [...new Set([...state.settled, key])] });
      tries.delete(key);
      if (machineId) deps.onPaired(target, machineId);
    } catch {
      const failed = (tries.get(key)?.failed ?? 0) + 1;
      const wait = retryMs[failed - 1];
      tries.set(key, { failed, at: wait === undefined ? Number.POSITIVE_INFINITY : Date.now() + wait });
    }
  };

  const pass = async () => {
    const before = await stateNow();
    const list = await host.workspaces();
    const snap = store.getSnapshot();
    waitsForHomes = !homesKnown(snap);
    if (waitsForHomes) return;
    const state = settle(before, list, snap);
    if (state !== before) deps.save(state);
    // One not answering now is asked when it does.
    const reached = list.filter((s) => s.offlineSince === undefined && !state.before.includes(s.server));
    const due = unpairedWorkspaces(reached, snap).filter((t) => !state.settled.includes(targetKey(t)));
    for (const target of due) {
      if (stopped || holds > 0) return;
      if ((tries.get(targetKey(target))?.at ?? 0) > Date.now()) continue;
      pairing = pair(target);
      await pairing;
    }
    const next = Math.min(...due.map((t) => tries.get(targetKey(t))?.at ?? Number.POSITIVE_INFINITY));
    if (timer) clearTimeout(timer);
    timer = Number.isFinite(next) && !stopped ? setTimeout(look, Math.max(0, next - Date.now())) : null;
  };

  /** One pass at a time; asked meanwhile, one more follows. */
  function look() {
    if (stopped || holds > 0) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    void pass()
      .catch(() => {})
      .finally(() => {
        running = false;
        if (!again) return;
        again = false;
        look();
      });
  }

  const offs = [
    host.onWorkspaces(look),
    store.subscribe(() => {
      if (waitsForHomes && homesKnown(store.getSnapshot())) look();
    }),
  ];
  look();
  return {
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      for (const off of offs) off();
    },
    hold: async () => {
      holds += 1;
      await pairing;
      let held = true;
      return () => {
        if (!held) return;
        held = false;
        holds -= 1;
        look();
      };
    },
  };
}
