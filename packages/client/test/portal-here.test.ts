import { describe, expect, test } from "bun:test";
import { eventsHere, portalHere, portalPlaced } from "../src/lib/sidebar-items";

/** The one check the web and the phone app read for the approval portal in a workspace (ADR 9001 §18). */
describe("portalHere", () => {
  test("the server has one and it is this workspace's: the portal shows", () => {
    expect(portalHere({ portal: true }, true)).toBe(true);
  });

  test("another workspace's, or none on the server: Portal says 'Em breve'", () => {
    expect(portalHere({ portal: false }, true)).toBe(false);
    expect(portalHere({ portal: true }, false)).toBe(false);
    expect(portalHere({ portal: true }, undefined)).toBe(false);
    expect(portalHere(null, undefined)).toBe(false);
  });

  test("an older server that says nothing per workspace: wherever it has one", () => {
    expect(portalHere({}, true)).toBe(true);
    expect(portalHere(undefined, true)).toBe(true);
  });
});

/** Whether Gestão has a place at all (docs/adr/doug-0031-embedded-approval-portal.md, "Off by default"). */
describe("portalPlaced", () => {
  test("only a server that says it has no portal has no place for it", () => {
    expect(portalPlaced(false)).toBe(false);
    expect(portalPlaced(true)).toBe(true);
    // Still being asked, or an older server.
    expect(portalPlaced(undefined)).toBe(true);
  });

  test("without it a routine can't wait for its events, except the one it already waits for", () => {
    const events = ["mail.received", "portal.approved", "portal.adjust_requested"] as const;
    expect(eventsHere(events, true)).toEqual([...events]);
    expect(eventsHere(events, false)).toEqual(["mail.received"]);
    expect(eventsHere(events, false, "portal.approved")).toEqual(["mail.received", "portal.approved"]);
  });
});
