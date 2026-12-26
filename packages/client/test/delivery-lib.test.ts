import { describe, expect, test } from "bun:test";
import { deliveryOf, deliveryTone, safeHttpLink, worstDelivery } from "../src/lib/delivery";

describe("deliveryOf", () => {
  test("only a finished, verified delivery reads verified; the unknown reads not checked", () => {
    const tone = (delivery: unknown) => {
      const d = deliveryOf({ delivery });
      return d ? deliveryTone(d) : null;
    };
    expect(tone({ state: "done", check: "verified" })).toBe("verified");
    expect(tone({ state: "stopped", check: "verified", needs: "x" })).toBe("stopped");
    expect(tone({ state: "done", check: "green" })).toBe("unchecked");
    expect(tone({ state: "done", check: "error" })).toBe("error");
    expect(deliveryOf({})).toBeNull();
    expect(worstDelivery([{ delivery: { check: "verified" } }, { delivery: { check: "error" } }, {}])).toBe("error");
  });

  test("any link but http and https is dropped", () => {
    expect(safeHttpLink("https://acme.com/a")).toBe("https://acme.com/a");
    expect(safeHttpLink("http://acme.com")).toBe("http://acme.com/");
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "file:///a", "//acme.com", "https://u:p@acme.com"])
      expect(safeHttpLink(bad)).toBeNull();
  });
});
