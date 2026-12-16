import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@dougbot/ui/testing/dom";

setupDom();

import { INLINE, MENTION, parseMarkdown } from "@dougbot/ui/markdown";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { setMenuLook } from "@/lib/context-menu";
import { onItsLine, quoteSelection, withQuote } from "@/lib/quote-selection";
import { ADA_ID, createFakeApi, ENG_ID, NOW, ORG_ID, seedDm, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

// "Citar trecho": the words selected in a message go quoted into the box "Responder" opens.

afterEach(() => {
  const selection = window.getSelection();
  selection?.removeAllRanges();
  if (selection) Reflect.deleteProperty(selection, "containsNode");
  setMenuLook("ours");
  delete (window as { __agentesDesktop?: unknown }).__agentesDesktop;
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  cleanup();
});

const frame = () => act(() => new Promise((r) => setTimeout(r, 40)));
const panel = () => screen().getByRole("complementary", { name: "Thread" });
const box = (name = "Responder na thread", at: HTMLElement = panel()) =>
  within(at).getByRole("combobox", { name }) as HTMLTextAreaElement;
const rowIn = (root: ParentNode, id: string) => root.querySelector(`[data-message-id="${id}"]`) as HTMLElement;

/** Selects `words` inside a message's text. */
function select(row: HTMLElement, words: string) {
  const node = document
    .createTreeWalker(row, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.textContent?.includes(words) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
    })
    .nextNode();
  if (!node?.parentElement) throw new Error(`no "${words}"`);
  const range = document.createRange();
  const from = (node.textContent ?? "").indexOf(words);
  range.setStart(node, from);
  range.setEnd(node, from + words.length);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  // The test DOM's `containsNode` misses an element the selection only partly covers, which browsers count.
  if (selection) selection.containsNode = (at: Node) => at.contains(node);
  return node.parentElement;
}
const rightClick = async (row: HTMLElement, words: string) => {
  const at = select(row, words);
  await act(async () => fireEvent.contextMenu(at, { clientX: 40, clientY: 60 }));
  await settle(2);
  return screen().getByRole("menu", { name: "Ações" });
};
const quote = async (row: HTMLElement, words: string) => {
  const menu = await rightClick(row, words);
  await act(async () => fireEvent.click(within(menu).getByRole("menuitem", { name: "Citar trecho" })));
  await settle(8);
  await frame();
};
const names = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole("menuitem")
    .map((i) => i.textContent);
const posted = (state: ReturnType<typeof seedState>) => state.calls.find((c) => c.method === "chat.post")?.args[2];

const seeded = () => {
  const state = seedState();
  state.messages.push({
    id: "t-1",
    channelId: ENG_ID,
    threadId: "m-1",
    author: { type: "agent", id: ADA_ID },
    body: "o token expira em 15 minutos",
    mentionedAgentIds: [],
    agentRunId: null,
    createdAt: new Date(NOW.getTime() - 30 * 60_000).toISOString(),
    meta: {},
  } as (typeof state.messages)[number]);
  return state;
};

