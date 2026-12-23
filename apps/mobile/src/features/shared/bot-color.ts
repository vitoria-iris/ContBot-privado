import type { AgentLookInput } from "@/agent/looks";
import { mascotFor } from "@/agent/mascot";

/**
 * The mascot's own color, as `#RRGGBB`: its glow on its profile, its conversation's accent, the wash of its tile on
 * Conversas and the bar of its planned work. An agent's `color` names a sky; this is the felt its mascot is drawn in,
 * from its look or the form's default.
 */
export function botColor(look: AgentLookInput): string {
  return mascotFor(look).color;
}
