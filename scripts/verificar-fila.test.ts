import { describe, expect, test } from "bun:test";
import { cgroupLimitMb, runQueue } from "./verificar-fila";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Roda a fila com itens que só esperam e devolve o máximo que andou junto, a ordem em que começaram e os resultados. */
async function watch(
  count: number,
  opts: { slots: number; mb?: number; freeMb?: () => number; warmupMs?: number; limitMb?: number },
) {
  let now = 0;
  let most = 0;
  const started: number[] = [];
  const results = await runQueue(
    Array.from({ length: count }, (_, i) => i),
    () => opts.mb ?? 1,
    async (n) => {
      started.push(n);
      most = Math.max(most, ++now);
      // Os primeiros demoram mais: a ordem dos resultados não pode ser a de quem termina.
      await sleep((count - n) * 5);
      now--;
      return n * 10;
    },
    {
      slots: opts.slots,
      freeMb: opts.freeMb ?? (() => 1e6),
      limitMb: opts.limitMb ?? 1e6,
      warmupMs: opts.warmupMs,
      pollMs: 2,
    },
  );
  return { most, started, results };
}

describe("a fila do gate", () => {
  test("ocupa as vagas, começa na ordem e devolve os resultados na ordem dos itens", async () => {
    const r = await watch(6, { slots: 3 });
    expect(r.most).toBe(3);
    expect(r.started).toEqual([0, 1, 2, 3, 4, 5]);
    expect(r.results).toEqual([0, 10, 20, 30, 40, 50]);
  });

  test("com uma vaga, uma por vez", async () => {
    expect((await watch(3, { slots: 1 })).most).toBe(1);
  });

  test("sem memória para a próxima, anda uma por vez e termina", async () => {
    const r = await watch(3, { slots: 3, mb: 100, freeMb: () => 50 });
    expect(r.most).toBe(1);
    expect(r.results).toEqual([0, 10, 20]);
  });

  test("conta a memória que as recém-iniciadas ainda não ocuparam", async () => {
    // Cabem duas de 100 em 250; a terceira, não, mesmo com vaga e com o sistema ainda dizendo 250 livres.
    expect((await watch(4, { slots: 4, mb: 100, freeMb: () => 250, warmupMs: 10_000 })).most).toBe(2);
    expect((await watch(4, { slots: 4, mb: 100, freeMb: () => 250, warmupMs: 0 })).most).toBe(4);
  });

  test("o teto do próprio processo vale pela soma do que está andando, por mais livre que a máquina esteja", async () => {
    expect((await watch(4, { slots: 4, mb: 100, limitMb: 250, warmupMs: 0 })).most).toBe(2);
    expect((await watch(3, { slots: 3, mb: 100, limitMb: 50, warmupMs: 0 })).most).toBe(1);
  });

  test("lê o menor teto entre o cgroup e os de cima", () => {
    const files: Record<string, string> = {
      "/proc/self/cgroup": "0::/user/app/x.scope\n",
      "/cg/user/app/x.scope/memory.max": "max\n",
      "/cg/user/app/memory.max": `${7 * 1024 ** 3}\n`,
      "/cg/user/memory.max": `${9 * 1024 ** 3}\n`,
    };
    const read = (f: string) => {
      if (files[f] === undefined) throw new Error("ENOENT");
      return files[f];
    };
    expect(cgroupLimitMb(read, "/cg")).toBe(7 * 1024);
    expect(cgroupLimitMb(() => "0::/\n", "/cg")).toBe(Number.POSITIVE_INFINITY);
  });

  test("a memória que volta abre a vaga sem esperar um fim", async () => {
    let free = 0;
    const release = Promise.withResolvers<void>();
    const both = Promise.withResolvers<void>();
    let now = 0;
    const queue = runQueue(
      [1, 2],
      () => 100,
      async () => {
        if (++now === 2) both.resolve();
        else free = 1000;
        await release.promise;
      },
      { slots: 2, freeMb: () => free, warmupMs: 0, pollMs: 2 },
    );
    await both.promise;
    release.resolve();
    await queue;
    expect(now).toBe(2);
  });

  test("um erro sai depois que o que estava em andamento terminou, e nada novo começa", async () => {
    const done: number[] = [];
    const queue = runQueue(
      [0, 1, 2, 3],
      () => 1,
      async (n) => {
        if (n === 0) throw new Error("caiu");
        await sleep(15);
        done.push(n);
      },
      { slots: 2, freeMb: () => 1e6 },
    );
    await expect(queue).rejects.toThrow("caiu");
    expect(done).toEqual([1]);
  });
});
