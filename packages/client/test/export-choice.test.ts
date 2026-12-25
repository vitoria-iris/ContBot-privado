import { describe, expect, test } from "bun:test";
import type { MigrationBundle } from "../src/api/types";
import {
  chooseExport,
  EVERYTHING,
  type ExportPart,
  emptyExport,
  exportCount,
  ownCount,
} from "../src/lib/export-choice";

const skill = (name: string) => ({ key: name, markdown: `---\nname: ${name}\ndescription: x\n---\n\nbody\n` });
const agent = (key: string, skills: string[]) => ({
  key,
  name: key,
  handle: key,
  role: "",
  instructions: "",
  model: null,
  appearance: {},
  skills,
});
const routine = (key: string, of: string, channel: string | null) => ({
  key,
  name: key,
  agent: of,
  prompt: "p",
  channel,
  trigger: { cron: "0 9 * * *", timezone: null },
});
const channel = (key: string, agents: string[]) => ({
  key,
  name: key,
  topic: "",
  agents: agents.map((a) => ({ key: a, autoReply: true })),
});
const note = (key: string, of: string | null) => ({ key, agent: of, kind: "fact" as const, title: key, content: key });

const bundle: MigrationBundle = {
  format: "agenteschat.bundle",
  version: 1,
  source: { app: "agenteschat", ref: "org", name: "Acme", files: [] },
  agents: [agent("ana", ["ana-only", "both"]), agent("bia", ["bia-only", "both"])],
  skills: [skill("ana-only"), skill("bia-only"), skill("both"), skill("nobody")],
  channels: [channel("general", ["ana", "bia"]), channel("bia-room", ["bia"]), channel("empty", [])],
  routines: [routine("ana-general", "ana", "general"), routine("ana-dm", "ana", null), routine("bia-dm", "bia", null)],
  notes: [note("team", null), note("of-ana", "ana"), note("of-bia", "bia")],
  todo: [],
  leftOut: [
    { kind: "file", label: "bia-only/a.md" },
    { kind: "file", label: "both/a.md" },
    { kind: "routine", label: "on an event" },
  ],
};

const keys = (list: { key: string }[]) => list.map((x) => x.key);
const without = (agents: string[] = [], parts: ExportPart[] = []) =>
  chooseExport(bundle, { agents: new Set(agents), parts: new Set(parts) });

describe("what goes in the export file", () => {
  test("with everything checked the file is the server's bundle, untouched", () => {
    expect(chooseExport(bundle, EVERYTHING)).toBe(bundle);
  });

  test("an agent left out takes what is only theirs, never what is shared or nobody's", () => {
    const out = without(["bia"]);
    expect(keys(out.agents)).toEqual(["ana"]);
    expect(keys(out.skills)).toEqual(["ana-only", "both", "nobody"]);
    expect(keys(out.channels)).toEqual(["general", "empty"]);
    expect(out.channels[0]?.agents).toEqual([{ key: "ana", autoReply: true }]);
    expect(keys(out.routines)).toEqual(["ana-general", "ana-dm"]);
    expect(keys(out.notes)).toEqual(["team", "of-ana"]);
    expect(out.leftOut).toEqual([{ kind: "file", label: "both/a.md" }]);
    expect(JSON.stringify(out)).not.toContain('"bia');
  });

  test("each kind unchecked is not in the file", () => {
    const noSkills = without([], ["skill"]);
    expect(noSkills.skills).toEqual([]);
    expect(noSkills.agents.map((a) => a.skills)).toEqual([[], []]);
    expect(noSkills.leftOut).toEqual([{ kind: "routine", label: "on an event" }]);
    expect(without([], ["routine"]).routines).toEqual([]);
    expect(without([], ["routine"]).leftOut.map((l) => l.kind)).toEqual(["file", "file"]);
    expect(without([], ["note"]).notes).toEqual([]);
    expect(without([], ["channel"]).channels).toEqual([]);
  });

  test("without groups, a routine that posts in one stays behind", () => {
    expect(keys(without([], ["channel"]).routines)).toEqual(["ana-dm", "bia-dm"]);
  });

  test("a group a chosen routine posts in comes, even with no chosen agent in it", () => {
    const posting = { ...bundle, routines: [routine("ana-there", "ana", "bia-room")] };
    const out = chooseExport(posting, { agents: new Set(["bia"]), parts: new Set() });
    expect(keys(out.routines)).toEqual(["ana-there"]);
    expect(out.channels.find((c) => c.key === "bia-room")?.agents).toEqual([]);
  });

  test("nothing chosen makes no file", () => {
    expect(emptyExport(without(["ana", "bia"], ["skill", "channel", "routine", "note"]))).toBe(true);
    // The workspace's own memory still goes with no agent.
    expect(emptyExport(without(["ana", "bia"]))).toBe(false);
  });

  test("counts", () => {
    expect(exportCount(bundle, "agent")).toBe(2);
    expect(exportCount(bundle, "skill")).toBe(4);
    expect([
      ownCount(bundle, "ana", "skill"),
      ownCount(bundle, "ana", "routine"),
      ownCount(bundle, "ana", "note"),
    ]).toEqual([2, 2, 1]);
  });
});
