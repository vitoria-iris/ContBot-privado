/**
 * The name of the workspace's main agent, the right hand (docs/adr/doug-0223-main-agent-conti.md): Conti, `@conti`.
 * It was `@doug` before, so text written then (memories, the organization's context, rules, the house's material) is
 * read under the name it has now, and `@doug` still reaches it (`previous_handles`).
 */
export const PRINCIPAL = { name: "Conti", handle: "conti" } as const;

/** The handle it had before: kept among the right hand's old ones, so what names it still arrives. */
export const PRINCIPAL_OLD_HANDLE = "doug";

export interface PrincipalName {
  name: string;
  handle: string;
}

/** `@doug` as a mention, never a longer handle or an address (`@dougbot`, `@doug-2`, `x@doug.com`). */
const OLD_MENTION = /(?<![\w.])@doug(?![\w-]|\.\w)/gi;
/** The old name as a word with a capital: never a path, a file or an identifier (`doug-team`, `doug.md`). */
const OLD_NAME = /(?<![\w./:@-])(?:Doug|DOUG)(?![\w/]|-\w|\.\w)/g;

/** `text` with the main agent under its name of today. */
export function principalText(text: string, principal: PrincipalName = PRINCIPAL): string {
  if (!/doug/i.test(text)) return text;
  return text.replace(OLD_MENTION, () => `@${principal.handle}`).replace(OLD_NAME, () => principal.name);
}
