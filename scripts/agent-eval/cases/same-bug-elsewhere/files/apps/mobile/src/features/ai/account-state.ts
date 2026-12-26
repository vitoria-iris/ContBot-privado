/** What an AI account's row says of its plan's limit on the phone. */
export function accountState(used: number): "available" | "spent" {
  return used > 100 ? "spent" : "available";
}
