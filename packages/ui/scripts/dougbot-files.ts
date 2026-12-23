// Regenerate the web brand assets with Bun, then run bun run sync:unavailable.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { contobotSymbol, dougBoot, dougFavicon, dougOutageIcon, dougOutageMark } from "../src/brand/dougbot-files";

const web = join(import.meta.dir, "../../../apps/web");
writeFileSync(join(web, "public/contobot.svg"), contobotSymbol());
writeFileSync(join(web, "public/favicon.svg"), dougFavicon());
execFileSync(process.execPath, [join(import.meta.dir, "favicon.mjs")]);
const html = join(web, "index.html");
const page = readFileSync(html, "utf8").replace(
  /<!-- dougbot:boot -->[\s\S]*?<!-- \/dougbot:boot -->/,
  `<!-- dougbot:boot -->${dougBoot()}<!-- /dougbot:boot -->`,
);
writeFileSync(html, page);
// Functions as replacements: a `$` in a drawing would otherwise be read as a pattern.
const outage = join(web, "public/unavailable.html");
writeFileSync(
  outage,
  readFileSync(outage, "utf8")
    .replace(/<link rel="icon"[^>]*>/, () => dougOutageIcon())
    .replace(/<svg class="doug"[\s\S]*?<\/svg>/, () => dougOutageMark()),
);
