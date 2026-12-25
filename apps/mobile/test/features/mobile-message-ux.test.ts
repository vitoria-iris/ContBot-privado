import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../../..");
const mobileSrc = resolve(here, "../../src");

function readMobile(rel: string): string {
  return readFileSync(resolve(mobileSrc, rel), "utf8");
}

function readRepo(rel: string): string {
  return readFileSync(resolve(repoRoot, rel), "utf8");
}

describe("mobile hybrid Vidro message UX", () => {
  test("parses Markdown horizontal dividers in logic.ts and renders hairline dividers in MessageText.tsx", () => {
    const logic = readMobile("features/chat/logic.ts");
    const messageText = readMobile("features/chat/MessageText.tsx");

    expect(logic).toContain('| { kind: "divider" }');
    expect(logic).toContain('out.push({ kind: "divider" });');
    expect(messageText).toContain('case "divider":');
    expect(messageText).toContain("StyleSheet.hairlineWidth");
  });

  test("engine says when a visual block fits where show_block is offered, and in show_block's description", () => {
    // system[0] names no tool (docs/adr/doug-0142): the trigger is said with the capabilities it belongs to.
    const capabilitiesTs = readRepo("packages/engine/src/capabilities.ts");
    const blocksTs = readRepo("packages/engine/src/blocks.ts");

    expect(capabilitiesTs).toContain("`show_block` (`channel_draft`, `compare`, `checklist`, `meeting_actions`)");
    expect(blocksTs).toContain("an email/WhatsApp/post draft with `channel_draft`");
    expect(blocksTs).toContain(
      '{"type":"channel_draft","channel":"email|linkedin|whatsapp","from","to","subject","attachment","tones":[{"label","text"}],"text","editable":true}',
    );
  });
});