describe("the quote", () => {
  const readBack = (text: string) => {
    const blocks = parseMarkdown(quoteSelection(text), { breaks: true });
    expect(blocks).toHaveLength(1);
    const [only] = blocks;
    if (only?.type !== "quote") throw new Error("not a quote");
    return only.text;
  };

  test("several paragraphs, lists, headings, tables and fences stay one quote with the same words", () => {
    for (const text of [
      "uma linha",
      "primeira\n\nsegunda\r\n  recuada",
      "# título\n- item\n1. outro\n---\n```\ncódigo\n```",
      "| a | b |\n|---|---|\n> já citado",
      "::card[w1]",
      "veja https://exemplo.com/a_b_c agora",
    ])
      expect(readBack(text)).toBe(text.replace(/\r\n/g, "\n"));
    expect(readBack("linha\n".repeat(5000))).toBe("linha\n".repeat(5000).trim());
  });

  test("a line of code keeps the characters formatting would eat", () => {
    expect(quoteSelection("class A:\n  def __init__(self):")).toBe("> class A:\n>   `def __init__(self):`");
    expect("`def __init__(self):`".match(INLINE)?.[0]).toBe("`def __init__(self):`");
    expect(quoteSelection("https://exemplo.com/__a__")).toBe("> https://exemplo.com/__a__");
  });

  test("someone named in the passage is not called again; an email stays as it was", () => {
    const text = quoteSelection("@ada fala com @bruno e @todos: a@b.com");
    expect([...text.matchAll(MENTION)]).toHaveLength(0);
    expect(text.replaceAll("\u2060", "")).toBe("> @ada fala com @bruno e @todos: a@b.com");
    expect(text).toContain("a@b.com");
  });

  test("a mention stays on its line; a real break beside one stays too", () => {
    const body = document.createElement("div");
    body.innerHTML =
      '<p>fala com <b style="display:inline-flex">@ada</b>, hoje</p><p>oi<br><b style="display:inline-flex">@ada</b><br>tchau</p><pre>x\n@ada\ndef</pre>';
    document.body.append(body);
    const range = document.createRange();
    range.selectNodeContents(body);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    expect(onItsLine("fala com \n@ada\n, hoje\n\noi\n\n@ada\n\ntchau\n\nx\n@ada\ndef", selection)).toBe(
      "fala com @ada, hoje\n\noi\n@ada\ntchau\n\nx\n@ada\ndef",
    );
    body.remove();
  });

  test("it goes after the draft", () => {
    expect(withQuote("", "> a")).toBe("> a\n\n");
    expect(withQuote("rascunho \n", "> a")).toBe("rascunho\n\n> a\n\n");
  });
});

describe("the menu", () => {
  test("with words selected: right after Responder, the rest as it was; with none, no Citar trecho", async () => {
    await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api: createFakeApi(seeded()) });
    await settle(8);
    const row = rowIn(document, "m-1");
    expect(names(await rightClick(row, "devolvendo 401"))).toEqual([
      "Copiar",
      "Responder",
      "Citar trecho",
      "Copiar link da mensagem",
      "Salvar na wiki",
    ]);
    await act(async () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }));
    await settle(2);
    window.getSelection()?.removeAllRanges();
    await act(async () => fireEvent.contextMenu(row, { clientX: 40, clientY: 60 }));
    await settle(2);
    expect(names(screen().getByRole("menu", { name: "Ações" }))).not.toContain("Citar trecho");
  });

  test("where the person can't write, it isn't offered", async () => {
    const state = seeded();
    const channel = state.channels.find((c) => c.id === ENG_ID);
    if (!channel) throw new Error("no channel");
    Object.assign(channel, { can: { ...channel.can, post: false } });
    await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api: createFakeApi(state) });
    await settle(8);
    expect(names(await rightClick(rowIn(document, "m-1"), "devolvendo 401"))).not.toContain("Citar trecho");
  });

  test("the desktop app's system menu has it too, and its choice quotes", async () => {
    const drawn: { token: number; items: { id?: string; label?: string }[] }[] = [];
    const w = window as unknown as Record<string, unknown>;
    w.__agentesDesktop = { version: "0.6.0" };
    w.__TAURI_INTERNALS__ = {
      invoke: async (cmd: string, args: (typeof drawn)[number]) => {
        if (cmd === "context_menu") drawn.push(args);
        return cmd === "this_mac" ? { orgs: [] } : {};
      },
    };
    setMenuLook("system");
    await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api: createFakeApi(seeded()) });
    await settle(8);
    const at = select(rowIn(document, "m-1"), "devolvendo 401");
    await act(async () => fireEvent.contextMenu(at));
    await settle(2);
    const asked = drawn.at(-1);
    expect(asked?.items.map((i) => i.id)).toEqual(["copy", "reply", "quote", undefined, "copy-link", "wiki"]);
    await act(async () => (w.__agentesContextMenu as (t: string, id: string) => void)(String(asked?.token), "quote"));
    await settle(8);
    await frame();
    expect(box().value).toBe("> devolvendo 401\n\n");
  });
});

