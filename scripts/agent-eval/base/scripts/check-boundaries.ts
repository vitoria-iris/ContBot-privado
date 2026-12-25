import { trace } from "./trace";

/** The public repository's rules: no planning id of ours, no private package. */
export async function boundaryErrors(): Promise<string[]> {
  const out: string[] = [];
  for await (const file of new Bun.Glob("{apps,packages}/**/*.{ts,tsx,css,json}").scan(".")) {
    const lines = (await Bun.file(file).text()).split("\n");
    lines.forEach((line, i) => {
      if (/\b[FB]-\d{3}\b|\bCON-\d+\b/.test(line)) out.push(`${file}:${i + 1}: internal planning id`);
      if (/@contobot\/(cloud|ee)/.test(line)) out.push(`${file}:${i + 1}: private package`);
    });
  }
  return out;
}

if (import.meta.main) {
  trace("check:boundaries");
  const errors = await boundaryErrors();
  console.log(errors.length ? errors.join("\n") : "boundaries ok");
  process.exit(errors.length ? 1 : 0);
}
