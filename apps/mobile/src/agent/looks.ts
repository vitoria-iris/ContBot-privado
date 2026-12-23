import type { MascotShape } from "@contobot/tokens/look";
import type { AgentColorName, EyeStyle } from "@contobot/ui/agent/engine";

/** What the engine needs to draw an agent. */
export interface AgentLookInput {
  color: AgentColorName;
  eyes: EyeStyle;
  /** An accessory name from the engine (`hat`, `cap`, …); "none" or unknown draws nothing. */
  accessory?: string;
  /** Optional: keeps this agent's idle life out of step with the others. */
  id?: string;
  /** Who it is, for its ContoBot (`botDoAgente`: the identity's bot by name or handle, else a free bot by its trade). */
  name?: string;
  handle?: string;
  role?: string;
  /** `right_hand`: the team's right hand (ADR 0137), drawn as ContoBot whatever its name. */
  builtin?: string | null;
  /** Its real photo (a backend path), shown instead of the drawing when it loads. */
  photo?: string | null;
  /** The photo animated in each state, a light GIF each (docs/adr/doug-0167-animated-agent-pictures.md). */
  photoMoods?: Partial<Record<"idle" | "working" | "waiting" | "sleeping", string>> | null;
  /** The ContoBot form picked for it: with one, the bot is drawn as picked (form, color, eyes, accessory). */
  shape?: string;
  /** A free figure of the kit picked for it, drawn instead of `shape`. */
  figure?: string;
  /** The body's material picked for it: glass, plush or flat. */
  material?: string;
  /** ContBot's felt mascot saved in its look (form and color); without them, the defaults (`mascotFor`). */
  mascot?: MascotShape;
  mascotColor?: `#${string}`;
}

/**
 * Agents' looks by id, for places that only know an id (a toast with `agentId`). Screens that load the
 * agents call `rememberAgentLooks`; nothing else is stored.
 */
const looks = new Map<string, AgentLookInput>();

export function rememberAgentLooks(list: Iterable<{ id: string } & AgentLookInput>): void {
  for (const a of list)
    looks.set(a.id, {
      color: a.color,
      eyes: a.eyes,
      accessory: a.accessory,
      id: a.id,
      ...(a.name ? { name: a.name } : {}),
      ...(a.handle ? { handle: a.handle } : {}),
      ...(a.role ? { role: a.role } : {}),
      ...(a.builtin ? { builtin: a.builtin } : {}),
      ...(a.photo ? { photo: a.photo } : {}),
      ...(a.shape ? { shape: a.shape } : {}),
      ...(a.figure ? { figure: a.figure } : {}),
      ...(a.material ? { material: a.material } : {}),
      ...(a.mascot ? { mascot: a.mascot } : {}),
      ...(a.mascotColor ? { mascotColor: a.mascotColor } : {}),
    });
}

export const lookOf = (id: string): AgentLookInput | undefined => looks.get(id);
