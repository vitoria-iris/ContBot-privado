import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  AGENT_DESKTOP_SHA256,
  AGENT_DESKTOP_VERSION,
  agentDesktopUrl,
} from "../../packages/adapters/src/machine-protocol";

const script = readFileSync(path.join(import.meta.dir, "verificar-tela.ps1"), "utf8");

test("downloads the same agent-desktop the app pins, from the same address", () => {
  expect(script).toContain(`$Versao = '${AGENT_DESKTOP_VERSION}'`);
  for (const target of ["x86_64-pc-windows-msvc", "aarch64-pc-windows-msvc"] as const) {
    expect(script).toMatch(new RegExp(`'${target}'\\s+= '${AGENT_DESKTOP_SHA256[target]}'`));
    const url = script.match(/\$url = "(.+)"/)?.[1]?.replaceAll("$Versao", AGENT_DESKTOP_VERSION);
    expect(url?.replace("$alvo", target)).toBe(agentDesktopUrl(target));
  }
});

test("keeps the mark Windows PowerShell 5.1 needs to read the accents", () => {
  expect(script.charCodeAt(0)).toBe(0xfeff);
});