describe("quoting", () => {
  test("in a channel: the thread opens with the passage, the cursor under it, and it goes out quoted", async () => {
    const state = seeded();
    await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api: createFakeApi(state) });
    await settle(8);
    await quote(rowIn(document, "m-1"), "devolvendo 401");
    const el = box();
    expect(el.value).toBe("> devolvendo 401\n\n");
    expect(document.activeElement).toBe(el);
    expect(el.selectionStart).toBe(el.value.length);
    await act(async () => fireEvent.change(el, { target: { value: `${el.value}desde quando?` } }));
    await act(async () => fireEvent.click(within(panel()).getByRole("button", { name: "Enviar" })));
    await settle(8);
    expect(posted(state)).toMatchObject({ body: "> devolvendo 401\n\ndesde quando?", threadId: "m-1" });
    const shown = [...panel().querySelectorAll(".md--message blockquote")].at(-1);
    expect(shown?.textContent).toBe("devolvendo 401");
  });

  test("with the thread already open and a draft in it: the draft stays, the quote goes after it, once", async () => {
    await renderApp(`/org/${ORG_ID}/c/${ENG_ID}?thread=m-1&tm=t-1`, { api: createFakeApi(seeded()) });
    await settle(10);
    await act(async () => fireEvent.change(box(), { target: { value: "meu rascunho" } }));
    const inChannel = [...document.querySelectorAll<HTMLElement>('[data-message-id="m-1"]')].find(
      (el) => !panel().contains(el),
    );
    if (!inChannel) throw new Error("no message in the channel");
    await quote(inChannel, "devolvendo 401");
    expect(box().value).toBe("meu rascunho\n\n> devolvendo 401\n\n");
  });

  test("a draft left in a closed thread is there, with the quote after it", async () => {
    await renderApp(`/org/${ORG_ID}/c/${ENG_ID}?thread=m-1`, { api: createFakeApi(seeded()) });
    await settle(10);
    await act(async () => fireEvent.change(box(), { target: { value: "de antes" } }));
    await act(async () => fireEvent.click(within(panel()).getByRole("button", { name: "Fechar a thread" })));
    await settle(6);
    await quote(rowIn(document, "m-1"), "devolvendo 401");
    expect(box().value).toBe("de antes\n\n> devolvendo 401\n\n");
  });

  test("in a thread, an agent's message: answers it as Responder does, and the quote can be taken out", async () => {
    const state = seeded();
    await renderApp(`/org/${ORG_ID}/c/${ENG_ID}?thread=m-1`, { api: createFakeApi(state) });
    await settle(10);
    await quote(rowIn(panel(), "t-1"), "expira em 15");
    expect(panel().querySelector(".composer-quote")?.textContent).toContain("Respondendo a Ada");
    expect(box().value).toBe("> expira em 15\n\n");
    expect(document.activeElement).toBe(box());
    await act(async () => fireEvent.change(box(), { target: { value: "sem citar" } }));
    await act(async () => fireEvent.click(within(panel()).getByRole("button", { name: "Enviar" })));
    await settle(8);
    expect(posted(state)).toMatchObject({ body: "sem citar", threadId: "m-1", replyTo: "t-1" });
  });

  test("in a DM with an agent", async () => {
    const state = seedState();
    const dm = seedDm(state, { type: "agent", id: ADA_ID });
    const first = state.messages.find((m) => m.id === `m-${dm}`);
    if (!first) throw new Error("no message in the DM");
    const words = first.body.split(" ").slice(0, 2).join(" ");
    await renderApp(`/org/${ORG_ID}/dm/agent/${ADA_ID}`, { api: createFakeApi(state) });
    await settle(12);
    await quote(rowIn(document, first.id), words);
    expect(box().value).toBe(`> ${words}\n\n`);
  });
});
