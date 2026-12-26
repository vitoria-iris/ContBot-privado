import { describe, expect, test } from "bun:test";
import { ACCOUNTS_PROTOCOL, BRAIN_PROTOCOL } from "@contobot/adapters";
import { accountUnavailable, claudeCodeAvailability } from "../src/brains/claude-code";
import type { MachineStatus } from "../src/machine-hub";
import { RunnerOutdatedError } from "../src/machine-tasks";
import { noteUpdateWay } from "../src/runner-update";

const status = (over: Partial<MachineStatus> = {}): MachineStatus => ({
  id: "m1",
  orgId: "org",
  name: "Workspace",
  online: true,
  execAllowed: true,
  os: "linux",
  protocol: BRAIN_PROTOCOL - 1,
  executors: {},
  ...over,
});
const ACCOUNT = { id: "acc", label: "Claude", status: "active" as const };

const said = (event: unknown) => (event as { message?: string } | null)?.message ?? "";

describe("a computer too old for something says how it gets its update", () => {
  test("the workspace's own computer updates by itself: never the command its runner refuses", () => {
    const managed = status({ kind: "managed" });
    for (const line of [
      said(claudeCodeAvailability(managed)),
      said(accountUnavailable({ ...managed, protocol: ACCOUNTS_PROTOCOL - 1 }, ACCOUNT, "claude_code")),
      new RunnerOutdatedError("Workspace", false, managed).message,
      new RunnerOutdatedError("Workspace", true, managed).message,
    ]) {
      expect(line).toContain("It updates by itself, so try again later.");
      expect(line).not.toContain("dougbot-runner update");
    }
  });

  test("a computer set up for all its agents, or this server's own, updates with the install command as root", () => {
    for (const s of [status({ executors: { mode: "system" } }), status({ kind: "host" })]) {
      const line = said(claudeCodeAvailability(s));
      expect(line).toContain("running the install command again, as root");
      expect(line).not.toContain("dougbot-runner update");
    }
  });

  test("a connected computer: its owner runs the update command", () => {
    expect(said(claudeCodeAvailability(status({ kind: "connected" })))).toContain(
      "Its owner updates the ContoBot app there, or runs `dougbot-runner update`.",
    );
    expect(new RunnerOutdatedError("MacBook", false, null).message).toContain("`dougbot-runner update`");
  });
});

test("the note of an agent waiting for the update says the way that computer has", () => {
  const way = (over: Partial<Parameters<typeof noteUpdateWay>[0]> = {}) =>
    noteUpdateWay({ kind: "connected", os: "windows", protocol: 80, executors: { app: true }, ...over });
  expect(way()).toBe("app");
  // Connected from the terminal.
  expect(way({ os: "linux", executors: {} })).toBe("command");
  // One that runs every agent as its own user, and this server's own.
  expect(way({ os: "linux", executors: { mode: "system" } })).toBe("installer");
  expect(way({ kind: "host", os: "linux", executors: {} })).toBe("installer");
  // The workspace's own computer updates by itself: nothing for a person to do.
  expect(way({ kind: "managed", os: "linux", executors: { mode: "system" } })).toBeNull();
});
