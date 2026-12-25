/**
 * A fila do gate local (`scripts/verificar-pr.ts`): roda várias checagens ao mesmo tempo sem passar da memória livre.
 *
 * O servidor é dividido com a produção e com outras sessões, então as vagas são um teto, não uma meta: com alguma
 * checagem em andamento, a próxima só começa se a memória livre agora cobrir o que ela costuma pedir, somado ao que as
 * recém-iniciadas ainda não ocuparam. Sem nada em andamento a próxima começa sempre: o gate nunca fica parado, e no
 * pior caso anda uma por vez, como antes.
 */
import { readFileSync } from "node:fs";
import { availableParallelism, freemem } from "node:os";

export interface QueueOptions {
  /** Quantas rodam ao mesmo tempo, no máximo. */
  slots: number;
  /** A memória livre agora, em MB. */
  freeMb?: () => number;
  /** Quanto tempo uma checagem recém-iniciada ainda conta como memória por ocupar. */
  warmupMs?: number;
  /** De quanto em quanto tempo olhar a memória de novo, quando só ela segura a fila. */
  pollMs?: number;
}

/** As vagas quando ninguém escolhe: os núcleos menos um, de 1 a 3. */
export const defaultSlots = () => Math.max(1, Math.min(3, availableParallelism() - 1));

/** A memória que o Linux ainda entrega sem usar a troca; fora do Linux, a livre do sistema. */
export function availableMb(): number {
  try {
    const kb = readFileSync("/proc/meminfo", "utf8").match(/^MemAvailable:\s+(\d+) kB/m)?.[1];
    if (kb) return Number(kb) / 1024;
  } catch {}
  return freemem() / 1024 / 1024;
}

/**
 * Roda `run` para cada item, começando na ordem da lista, e devolve os resultados nessa mesma ordem. `mb` é a memória
 * que um item costuma pedir. O primeiro erro para a fila: nada novo começa, e ele sai depois que o que estava em
 * andamento terminou, para quem chama poder limpar sem processo solto.
 */
export async function runQueue<T, R>(
  items: T[],
  mb: (item: T) => number,
  run: (item: T, index: number) => Promise<R>,
  { slots, freeMb = availableMb, warmupMs = 30_000, pollMs = 1_000 }: QueueOptions,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  const active = new Map<number, { mb: number; since: number; done: Promise<void> }>();
  let failure: { error: unknown } | null = null;
  const fits = (need: number) => {
    if (active.size === 0) return true;
    if (active.size >= Math.max(1, slots)) return false;
    const now = Date.now();
    let promised = 0;
    for (const a of active.values()) if (now - a.since < warmupMs) promised += a.mb;
    return freeMb() >= need + promised;
  };
  for (let i = 0; i < items.length && !failure; ) {
    const item = items[i] as T;
    const need = mb(item);
    if (!fits(need)) {
      const waits: Promise<unknown>[] = [...active.values()].map((a) => a.done);
      let timer: ReturnType<typeof setTimeout> | undefined;
      // Com as vagas cheias só um fim destrava; com vaga livre, a memória também pode ter voltado.
      if (active.size < slots) waits.push(new Promise((r) => (timer = setTimeout(r, pollMs))));
      await Promise.race(waits);
      clearTimeout(timer);
      continue;
    }
    const index = i++;
    const done = run(item, index)
      .then(
        (r) => {
          results[index] = r;
        },
        (error) => {
          failure ??= { error };
        },
      )
      .finally(() => active.delete(index));
    active.set(index, { mb: need, since: Date.now(), done });
  }
  await Promise.all([...active.values()].map((a) => a.done));
  if (failure) throw (failure as { error: unknown }).error;
  return results;
}
