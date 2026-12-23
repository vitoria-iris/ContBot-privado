import { expect, test } from "bun:test";
import { UPDATE_NOTE_MAX, UPDATE_NOTES_SHOWN, updateSummary } from "../src/lib/update-summary";

test("an empty release leaves the version alone, maintenance still says what changed", () => {
  expect(updateSummary([], "pt-BR")).toEqual([]);
  expect(updateSummary(["", "  ", "\r"], "en")).toEqual([]);
  const internal = ["Merge branch 'x'", "wip: draft", "test(web): snapshots", "chore: bump deps", "Update README.md"];
  expect(updateSummary(internal, "pt")).toEqual(["Manutenção do app"]);
  expect(updateSummary(internal, "en-US")).toEqual(["App maintenance"]);
  expect(updateSummary(internal, "es-MX")).toEqual(["Mantenimiento de la app"]);
});

test("short notes keep their meaning, without list markers, scopes, identifiers or repeats", () => {
  expect(updateSummary(["- feat(web): agende mensagens (#21)"], "pt-BR")).toEqual(["Agende mensagens"]);
  expect(updateSummary(["fix: Faster search"], "en")).toEqual(["Faster search"]);
  expect(updateSummary(["• Búsqueda más rápida"], "es")).toEqual(["Búsqueda más rápida"]);
  const notes = [
    "## Novidades",
    "ca1be928 feat(web): busca mais rápida (#22)",
    "FIX: Busca   mais rápida!",
    "Traz do DougBot: #302 — Arquivos no chat",
    "Merge pull request #23",
    "style: imports",
  ];
  expect(updateSummary(notes, "pt-BR")).toEqual(["Busca mais rápida", "Arquivos no chat"]);
});

test("scan beyond backstage work, prefer useful changes, keep the source intact and bound each item", () => {
  const notes = Object.freeze([
    ...Array(1000).fill("ci: check build"),
    `fix(search): ${"z".repeat(10_000)}`,
    "feat: mensagens agendadas",
    "Agentes em reuniões",
    "fix: Arquivos abrem no celular",
    "Novo atalho",
  ]);
  const summary = updateSummary(notes, "pt-BR");
  expect(summary).toEqual(["Mensagens agendadas", "Agentes em reuniões", "Arquivos abrem no celular"]);
  expect(summary).toHaveLength(UPDATE_NOTES_SHOWN);
  expect(notes[1001]).toBe("feat: mensagens agendadas");
  for (const line of ["A".repeat(10_000), "📝".repeat(500), `Busca no chat. ${"detalhe ".repeat(200)}`]) {
    const items = updateSummary([line], "pt");
    expect(items).toHaveLength(1);
    expect(items[0]?.length).toBeGreaterThan(0);
    expect(items[0]?.length).toBeLessThanOrEqual(UPDATE_NOTE_MAX);
  }
});

test("foreign or technical notes are grouped by area in the reader's language", () => {
  const changes = ["fix: busca em conversas", "fix: ajustar a busca de arquivos", "feat: reuniões de voz"];
  expect(updateSummary(changes, "en")).toEqual(["Search · Fixes", "Meetings · What’s new"]);
  expect(updateSummary(changes, "es")).toEqual(["Búsqueda · Correcciones", "Reuniones · Novedades"]);
  expect(updateSummary(["fix: navegador dos agentes abre o site, IPv4 primeiro"], "pt-BR")).toEqual([
    "Navegador dos agentes abre o site",
  ]);
});

test("a broad category never repeats a specific highlight or a technical lead-in", () => {
  expect(
    updateSummary(["fix(search): adjust SQL", "Busca mais rápida", `Em system mode, ${"x".repeat(200)}`], "pt"),
  ).toEqual(["Busca mais rápida"]);
  expect(updateSummary(["feat: arquivos no chat", "fix: API de arquivos", "chore: tooling"], "pt")).toEqual([
    "Arquivos no chat",
  ]);
});
