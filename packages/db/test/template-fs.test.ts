import { afterEach, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { rowsOf } from "../src";
import { createTestDatabase } from "./pglite";
import { readTemplate } from "./template-fs";

const opened: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  for (const each of opened.splice(0)) await each.close();
});

async function open() {
  const test = await createTestDatabase();
  opened.push(test);
  return test;
}

test("what one test database writes reaches no other, open beside it or made after it", async () => {
  const [first, second] = [await open(), await open()];
  const count = async (at: typeof first) =>
    Number(rowsOf<{ n: number }>(await at.db.execute(sql`select count(*)::int as n from users`))[0]?.n);

  await first.db.execute(sql`insert into users (id, name, email) values ('u1', 'Ana', 'ana@example.com')`);
  // Written down to the files, not only to Postgres's own memory and log.
  await first.db.execute(sql`checkpoint`);
  await first.db.execute(sql`create table only_here (id int)`);

  expect(await count(first)).toBe(1);
  expect(await count(second)).toBe(0);
  const third = await open();
  expect(await count(third)).toBe(0);
  expect(rowsOf(await third.db.execute(sql`select to_regclass('only_here') as t`))).toEqual([{ t: null }]);
  // The same row again: with bytes shared by mistake, the first one's log would be replayed here.
  await third.db.execute(sql`insert into users (id, name, email) values ('u1', 'Ana', 'ana@example.com')`);
  expect(await count(third)).toBe(1);
  expect(await count(first)).toBe(1);
}, 120_000);

test("a truncated and a grown file stay the database's own", async () => {
  const [first, second] = [await open(), await open()];
  const names = sql`select count(*)::int as n from pg_class where relkind = 'r'`;
  const before = rowsOf(await second.db.execute(names));
  await first.db.execute(
    sql`insert into users (id, name, email) select 'u' || i, 'N', i || '@example.com' from generate_series(1, 5000) i`,
  );
  await first.db.execute(sql`truncate users cascade`);
  await first.db.execute(sql`vacuum full pg_class`);
  await first.db.execute(sql`checkpoint`);
  expect(rowsOf(await first.db.execute(sql`select count(*)::int as n from users`))).toEqual([{ n: 0 }]);
  expect(rowsOf(await second.db.execute(names))).toEqual(before);
}, 120_000);

test("a damaged template is refused, not opened", () => {
  expect(() => readTemplate(new Uint8Array(1024))).toThrow("damaged");
  expect(() => readTemplate(new Uint8Array(1024).fill(65))).toThrow("damaged");
});
