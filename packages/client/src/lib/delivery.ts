/**
 * Verified delivery (docs/adr/doug-0231-verified-delivery.md): how an agent's delivery was checked, as its reply carries
 * it (`meta.delivery`), for both apps.
 */
export type DeliveryCheck = "verified" | "unchecked" | "error" | "stale";

export interface DeliveryPicture {
  ref: string;
  label: string;
}

export interface Delivery {
  state: "done" | "stopped";
  check: DeliveryCheck;
  ran: { label: string; result: string } | null;
  notChecked: string;
  needs: string;
  /** Only http or https, with no login in it. */
  link: string | null;
  before: DeliveryPicture | null;
  after: DeliveryPicture | null;
}

/** What the badge says and its colour: only a finished, verified delivery is ever green. */
export type DeliveryTone = DeliveryCheck | "stopped";

const CHECKS: readonly DeliveryCheck[] = ["verified", "unchecked", "error", "stale"];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const text = (v: unknown) => (typeof v === "string" ? v : "");

/** A page a person may open: http or https only, no user or password. Any other scheme is dropped. */
export function safeHttpLink(raw: unknown): string | null {
  if (typeof raw !== "string" || !/^https?:\/\//i.test(raw)) return null;
  try {
    const u = new URL(raw);
    return u.username || u.password ? null : u.href;
  } catch {
    return null;
  }
}

const picture = (v: unknown): DeliveryPicture | null =>
  isObject(v) && typeof v.ref === "string" && v.ref ? { ref: v.ref, label: text(v.label) } : null;

/** The delivery on a message (or a question's answer), checked; null when it says none. */
export function deliveryOf(meta: unknown): Delivery | null {
  const d = isObject(meta) ? meta.delivery : null;
  if (!isObject(d)) return null;
  const ran = isObject(d.ran) && text(d.ran.label) ? { label: text(d.ran.label), result: text(d.ran.result) } : null;
  // Anything unknown reads as not checked: never green by accident.
  const check = CHECKS.includes(d.check as DeliveryCheck) ? (d.check as DeliveryCheck) : "unchecked";
  return {
    state: d.state === "stopped" ? "stopped" : "done",
    check,
    ran,
    notChecked: text(d.notChecked),
    needs: text(d.needs),
    link: safeHttpLink(d.link),
    before: picture(d.before),
    after: picture(d.after),
  };
}

export const deliveryTone = (d: Pick<Delivery, "state" | "check">): DeliveryTone =>
  d.state === "stopped" ? "stopped" : d.check;

/** The badge's words: how it stands. */
export const deliveryWord = (tone: DeliveryTone) => `deliveryCheck.${tone}` as const;

const WORST: readonly DeliveryTone[] = ["error", "stopped", "stale", "unchecked", "verified"];

/** The tone a row standing for several pieces of work says: the worst of theirs; null when none says one. */
export function worstDelivery(list: readonly unknown[]): DeliveryTone | null {
  const tones = list.flatMap((item) => {
    const d = deliveryOf(item);
    return d ? [deliveryTone(d)] : [];
  });
  return WORST.find((tone) => tones.includes(tone)) ?? null;
}
