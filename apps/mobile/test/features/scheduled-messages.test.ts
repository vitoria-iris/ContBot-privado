import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const SRC = join(import.meta.dir, "..", "..", "src");
const src = (path: string) => readFileSync(join(SRC, path), "utf8");

describe("scheduled messages on the phone", () => {
  test("ChatScreen exposes scheduling in the composer '+' menu and opens ScheduledMessagesSheet", () => {
    const chat = src("features/chat/ChatScreen.tsx");
    expect(chat).toContain("ScheduledMessagesSheet");
    expect(chat).toContain('key: "schedule"');
    expect(chat).toContain('case "schedule"');
    expect(chat).toContain("channel.schedule.open");
    // Composer is withheld when the person lacks post permission.
    expect(chat).toContain("channel?.can?.post === false");
  });

  test("ScheduledMessagesSheet reuses DayTimePicker/logic, validates time, shows timezone and supports edit/cancel", () => {
    const sheet = src("features/chat/ScheduledMessagesSheet.tsx");
    expect(sheet).toContain("useScheduledMessages");
    expect(sheet).toContain("useScheduleMessage");
    expect(sheet).toContain("useUpdateScheduledMessage");
    expect(sheet).toContain("useCancelScheduledMessage");
    expect(sheet).toContain("DayTimePicker");
    expect(sheet).toContain("checkWhen");
    expect(sheet).toContain("isoWithOffset");
    expect(sheet).toContain("channel.schedule.timezone");
    expect(sheet).toContain("channel.schedule.status.scheduled");
    expect(sheet).toContain("channel.schedule.status.sent");
    expect(sheet).toContain("channel.schedule.status.failed");
    expect(sheet).toContain("channel.schedule.status.canceled");
    expect(sheet).toContain('t("lab.edit")');
    expect(sheet).toContain('t("common.cancel")');
  });
});
