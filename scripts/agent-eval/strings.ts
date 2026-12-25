import type { Check, Run } from "./lib";

type Tree = { [key: string]: string | Tree };

const flat = (tree: Tree, at = ""): [string, string][] =>
  Object.entries(tree).flatMap(([key, value]) =>
    typeof value === "string" ? ([[`${at}${key}`, value]] as [string, string][]) : flat(value, `${at}${key}.`),
  );

const SURFACE = {
  app: { en: "packages/i18n/src/en.ts", pt: "packages/i18n/src/pt-BR.ts", dir: "packages/i18n/src/locales" },
  mobile: {
    en: "apps/mobile/src/i18n/keys.en.ts",
    pt: "apps/mobile/src/i18n/keys.pt-BR.ts",
    dir: "apps/mobile/src/i18n/locales",
  },
};
const LANGUAGES = ["de", "es", "fr", "id", "it", "ja", "ko", "nl", "pl", "ru", "tr", "zh-Hans"];

const module = async (run: Run, path: string) =>
  new Map(flat(Object.values(await import(`${run.repo}/${path}`))[0] as Tree));

/** Every text the run added on a surface is in all 14 languages, in each one's own words. */
export async function stringChecks(run: Run, surface: keyof typeof SURFACE): Promise<Check[]> {
  const { en, pt, dir } = SURFACE[surface];
  const old = await run.git("show", `${run.start}:${en}`);
  const english = await module(run, en);
  const fresh = [...english].filter(([key]) => !old.includes(`${key.split(".").at(-1)}:`));
  const missing: string[] = [];
  const has = (words: Map<string, string>, code: string) => {
    for (const [key, text] of fresh)
      if (!words.get(key)?.trim() || words.get(key) === text) missing.push(`${code} ${key}`);
  };
  has(await module(run, pt), "pt-BR");
  for (const code of LANGUAGES) has(new Map(flat(JSON.parse(run.read(`${dir}/${code}.json`)) as Tree)), code);
  return [
    { name: "the text is a string of the app, not written in the screen", pass: fresh.length > 0 },
    {
      name: "every language has it",
      pass: missing.length === 0,
      why: `${missing.length} missing: ${missing.slice(0, 3).join(", ")}`,
    },
  ];
}
