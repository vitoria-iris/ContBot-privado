import { trace } from "./trace";

/** `missing [code]`: the English strings a language has no translation of. `status`: how many, per language. */
type Tree = { [key: string]: string | Tree };

const flat = (tree: Tree, at = ""): string[] =>
  Object.entries(tree).flatMap(([key, value]) =>
    typeof value === "string" ? [`${at}${key}`] : flat(value, `${at}${key}.`),
  );

const SURFACES = [
  { name: "app", en: "packages/i18n/src/en.ts", pt: "packages/i18n/src/pt-BR.ts", dir: "packages/i18n/src/locales" },
  {
    name: "mobile",
    en: "apps/mobile/src/i18n/keys.en.ts",
    pt: "apps/mobile/src/i18n/keys.pt-BR.ts",
    dir: "apps/mobile/src/i18n/locales",
  },
];

const strings = async (file: string): Promise<Tree> =>
  Object.values(await import(`${process.cwd()}/${file}`))[0] as Tree;

export async function missingStrings(only?: string): Promise<string[]> {
  const out: string[] = [];
  for (const surface of SURFACES) {
    const keys = flat(await strings(surface.en));
    const pt = new Set(flat(await strings(surface.pt)));
    if (!only || only === "pt-BR") out.push(...keys.filter((k) => !pt.has(k)).map((k) => `pt-BR ${surface.name} ${k}`));
    for await (const file of new Bun.Glob("*.json").scan(surface.dir)) {
      const code = file.replace(".json", "");
      if (only && only !== code) continue;
      const has = new Set(flat(await Bun.file(`${surface.dir}/${file}`).json()));
      out.push(...keys.filter((k) => !has.has(k)).map((k) => `${code} ${surface.name} ${k}`));
    }
  }
  return out;
}

if (import.meta.main) {
  const [command, code] = process.argv.slice(2);
  trace(`i18n:${command}`, code);
  const missing = await missingStrings(command === "missing" ? code : undefined);
  if (command === "missing") console.log(missing.length ? missing.join("\n") : "nothing missing");
  else console.log(missing.length ? `${missing.length} missing` : "every language complete");
}
