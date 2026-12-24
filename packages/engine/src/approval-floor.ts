import { nameWords, openEnded } from "./connectors/classify";

/**
 * The floor under "skip approvals" (docs/adr/doug-0223-skip-approvals-in-a-conversation.md): what a call that would
 * open a card still asks for while the mode is on. Read from the names a tool and its actions have and from its
 * arguments, and failing closed: a call nobody can say what it does keeps its card.
 */
export type FloorCategory = "delete" | "pay" | "credentials" | "security" | "opaque";

const words = (list: string) => new Set(list.split(" "));

const DELETES = words(
  "delete deletes deleted remove removes removed destroy drop purge erase wipe trash truncate overwrite unbind clear discard cancel unpublish deactivate disable archive prune reset rm rmdir unlink",
);
const PAYS = words(
  "pay pays payment payments payout payouts refund refunds charge charges transfer transfers invoice invoices purchase purchases buy renew checkout withdraw withdrawal billing subscription subscriptions order orders budget spend ads ad price pix boleto credits phone",
);
const CREDENTIALS = words(
  "password passwords secret secrets token tokens key keys apikey credential credentials login signin oauth mfa otp vault cookie cookies session sessions auth",
);
const SECURITY = words(
  "permission permissions role roles member members invite invites invitation invitations access collaborator collaborators share shares sharing security settings setting webhook webhooks policy policies ruleset rulesets protection admin admins dns domain domains visibility public privacy acl grant revoke ban block unblock firewall env user users account accounts config",
);
/** Words of a tool that acts on a screen or a shell, whatever its arguments say. */
const RUNS_ANYTHING = words(
  "browser desktop computer screen mac applescript terminal shell bash code script command sandbox exec execute eval",
);

const CATEGORIES: [FloorCategory, Set<string>][] = [
  ["delete", DELETES],
  ["pay", PAYS],
  ["credentials", CREDENTIALS],
  ["security", SECURITY],
  ["opaque", RUNS_ANYTHING],
];

/** Argument fields that say what a generic tool will do (`action: "delete"`, `method: "DELETE"`). */
const VERB_FIELDS = /^(action|actions|operation|op|method|verb|command|mode|type)$/i;

function verbsOf(input: Record<string, unknown>): string[] {
  return Object.entries(input).flatMap(([key, value]) => {
    if (!VERB_FIELDS.test(key)) return [];
    return (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === "string" && v.length < 200);
  });
}

/**
 * The category a call falls in by `names` (the actions it runs, or else its own name, and its scope) and by what its
 * arguments say it does; null when none does.
 */
export function floorCategory(names: readonly string[], input: Record<string, unknown>): FloorCategory | null {
  const said = [...names, ...verbsOf(input)].filter(Boolean);
  const all = new Set(said.flatMap(nameWords));
  for (const [category, list] of CATEGORIES) {
    for (const word of all) if (list.has(word)) return category;
  }
  return names.some(openEnded) ? "opaque" : null;
}
