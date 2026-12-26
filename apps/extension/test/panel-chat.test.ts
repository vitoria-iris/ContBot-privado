import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { setupDom } from "../../../packages/ui/testing/dom";
import { chatView } from "../src/panel-chat";
import { attachmentTray, fileCards } from "../src/panel-files";

setupDom();

const globals = globalThis as { chrome?: unknown; XMLHttpRequest?: unknown };
const originalChrome = globals.chrome;
const base = "https://test.invalid/api/app/organizations/workspace/artifacts";

beforeEach(() => {
  globals.chrome = { i18n: { getMessage: (key: string) => key } };
  document.documentElement.lang = "pt-BR";
});

afterEach(() => {
  if (originalChrome === undefined) delete globals.chrome;
  else globals.chrome = originalChrome;
});

describe("panel conversation", () => {
  it("keeps the reading position until the person jumps back to the latest message", () => {
    const chat = chatView();
    Object.defineProperty(chat.list, "scrollHeight", { value: 800 });
    chat.list.scrollTop = 90;
    chat.list.dispatchEvent(new Event("scroll"));
    chat.scrollDown();
    expect(chat.list.scrollTop).toBe(90);
    const latest = chat.view.querySelector("button");
    expect(latest?.hidden).toBe(false);
    latest?.click();
    expect(chat.list.scrollTop).toBe(800);
    expect(latest?.hidden).toBe(true);
    chat.disconnect();
  });
});

describe("panel attachments", () => {
  it("links the newest visible version and falls back to a file icon if the thumbnail fails", () => {
    const artifacts = [
      { id: "a/b", version: 1, title: "old.png" },
      { id: "a/b", version: 2, title: "new.png" },
      { id: "removed", deleted: true },
      { id: "vector", version: 1, title: "vector.svg" },
    ];
    const files = fileCards({ artifacts }, base);
    expect(files?.querySelectorAll("a").length).toBe(2);
    expect(files?.querySelector("a")?.href).toBe(`${base}/a%2Fb/file?version=2`);
    expect(files?.querySelectorAll("img").length).toBe(1);
    const preview = files?.querySelector("img");
    expect(preview?.src).toBe(`${base}/a%2Fb/picture?size=tile&version=2`);
    preview?.dispatchEvent(new Event("error"));
    expect(files?.querySelectorAll(".icon--file").length).toBe(2);
    expect(fileCards({ artifacts: [{ id: "gone", deleted: true }] }, base)).toBeNull();
  });

  it("keeps the current selection on an oversized batch and lets the user remove a file", () => {
    const files = attachmentTray(document.createElement("textarea"), () => {});
    const file = new File(["data"], "report.csv");
    files.add([file]);
    files.add(Array(10).fill(file));
    expect(files.count).toBe(1);
    expect(files.tray.querySelector(".picked-note")?.textContent).toBe("filesLimit");
    files.tray.querySelector("button")?.click();
    expect(files.count).toBe(0);
    expect(files.tray.textContent).toBe("");
  });

  it("retries only the failed upload and cancels in-flight files when leaving the chat", async () => {
    const original = globals.XMLHttpRequest;
    const sent: FormData[] = [];
    globals.XMLHttpRequest = class {
      upload = {};
      status = 0;
      response = {};
      onloadend = () => {};
      open() {}
      send(form: FormData) {
        sent.push(form);
        if (sent.length === 4) return;
        this.status = sent.length === 2 ? 503 : 201;
        this.response = { id: `id${sent.length}` };
        this.onloadend();
      }
      abort() {
        this.onloadend();
      }
    };
    try {
      const input = document.createElement("textarea");
      const files = attachmentTray(input, () => {});
      files.add([new File(["1"], "one.csv"), new File(["2"], "two.csv")]);
      expect(await files.upload(base, "channel", "thread")).toBeNull();
      expect(files.count).toBe(2);
      expect(input.readOnly).toBe(false);
      const result = await files.upload(base, "channel", "thread");
      expect(result?.map((file) => file.id)).toEqual(["id1", "id3"]);
      expect(sent.map((form) => (form.get("file") as File).name)).toEqual(["one.csv", "two.csv", "two.csv"]);
      expect(sent[0]?.get("threadId")).toBe("thread");
      files.clear();
      files.add([new File(["3"], "three.csv")]);
      const pending = files.upload(base, "other", null);
      expect(files.busy).toBe(true);
      expect(sent[3]?.has("threadId")).toBe(false);
      files.clear();
      expect(await pending).toBeNull();
      expect(files.busy).toBe(false);
      expect(files.tray.textContent).toBe("");
    } finally {
      globals.XMLHttpRequest = original;
    }
  });
});
