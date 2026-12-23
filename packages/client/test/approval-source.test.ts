import { expect, test } from "bun:test";
import type { ApprovalSourceMessage } from "../src/api/types";
import { approvalSourcePath, approvalSourceWho } from "../src/lib/approval-source";

const message: ApprovalSourceMessage = {
  id: "m1",
  channelId: "c1",
  threadId: null,
  authorName: "Ana",
  kind: "channel",
  name: "geral",
  issueNumber: null,
  artifactId: null,
  createdAt: "2026-12-23T12:00:00.000Z",
  excerpt: "Pode enviar?",
};

test("the link opens the conversation at the message, wherever it was asked", () => {
  expect(approvalSourcePath("o1", message)).toBe("/org/o1/c/c1?m=m1");
  expect(approvalSourcePath("o1", { ...message, threadId: "t1" })).toBe("/org/o1/threads/t1?m=m1");
  expect(approvalSourcePath("o1", { ...message, kind: "task", issueNumber: 7 })).toBe("/org/o1/issues/7?m=m1");
  expect(approvalSourcePath("o1", { ...message, kind: "file", artifactId: "f1" })).toBe("/org/o1/drive/f1?m=m1");
});

test("an author whose account is gone is still named as someone", () => {
  expect(approvalSourceWho({ ...message, authorName: null, kind: "dm" }, "Alguém")).toEqual({
    key: "approval.askedIn.inDm",
    values: { author: "Alguém" },
  });
});
