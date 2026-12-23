/** The message an approval came from, in words and as an address (the web's and the phone's cards). */
import { messagePath } from "@contobot/tokens/message-links";
import type { ApprovalSourceMessage } from "../api/types";
import type { Words } from "./routine-view";

/**
 * Where "Abrir na conversa" goes, a path of the app's: the conversation at the message (a reply in its thread), a
 * task's on the task, a file's on the file.
 */
export function approvalSourcePath(orgId: string, m: ApprovalSourceMessage): string {
  if (m.kind === "task" && m.issueNumber !== null) return `/org/${orgId}/issues/${m.issueNumber}?m=${m.id}`;
  if (m.kind === "file" && m.artifactId) return `/org/${orgId}/drive/${m.artifactId}?m=${m.id}`;
  return messagePath(orgId, m);
}

/** Who asked and where: "Ana em #geral". `someone`: the words for an author whose account is gone. */
export function approvalSourceWho(m: ApprovalSourceMessage, someone: string): Words {
  const author = m.authorName ?? someone;
  if (m.kind === "dm") return { key: "approval.askedIn.inDm", values: { author } };
  if (m.kind === "task") return { key: "approval.askedIn.inTask", values: { author, number: m.issueNumber ?? "" } };
  if (m.kind === "file") return { key: "approval.askedIn.inFile", values: { author, name: m.name ?? "" } };
  return { key: "approval.askedIn.inChannel", values: { author, name: m.name ?? "" } };
}
