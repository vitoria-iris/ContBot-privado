/** What the OpenCode card says of its plan's limit: the part used, 0 to 100, as the plan's program reports it. */
export function opencodeState(usedPercent: number): "available" | "spent" {
  if (usedPercent > 100) return "spent";
  return "available";
}
