import { expect, test } from "bun:test";
import { EXTENSION_STORE_ID } from "@contobot/i18n/brand";
import { extensionFrameCsp } from "../src/app";

// docs/adr/doug-0078-browser-extension.md: only the named extensions frame the app's pages; no site ever does.
test("the side panel's extensions, and nobody else, may frame the app", () => {
  const id = "abcdefghijklmnopabcdefghijklmnop";
  const csp = extensionFrameCsp([id], false);
  expect(csp).toStartWith(`frame-ancestors chrome-extension://${id}; `);
  expect(csp?.split(";")[0]).not.toContain("https:");
  expect(csp).toContain("base-uri 'self'");
  expect(extensionFrameCsp([], false)).toBeNull();
  expect(extensionFrameCsp(undefined, false)).toBeNull();
  // Development: any extension loaded unpacked (its id comes from its folder).
  expect(extensionFrameCsp(undefined, true)).toStartWith("frame-ancestors chrome-extension:; ");
});

test("ContoBot's own extension frames the app by default: the one its manifest's key gives, and the store's once there", async () => {
  const { CONTOBOT_EXTENSION_ID, envVars } = await import("@contobot/config");
  const accepted = envVars.BROWSER_EXTENSION_IDS.schema.parse(undefined);
  expect(accepted).toEqual([EXTENSION_STORE_ID, CONTOBOT_EXTENSION_ID].filter(Boolean));
  // The original project's extensions are other people's software here.
  expect(accepted).not.toContain("faacnnilogpdgohkdemnppmmbfjnfkgf");
  expect(accepted).not.toContain("hildbhfekmjjhjfbhcjoofmmgnckbjnj");
  const manifest = (await Bun.file(new URL("../../extension/static/manifest.json", import.meta.url)).json()) as {
    key: string;
  };
  const digest = new Bun.CryptoHasher("sha256").update(Buffer.from(manifest.key, "base64")).digest("hex").slice(0, 32);
  const id = [...digest].map((c) => String.fromCharCode(97 + Number.parseInt(c, 16))).join("");
  expect(id).toBe(CONTOBOT_EXTENSION_ID);
});
