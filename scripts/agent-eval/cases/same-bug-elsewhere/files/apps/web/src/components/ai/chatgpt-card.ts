/** What the ChatGPT card says of its plan's limit: the part used, 0 to 100, as the plan's program reports it. */
export function chatgptState(usedPercent: number): "available" | "spent" {
  if (usedPercent > 100) return "spent";
  return "available";
}
