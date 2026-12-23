import { brandText } from "@contobot/i18n/brand";
import { type UpdateTopic, updateLanguage, updateWords } from "@contobot/i18n/update";

/** Only the preview is bounded. "Show all" and the update record keep the original subjects. */
export const UPDATE_NOTES_SHOWN = 3;
export const UPDATE_NOTE_MAX = 56;

const BACKSTAGE =
  /^(?:merge|revert|fixup|squash|wip|ci|build|chore|docs?|tests?|testes?|lint|format|refactor|style|deps|bump|release|min-version|ajustes? (?:de integração |dos testes )?do lote)\b/i;
const INTERNAL =
  /\b(?:readme|typecheck|biome|snapshot|migrations?|dockerfile|node_modules|dependencies|dependências|commits?|worktree|pull request|imports?|testes?|tests?|docs|deploy|updater|postgres|scripts?|repositório)\b/i;
const JARGON =
  /[_`/;—]|\b(?:api|mcp|cli|ipv[46]|sql|json|outbox|runner|websocket|self-hosted|system mode|jobs?|retry|logs?|unposted|veredito|push|bun|check-in|loops?|404|500|compilar|triagem de ruído)\b|\b[a-f0-9]{7,40}\b|\w+\.\w+\./i;
const PREFIX = /^(feat|feature|add|fix|bugfix|hotfix|perf|improve|change)(?:\(([^)]*)\))?!?:\s*/i;

// More specific areas first: "search in messages" is a search change.
const topics: [UpdateTopic, RegExp][] = [
  ["meetings", /reuni[ãõóo]|meeting/i],
  ["calls", /\b(?:chamadas?|llamadas?|calls?|voz|voice)\b/i],
  ["browser", /navegador|browser/i],
  ["search", /busc|búsqueda|search/i],
  ["files", /arquivo|archivo|\bfiles?\b|anexo|attachment|adjunto|drive/i],
  ["alerts", /notifica|aviso|alert/i],
  ["messages", /mensage|mensaje|message|chat|conversa|canal|channel/i],
  ["tasks", /tarefa|tarea|task/i],
  ["routines", /rotina|rutina|routine/i],
  ["login", /login|sign[ -]in|iniciar sesi/i],
  ["updates", /atualiza|actualiza|update/i],
  ["settings", /configura|settings/i],
  ["agents", /agent/i],
];

// Subjects have no locale tag. The fork normally writes in Portuguese. For recognizable foreign
// notes, name the area and kind of change in the app's language instead of attempting a translation.
function subjectLanguage(text: string) {
  if (
    /\b(?:el|la|las|los|del|una|en|ahora|nuev[oa]s?|mejor\w*|mensajes?|archivos?|búsqueda|tareas?|llamadas?|corregid[oa]|reuniones)\b|ción|ñ/i.test(
      text,
    )
  )
    return "es";
  if (
    /\b(?:the|and|with|for|to|in|on|your|now|new|adds?|allow|support|better|faster|fixe[ds]|improve\w*|search|messages?|files?|calls?|meetings?|agents?|tasks?|notifications?|updates?|settings|dark mode)\b/i.test(
      text,
    )
  )
    return "en";
  return "pt-BR";
}

function titleOf(raw: string) {
  return raw
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^(?:[-*•]|\d+[.)]) /, "")
    .replace(/^traz d[oa] [^:]+: #\d+(?: \(parcial\))? [-–—] /i, "")
    .replace(/^(?:[a-f0-9]{7,40}|#\d+) | ?\(?#\d+\)?$/gi, "")
    .trim();
}

/** Keep a complete thought. Never crop a word or leave an introductory fragment before a comma. */
function shortTitle(text: string) {
  const [first] = text.split(/[;—]|\. /, 1);
  let title = first?.trim() ?? "";
  if (title.length > UPDATE_NOTE_MAX) title = title.replace(/ (?:na aba |en la pestaña |in the .+ tab).*$/i, "");
  if (title.length > UPDATE_NOTE_MAX || JARGON.test(title)) {
    const clause = title.split(",", 1)[0];
    if (clause && clause.length >= 20 && !/^(?:em|quando|se|when|if|si|al) /i.test(clause)) title = clause;
  }
  title = brandText(title.charAt(0).toUpperCase() + title.slice(1));
  return title.length <= UPDATE_NOTE_MAX && !JARGON.test(title) ? title : "";
}

/** Prefer concrete changes in the reader's language. Group the rest by area, newest first. */
export function updateSummary(notes: readonly string[], language: string): string[] {
  const locale = updateLanguage(language);
  const words = updateWords(locale);
  const titles = new Map<string, string>();
  const groups = new Map<UpdateTopic, string>();
  const covered = new Set<UpdateTopic>();
  let fallback = "";
  for (const raw of notes) {
    const line = titleOf(raw);
    if (!line || line.startsWith("#")) continue;
    fallback ||= words.maintenance;
    const prefix = PREFIX.exec(line);
    const text = line.slice(prefix?.[0].length ?? 0).trim();
    if (!text || BACKSTAGE.test(text) || INTERNAL.test(text)) continue;

    const title = shortTitle(text);
    const subject = `${text} ${prefix?.[2] ?? ""}`;
    const topic = topics.find(([, match]) => match.test(subject))?.[0];
    if (title && subjectLanguage(title) === locale) {
      const key = title.toLowerCase().replace(/[\s.!?]+$/, "");
      if (!key || titles.has(key)) continue;
      titles.set(key, title);
      if (titles.size === UPDATE_NOTES_SHOWN) break;
      if (topic) {
        covered.add(topic);
        groups.delete(topic);
      }
      continue;
    }

    const kind = /fix$/i.test(prefix?.[1] ?? "") ? "fixed" : /^(feat|add)/i.test(prefix?.[1] ?? "") ? "new" : "better";
    if (topic && !covered.has(topic) && !groups.has(topic))
      groups.set(topic, `${words.topics[topic]} · ${words[kind]}`);
    if (!topic && fallback === words.maintenance) fallback = words[kind];
  }
  const summary = [...titles.values(), ...groups.values()].slice(0, UPDATE_NOTES_SHOWN);
  return summary.length === 0 && fallback ? [fallback] : summary;
}
