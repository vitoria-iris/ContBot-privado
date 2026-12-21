import { expect, test } from "bun:test";
import { LOCALE_CODES } from "@contobot/i18n/locale";
import { formatClock, formatTime } from "../src/lib/format";

const AT = "2026-11-14T23:43:00Z";

const read = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");

test("a message's time follows the reader's language: its day period in 12-hour ones, a padded hour in 24-hour ones", () => {
  const was = process.env.TZ;
  try {
    process.env.TZ = "UTC";
    // 23:43 and 09:05, in the afternoon's place of a 12-hour clock and the morning's.
    const MORNING = "2026-11-14T09:05:00Z";
    expect(read(formatTime("en-US", AT))).toBe("11:43 PM");
    expect(read(formatTime("en-US", MORNING))).toBe("9:05 AM");
    expect(read(formatTime("en", AT))).toBe("11:43 PM");
    expect(formatTime("en-GB", AT)).toBe("23:43");
    expect(formatTime("en-GB", MORNING)).toBe("09:05");
    expect(formatTime("pt-BR", AT)).toBe("23:43");
    expect(formatTime("pt-BR", MORNING)).toBe("09:05");
    expect(formatTime("de", AT)).toBe("23:43");
    expect(formatTime("ja", AT)).toBe("23:43");
    expect(formatTime("ja", MORNING)).toBe("09:05");
    // 12-hour clocks whose day period is not Latin, nor after the digits.
    expect(formatTime("ko", AT)).toBe("오후 11:43");
    // ICU versions differ on the period's word (下午 or 晚上); a word always stands before the clock.
    expect(formatTime("zh-TW", AT)).toMatch(/^\p{Script=Han}+11:43$/u);
    expect(formatTime("zh-Hans", AT)).toBe("23:43");
    expect(formatTime("es-MX", AT)).toMatch(/^11:43\s?p\.?\s?m\.?$/u);
  } finally {
    process.env.TZ = was;
  }
});

test("no language's time is a bare clock when it writes a day period", () => {
  for (const locale of [...LOCALE_CODES, "en-US", "ko", "zh-Hans", "zh-TW", "ar", "hi", "es-MX"]) {
    const twelve = new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions().hour12 === true;
    const parts = new Intl.DateTimeFormat(locale, { hour: twelve ? "numeric" : "2-digit", minute: "2-digit" })
      .formatToParts(new Date(AT))
      .map((p) => p.type);
    expect(parts.includes("dayPeriod")).toBe(twelve);
    expect(formatTime(locale, AT)).toBe(
      new Intl.DateTimeFormat(locale, { hour: twelve ? "numeric" : "2-digit", minute: "2-digit" }).format(new Date(AT)),
    );
  }
});

test("a gutter's clock drops only the day period: digits and their separator, never a space to wrap at", () => {
  for (const locale of [...LOCALE_CODES, "en-US", "ko", "ar", "hi", "es-MX"]) {
    const clock = formatClock(locale, AT);
    // Hours and minutes as the whole time writes them, in its digits.
    expect(formatTime(locale, AT)).toContain(clock);
    expect(clock).toMatch(/^\p{Nd}{1,2}[^\s\p{Nd}]\p{Nd}{2}$/u);
  }
  expect(formatTime("en-US", AT)).toMatch(/[AP]M$/);
  expect(formatClock("pt-BR", AT)).toBe(formatTime("pt-BR", AT));
});

test("a time made after the device changes time zone is in the new zone", () => {
  const was = process.env.TZ;
  try {
    process.env.TZ = "UTC";
    expect(formatTime("en-GB", AT)).toBe("23:43");
    process.env.TZ = "Asia/Tokyo";
    expect(formatTime("en-GB", AT)).toBe("08:43");
  } finally {
    // Assigning `undefined` leaves the text "undefined" and the process on Tokyo's clock for every file after this one:
    // an unset zone is deleted, which puts the machine's back.
    if (was === undefined) delete process.env.TZ;
    else process.env.TZ = was;
  }
});
