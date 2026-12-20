import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

test("ContoBot Compose has no automatic updater or Docker socket", () => {
  const file = readFileSync(new URL("../docker-compose.yml", import.meta.url), "utf8");
  const compose = Bun.YAML.parse(file) as { services: Record<string, unknown> };
  expect(compose.services).not.toHaveProperty("updater");
  expect(file).not.toContain("docker.sock");
  expect(file).not.toContain("updater-script");
});
