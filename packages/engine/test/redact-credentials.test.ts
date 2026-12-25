import { expect, test } from "bun:test";
import { redactCommon } from "@contobot/adapters";
import { mulberry32 } from "@contobot/ui/testing/property";
import { maskCredentials, redactCredentials } from "../src/tool-detail";

test("credentials are masked just as with the address rule always tried, and a long dotted name is read at once", () => {
  const USERINFO = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/?#@'"]+@/gi;
  const OPTION =
    /(?<!\S)(--?[\w-]*(?:password|passwd|secret|token|api[_-]?key)[\w-]*\s+)("[^"]*"|'[^']*'|[^\s"'-]\S*)/gi;
  const whole = (text: string) =>
    redactCommon(maskCredentials(text).replace(USERINFO, "$1***@")).replace(OPTION, "$1***");
  const pieces = [
    ..."@@:/ \n'\"a.-9_é",
    "://",
    "://",
    "postgres://",
    "ada:secret",
    "@db/x",
    "--password ",
    "token=",
    "-k",
  ];
  const rand = mulberry32(13);
  let masked = 0;
  for (let n = 0; n < 40_000; n++) {
    let text = "";
    for (let k = Math.floor(rand() * 10); k >= 0; k--) text += pieces[Math.floor(rand() * pieces.length)];
    const want = whole(text);
    if (want !== text) masked++;
    if (redactCredentials(text) !== want) expect({ text, out: redactCredentials(text) }).toEqual({ text, out: want });
  }
  expect(masked).toBeGreaterThan(5000);
  expect(redactCredentials("connect postgres://ada:secret@db/x failed")).toBe("connect postgres://***@db/x failed");

  const name = "a.".repeat(200_000);
  const started = performance.now();
  expect(redactCredentials(name)).toBe(name);
  // The address rule starts again at each part of the name: half a minute.
  expect(performance.now() - started).toBeLessThan(4000);
});
