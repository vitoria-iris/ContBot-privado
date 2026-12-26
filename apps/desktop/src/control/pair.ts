/**
 * Pairing this computer from the app itself, the Cloud included. A workspace the person is signed in to: the app on its
 * own after sign-in (`auto-pair.ts`), or Preferences › This Mac, with the main window's session, which confirms the
 * runner's code. A pair link from the web (`agenteschat://pair`, checked in `deep-link.ts`): the runner asks with the
 * link, and the link's maker lets it in on the web, once the person confirmed in the app.
 */
import { normalizeUserCode } from "@contobot/client/lib/machines";
import type { Host } from "../host/types";
import { siteApi } from "./devices";
import { appServer, homeServer, type ServerWorkspaces } from "./server";
import { type DesktopStore, isPairedHome, isRefusedHome, isUnpairedHome, type Snapshot } from "./store";
import { connect, type PairTools, whenPaired } from "./this-mac";

/** A workspace this computer could work for: connected once after sign-in, and listed in Preferences. */
export interface PairTarget {
  server: string;
  orgId: string;
  name: string;
  logo: string | null;
}

/** What a pair link's server says about it (`pair_link_info`); `computer`: this computer's own name, when known. */
export interface LinkInfo {
  /** The workspace's id; null from a server that doesn't say it. */
  orgId: string | null;
  org: string;
  by: string;
  kind: "computer" | "server";
  expiresAt: string;
  computer: string | null;
}

export const targetKey = (t: Pick<PairTarget, "server" | "orgId">) => `${t.server} ${t.orgId}`;

// DougBot: Rust hands the link over with the app's own scheme (deep-link.ts `pair_url`); the other one is still read.
const PAIR_LINK = /^(?:contobot|contbot|dougbot|agenteschat):\/\/pair\/?\?(.*)$/i;

/** `contobot://pair?server=&link=` as Rust hands it over: the server and the code as stored (`ABCDEFGH`). */
export function parsePairLink(raw: string): { server: string; code: string } | null {
  const query = PAIR_LINK.exec(raw.trim())?.[1];
  if (query === undefined) return null;
  const fields = new URLSearchParams(query);
  const server = appServer(fields.get("server") ?? "");
  const code = normalizeUserCode(fields.get("link") ?? "");
  return server && code.length === 8 ? { server, code } : null;
}

/**
 * The workspaces this computer could work for and doesn't yet: signed in there, on a server where agents may work
 * here, and the person may pair a computer with it.
 */
export function unpairedWorkspaces(list: readonly ServerWorkspaces[], snap: Snapshot): PairTarget[] {
  const paired = new Set(
    snap.homes
      .filter(isPairedHome)
      .map((h) => targetKey({ server: homeServer(h) ?? "", orgId: h.status?.org?.id ?? "" })),
  );
  return list.flatMap((s) =>
    s.signedIn && s.agentsHere
      ? s.orgs
          .filter((o) => o.pair && !paired.has(targetKey({ server: s.server, orgId: o.id })))
          .map((o) => ({ server: s.server, orgId: o.id, name: o.name, logo: o.logo }))
      : [],
  );
}

/**
 * Pairs this computer with `target`'s workspace using the main window's session there: the runner's code, confirmed
 * by the app. The person already said yes in the app's own dialog (Preferences).
 */
export async function pairWithSession(host: Host, store: DesktopStore, target: PairTarget) {
  const { userCode } = await connect({ store }, target.orgId, target.server);
  if (userCode) await siteApi(host, target.server).machines.confirmDevice(target.orgId, userCode, {});
}

/** This computer works for the link's workspace already (a home the server didn't refuse): nothing to ask it again. */
export const worksFor = (snap: Snapshot, server: string, orgId: string | null) =>
  orgId !== null &&
  snap.homes.some(
    (h) => isPairedHome(h) && !isRefusedHome(h) && homeServer(h) === server && h.status?.org?.id === orgId,
  );

/** How a link pairing ended badly: `pair.failed`'s code. */
export type LinkFailure = "expired" | "denied" | "network" | "internal" | "link_invalid";

/**
 * Pairs this computer with a connect link: a home of its own (one left unpaired, or a new one), then the runner asks
 * the server with the link and waits for the link's maker; once in, the tools the person chose. `done` resolves with
 * the workspace's name, or rejects with a `LinkFailure`; `cancel` stops waiting.
 */
export async function pairWithLink(store: DesktopStore, server: string, code: string, tools: Partial<PairTools> = {}) {
  const homeId = store.getSnapshot().homes.find(isUnpairedHome)?.homeId ?? (await store.addHome());
  let stop = () => {};
  const done = new Promise<string>((resolve, reject) => {
    const off = store.onEvent((id, event) => {
      if (id !== homeId) return;
      if (event.kind === "pair.done") {
        off();
        resolve(event.org.name);
      } else if (event.kind === "pair.failed") {
        off();
        reject(new Error(event.code));
      }
    });
    stop = () => {
      off();
      reject(new Error("canceled"));
    };
  });
  // The caller may never look at `done` after a cancel.
  done.catch(() => {});
  whenPaired(store, homeId, tools);
  try {
    await store.request(homeId, { type: "pair.start", server, link: code });
  } catch (err) {
    stop();
    throw err;
  }
  return {
    done,
    cancel: async () => {
      stop();
      await store.request(homeId, { type: "pair.cancel" }).catch(() => {});
    },
  };
}
