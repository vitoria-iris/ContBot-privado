import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq, schema } from "@contobot/db";
import { browserPlacePrompt } from "../src/browser/tools";
import { type Fixture, setup } from "./fixtures";

let f: Fixture;
beforeAll(async () => {
  f = await setup();
});
afterAll(async () => {
  await f.close();
});

test("an agent reads where sites place its browser, so it never passes that country's prices off as its person's", async () => {
  const [machine] = await f.db
    .insert(schema.machines)
    .values({ orgId: f.org.id, name: "Shared", pairedByUserId: f.owner.id, kind: "managed" })
    .returning();
  const id = machine?.id ?? "";
  const at = new Date().toISOString();
  await f.db
    .update(schema.machines)
    .set({ egress: { ip: "203.0.113.7", country: "ES", at } })
    .where(eq(schema.machines.id, id));
  const line = await browserPlacePrompt(f.db, id);
  expect(line).toContain("Sites see your browser in Spain");
  expect(line).toContain("set their own place and currency");
  // No country seen, no address now, or no computer: nothing is said.
  await f.db
    .update(schema.machines)
    .set({ egress: { ip: "203.0.113.7", at } })
    .where(eq(schema.machines.id, id));
  expect(await browserPlacePrompt(f.db, id)).toBe("");
  await f.db
    .update(schema.machines)
    .set({ egress: { ip: null, country: "ES", at } })
    .where(eq(schema.machines.id, id));
  expect(await browserPlacePrompt(f.db, id)).toBe("");
  expect(await browserPlacePrompt(f.db, null)).toBe("");
});
