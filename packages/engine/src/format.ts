import { clockHour } from "@contobot/i18n/format";
import { type AppLocale, localeInfo } from "@contobot/i18n/locale";
/**
 * At most `max` UTF-16 units of `text`, never half of a pair (an emoji) at the end: Postgres refuses jsonb that
 * holds a lone surrogate.
 */
export const cutText = (text: string, max: number) => text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");

/** `cutText` for an item in a prompt that opens whole by its id: the cut says how, never passing for the whole. */
export const cutExpandable = (text: string, max: number) =>
  text.length > max ? `${cutText(text, max)}… [more with expand]` : text;

/** `cutText` for text people read: a cut ends in "…", never passing for the whole. */
export const cutMarked = (text: string, max: number) => (text.length > max ? `${cutText(text, max - 1)}…` : text);

/** "Ana's", for the English the agents read. */
export const possessive = (name: string) => `${name}'s`;

/** "in 3 h", "in 2 days": how soon `at` comes, for the English the agents read. */
export function fromNow(at: Date, now = Date.now()) {
  const minutes = Math.max(1, Math.round((at.getTime() - now) / 60_000));
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `in ${hours} h` : `in ${Math.round(hours / 24)} days`;
}

/**
 * "16:24", or "3 Jan at 16:24" when `at` is 20 hours away or more, in `timeZone` (an unknown zone throws), for the
 * English the agents read.
 */
export function untilClock(at: Date, now: Date, timeZone = "UTC") {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    ...(at.getTime() - now.getTime() < 20 * 3600_000 ? {} : { day: "numeric", month: "short" }),
  }).format(at);
}

/** "Ana, Bia and Caio", for the English the agents read. */
export const andList = (xs: string[]) =>
  xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;

/** The first `max` items, then how many more ("a, b, +3 more"). */
export const firstOf = (items: string[], max: number) =>
  items.length > max ? `${items.slice(0, max).join(", ")}, +${items.length - max} more` : items.join(", ");

/**
 * Whether `text` asks something by its punctuation, in any script: `?`, the full-width `？`, the Arabic `؟`, the
 * Spanish `¿`. Greek's `;` is left out: it is also a semicolon.
 */
export const hasQuestionMark = (text: string) => /[?？؟¿]/.test(text);

/** A person's first name, from their whole name. */
export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? "";

const WORDS = new Intl.Segmenter(undefined, { granularity: "word" });
/** How many words `text` has, in any script: Chinese, Japanese or Thai, written without spaces, count theirs too. */
export function wordCount(text: string) {
  let n = 0;
  for (const s of WORDS.segment(text)) if (s.isWordLike) n++;
  return n;
}

/**
 * Some of each language's commonest words that none of the others here shares, with the spellings people type
 * without accents: what `writtenLanguage` counts.
 * ponytail: English, Portuguese, Spanish, French, German and Italian; a text in any other language reads as unclear.
 */
const LANGUAGE_WORDS = {
  en: "the and you that this with have are were would what which there their they them been from your about just only into could should because not but has had can how who when where why here now then than these those some more most still let please thanks yes is it of be we our if or don't it's i'm can't isn't doesn't didn't won't i'll i've that's there's let's we're you're they're",
  pt: "não nao você voce vocês voces uma com isso isto estão estao também tambem então entao foi são pra aqui ele ela eles elas meu minha nós já tem até depois agora ainda muito pelo pela seu seus suas num numa na nas os ao aos às em lá é fazer feito obrigado obrigada vou vai tá né tô dele dela pode fica ficou assim só olá oi tudo bem hoje ontem amanhã acho estou estava estavam temos tenho ter foram sem nem onde quem pois coisa pessoa pessoas consegui deu",
  es: "el los las pero muy cuando ahora esto eso ese esa usted ustedes hay fue qué cómo cuál gracias tiene puede hacer también tambien más nosotros nuestro yo estoy tengo están hola bueno pues entonces todavía donde dónde así sus sí aquí allí mucho luego aunque hasta sin ya hemos eres",
  fr: "des une pas avec pour dans sur vous nous cette sont été très aussi être avoir fait faire merci je elle ils c'est j'ai qu'il n'est et au aux ça oui leur votre notre comme tout rien ici déjà peut chez alors donc cela parce quand après",
  de: "der die und ist nicht ein eine für auf sie ich wir aber auch noch wie dass sind wird oder haben kann bitte danke den dem zu von nur schon jetzt habe mir mich uns kein keine nach bei dann wenn weil sein werden muss sehr heute",
  it: "che gli della delle dello nel nella sono anche questo questa questi quello quella più perché grazie molto ancora fatto fare ho hai è siamo ciao allora però tutto tutti essere di sto stato adesso poi proprio sì niente avere voglio bene",
};
const LANGUAGE_OF = new Map(
  Object.entries(LANGUAGE_WORDS).flatMap(([language, words]) => words.split(" ").map((w) => [w, language] as const)),
);

/**
 * The language `text` is clearly written in (a key of `LANGUAGE_WORDS`), by the words of its prose: code, quotes,
 * addresses, paths, mentions and dotted or snake_case names never count. Null when unclear: fewer than four counted
 * words, or another language with more than a third as many.
 */
