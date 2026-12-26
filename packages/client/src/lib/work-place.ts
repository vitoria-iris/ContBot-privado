import type { AgentWorkPlace } from "../api/types";

/** "Onde trabalha" (docs/adr/doug-0229-where-an-agent-works.md), in the order both apps list it. */
export const WORK_PLACE_CHOICES: readonly AgentWorkPlace[] = ["computer_first", "computer_only", "server", "auto"];
