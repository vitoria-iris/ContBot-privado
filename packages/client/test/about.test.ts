import { describe, expect, test } from "bun:test";
import type { AuthConfig } from "../src/api/types";
import { aboutSource, PUBLIC_SOURCE_URL, selfHosted, showsAbout } from "../src/lib/about";

const ARCHIVE = "https://contobot.example.com/source/dougbot-source-abc.tar.gz";
const server = (extra: Partial<AuthConfig>): AuthConfig => ({
  socialProviders: { google: false, github: false },
  signupOpen: false,
  firstRun: false,
  ...extra,
});

describe("showsAbout", () => {
  test("a self-hosted server", () => {
    expect(showsAbout(server({ cloud: false }))).toBe(true);
    expect(showsAbout(server({}))).toBe(true);
  });

  test("the Cloud with its source archive", () => {
    expect(showsAbout(server({ cloud: true, sourceDownload: ARCHIVE }))).toBe(true);
  });

  test("the Cloud with no source archive", () => {
    expect(showsAbout(server({ cloud: true, sourceDownload: null }))).toBe(true);
    // What is only for self-hosting stays off there.
    expect(selfHosted(server({ cloud: true, sourceDownload: null }))).toBe(false);
  });

  test("only the server's config is waited for", () => {
    expect(showsAbout(undefined)).toBe(false);
  });
});

describe("aboutSource", () => {
  test("what the server says: its archive, or its SOURCE_URL", () => {
    expect(aboutSource({ sourceUrl: ARCHIVE }, server({ sourceDownload: ARCHIVE }))).toBe(ARCHIVE);
    expect(aboutSource({ sourceUrl: "https://git.example.com/fork" }, server({ cloud: true }))).toBe(
      "https://git.example.com/fork",
    );
  });

  test("never empty once the server answered, or failed to", () => {
    expect(aboutSource({}, server({}))).toBe(PUBLIC_SOURCE_URL);
    expect(aboutSource({ sourceUrl: "" }, undefined)).toBe(PUBLIC_SOURCE_URL);
    expect(aboutSource(undefined, undefined, true)).toBe(PUBLIC_SOURCE_URL);
    expect(aboutSource(undefined, server({ sourceDownload: ARCHIVE }), true)).toBe(ARCHIVE);
    expect(aboutSource(undefined, server({}))).toBeNull();
  });
});