export function writtenLanguage(text: string): string | null {
  const prose = text
    .replace(/```[\s\S]*?```|`[^`\n]*`|^>.*$/gm, " ")
    .split(/\s+/)
    .filter((w) => !/[@#/_]|\w[.:]\w/.test(w))
    .join(" ")
    .toLowerCase()
    .replace(/’/g, "'");
  const hits = new Map<string, number>();
  for (const word of prose.match(/\p{L}+(?:'\p{L}+)*/gu) ?? []) {
    const language = LANGUAGE_OF.get(word);
    if (language) hits.set(language, (hits.get(language) ?? 0) + 1);
  }
  const [top, next] = [...hits].sort((a, b) => b[1] - a[1]);
  return top && top[1] >= 4 && top[1] >= 3 * (next?.[1] ?? 0) ? top[0] : null;
}

/** `cutText` from the end: the last `max` units, never half of a pair at the start. */
export const cutTextEnd = (text: string, max: number) =>
  text.slice(Math.max(0, text.length - max)).replace(/^[\uDC00-\uDFFF]/, "");

/** The strings of an untrusted value: its string items when it is an array, else none. */
export const stringsOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

/** `value` when it is a whole number from `min` to `max`, else null: a stored hour or weekday that may hold anything. */
export const wholeIn = (value: unknown, min: number, max: number): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : null;

/** Postgres text and jsonb refuse NUL and lone UTF-16 surrogates: `text` without either. */
export const pgSafeText = (text: string) =>
  text.replaceAll("\0", "").replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "");

/** `JSON.stringify` with every string and key in it `pgSafeText`, for a jsonb write that must never fail on its text. */
export const pgSafeStringify = (value: unknown) =>
  JSON.stringify(value, (_key, v) => {
    if (typeof v === "string") return pgSafeText(v);
    if (!v || typeof v !== "object" || Array.isArray(v)) return v;
    const keys = Object.keys(v);
    // Keys come from third parties too (MCP structuredContent): rebuilt only when one needs it.
    return keys.every((k) => pgSafeText(k) === k)
      ? v
      : Object.fromEntries(keys.map((k) => [pgSafeText(k), (v as Record<string, unknown>)[k]]));
  });

/** A JSON value as `pgSafeStringify` writes it. */
export const pgSafeJson = <T>(value: T): T => {
  const json = pgSafeStringify(value);
  return json === undefined ? value : JSON.parse(json);
};

/**
 * The text of file bytes, or null when they are binary. UTF-8 first; a UTF-16 BOM decodes as UTF-16; otherwise
 * bytes with no NUL and few control characters are Windows-1252 text (an Excel CSV export, a Latin-1 file).
 */
export function textOfBytes(bytes: Uint8Array): string | null {
  const bom =
    bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : null;
  if (bom) return new TextDecoder(bom).decode(bytes, { stream: true });
  if (bytes.includes(0)) return null;
  try {
    // `stream`: a character cut at the end (the read stopped mid-file) is no reason to call it binary.
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: true });
  } catch {
    let control = 0;
    for (const b of bytes) if ((b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) || b === 0x7f) control++;
    // ponytail: control-byte share as the binary test; magic bytes would catch a NUL-free binary that passes it.
    return control > bytes.length / 20 ? null : new TextDecoder("windows-1252").decode(bytes);
  }
}

/** `2.3 MB`, `12 KB`, `512 bytes`, `50.0 GB`: sizes in the English agents read. */
export function formatBytes(n: number) {
  if (n < 1024) return `${n} bytes`;
  if (n < 1024 ** 2) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}

/**
 * A moment as a person reads it in their time zone and language: the day ("November 6, 2026", "6 de novembro de
 * 2026") and the time with its zone ("3:42 PM GMT-3", "15:42 BRT").
 */
export function dayAndTime(at: Date, timeZone: string, locale: AppLocale) {
  const tag = localeInfo(locale).intl;
  return {
    day: new Intl.DateTimeFormat(tag, { timeZone, dateStyle: "long" }).format(at),
    time: new Intl.DateTimeFormat(tag, {
      timeZone,
      hour: clockHour(tag),
      minute: "2-digit",
      timeZoneName: "short",
    }).format(at),
  };
}

/** A `YYYY-MM-DD` day from 2000 to 2999 as the ms of its start in UTC, or null when it isn't a real day. */
export function utcDayMs(day: string) {
  const ms = Date.parse(`${day}T00:00:00Z`);
  return /^2\d{3}-\d\d-\d\d$/.test(day) && !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(day) ? ms : null;
}

/** The value under `key`, made and kept the first time it is asked for. */
export function getOrMake<K, V>(map: Map<K, V>, key: K, make: () => V): V {
  const found = map.get(key);
  if (found !== undefined) return found;
  const made = make();
  map.set(key, made);
  return made;
}

/** Levenshtein distance: the fewest one-character insertions, deletions or substitutions from `a` to `b`. */
export function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const sub = (prev[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1);
      row.push(Math.min((prev[j] as number) + 1, (row[j - 1] as number) + 1, sub));
    }
    prev = row;
  }
  return prev[b.length] as number;
}

/**
 * The `p` quantile (0..1) of `values` by nearest rank: the smallest of them that a `p` share of them don't exceed;
 * 0 for none.
 */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length, Math.max(1, Math.ceil(p * sorted.length))) - 1] as number;
}

const XML_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** The text of XML character data: the five named entities and numeric ones (`&#233;`, `&#xE9;`) decoded. */
export const decodeXmlEntities = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, e: string) => {
    if (e[0] !== "#") return XML_ENTITIES[e] ?? whole;
    const code = e[1] === "x" || e[1] === "X" ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });

/** CSV with RFC 4180 quoting. */
export function tableToCsv(columns: string[], rows: string[][]): string {
  const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return [columns, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
}

/** The alert and pull request numbers a text names ("#4120", "PR 77", "alerta 4120", "…/pull/77"), each once. */
export const numberRefs = (text: string): string[] => [
  ...new Set([...text.matchAll(/(?:#|\b(?:alerta?s?|prs?|pull)[\s/#:-]*)(\d{2,})\b/gi)].map((m) => m[1] ?? "")),
];
