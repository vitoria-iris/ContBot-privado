import { afterAll, beforeEach, expect, test } from "bun:test";
import type { AgentCall } from "../src/agents";
import type { ControlFacts } from "../src/risk";
import type { AgentMode } from "../src/settings";

/**
 * Every step an agent takes in the person's tab is checked before it is done, and the yes is for what was shown
 * (docs/adr/doug-0228-extension-for-accounting-and-the-store.md). Chrome is a fake: `page.facts` is what the page says
 * is under the click each time it is asked.
 */

const g = globalThis as unknown as Record<string, unknown>;
const before = { chrome: g.chrome, document: g.document };
afterAll(() => Object.assign(g, before));

const node = (): Record<string, unknown> => {
  const n: Record<string, unknown> = { dataset: {}, classList: { add() {}, remove() {} } };
  for (const m of ["append", "replaceChildren", "setAttribute"]) n[m] = () => undefined;
  return n;
};

interface Page {
  /** One answer per check; the last one stays. */
  facts: (Partial<ControlFacts> | Error)[];
  clicks: number;
  keys: string[];
  typed: string[];
  questions: string[];
}
let page: Page;
let answer: (n: number) => boolean | "stop" | "wait";
let stored: Record<string, unknown>;
let readSettings: Promise<void>;

const fact = (f: Partial<ControlFacts>): ControlFacts => ({
  kind: "button",
  name: "",
  hint: "",
  context: "",
  submits: false,
  pointer: true,
  href: "",
  opens: false,
  search: false,
  multiline: false,
  form: null,
  mark: "1",
  ...f,
});

function fakeChrome() {
  const listeners: ((m: unknown) => void)[] = [];
  const on = { addListener() {}, removeListener() {} };
  return {
    i18n: { getMessage: (name: string, sub?: string | string[]) => `${name} ${[sub ?? []].flat().join(" | ")}` },
    storage: {
      local: {
        get: async () => {
          await readSettings;
          return stored;
        },
        set: async () => undefined,
      },
      onChanged: on,
    },
    runtime: {
      connect: () => ({
        postMessage: (m: { type: string; waiting?: { label: string; tabId: number } | null }) => {
          if (m.type !== "approval-state" || !m.waiting) return;
          page.questions.push(m.waiting.label);
          const said = answer(page.questions.length);
          if (said === "wait") return;
          const reply =
            said === "stop"
              ? { type: "stop-requested", tabId: 7 }
              : { type: "approval-decision", tabId: 7, approved: said };
          setTimeout(() => {
            for (const l of listeners) l(reply);
          }, 0);
        },
        onMessage: { addListener: (l: (m: unknown) => void) => listeners.push(l) },
        onDisconnect: on,
      }),
      sendMessage: async () => ({ ok: true }),
    },
    tabs: { get: async () => ({ id: 7, url: "https://exemplo.test/" }), onRemoved: on, onUpdated: on },
    debugger: {
      onDetach: on,
      onEvent: on,
      sendCommand: async (_: unknown, method: string, params?: Record<string, unknown>) => {
        if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "f", loaderId: "l" } } };
        if (method === "Page.createIsolatedWorld") return { executionContextId: 1 };
        if (method === "Input.dispatchMouseEvent" && params?.type === "mousePressed") page.clicks++;
        if (method === "Input.dispatchKeyEvent" && params?.type !== "keyUp") page.keys.push(String(params?.key));
        if (method === "Input.insertText") page.typed.push(String(params?.text));
        if (method !== "Runtime.evaluate") return {};
        const code = String(params?.expression);
        const value = (v: unknown) => ({ result: { value: v } });
        if (code.includes("factsOf(")) {
          const f = page.facts.length > 1 ? page.facts.shift() : page.facts[0];
          if (f instanceof Error) throw f;
          return value(fact(f ?? {}));
        }
        if (code.includes("pointOf(")) return value({ x: 10, y: 10, covered: null });
        if (code.includes("stateOf(")) return value({ checked: false, field: true, select: false });
        return value({});
      },
    },
  };
}

beforeEach(() => {
  page = { facts: [{}], clicks: 0, keys: [], typed: [], questions: [] };
  answer = () => true;
  stored = {};
  readSettings = Promise.resolve();
  g.chrome = fakeChrome();
  g.document = { createElement: node, createElementNS: node };
});

async function agents(mode: AgentMode | null) {
  stored = mode ? { agentMode: mode } : {};
  const { createAgents } = await import("../src/agents");
  const bar = node();
  const a = createAgents({
    bar: () => bar as unknown as HTMLElement,
    tabId: () => 7,
    changed: () => undefined,
    session: () => ({ key: "k", title: "t" }),
  });
  // Allow, as the person gives it in the bar.
  let allow: (() => void) | undefined;
  (g.document as { createElement: unknown }).createElement = () => {
    const n = node();
    Object.defineProperty(n, "onclick", {
      set: (f: () => void) => {
        if (!allow) allow = f;
      },
    });
    return n;
  };
  const yes = a.answer({ agent: AGENT, op: "ask" });
  await new Promise((r) => setTimeout(r, 0));
  if (!a.allowed) allow?.();
  await yes;
  expect(a.allowed).toBe(true);
  return a;
}

const AGENT = { id: "a1", name: "Ana" };
const act = (action: Record<string, unknown>): AgentCall => ({ agent: AGENT, op: "act", action: action as never });
const CLICK = act({ kind: "click", at: { ref: "e1" } });

test("with nothing chosen it is Aprovar envios: a send waits for the yes", async () => {
  const a = await agents(null);
  expect(a.mode).toBe("approve");
  page.facts = [{ name: "Salvar" }];
  expect((await a.answer(CLICK)).ok).toBe(true);
  expect(page.questions).toEqual(["agentConfirm Ana | Salvar"]);
  expect(page.clicks).toBe(1);
});

test("a call that comes before the settings are read waits for them", async () => {
  let open = () => {};
  readSettings = new Promise((r) => {
    open = r;
  });
  const { createAgents } = await import("../src/agents");
  const a = createAgents({
    bar: () => null,
    tabId: () => 7,
    changed: () => undefined,
    session: () => ({ key: "k", title: "t" }),
  });
  expect(a.mode).toBe("approve");
  stored = { agentMode: "auto" };
  const asked = a.answer({ agent: AGENT, op: "ask" });
  await new Promise((r) => setTimeout(r, 5));
  expect(a.allowed).toBe(false);
  open();
  expect(await asked).toEqual({ ok: true, allowed: true });
  expect(a.mode).toBe("auto");
});

test("a no: nothing is clicked and the agent is told", async () => {
  const a = await agents("approve");
  answer = () => false;
  page.facts = [{ name: "Transmitir" }];
  expect(await a.answer(CLICK)).toMatchObject({ ok: false, code: "declined" });
  expect(page.clicks).toBe(0);
});

test("whoever chose Automático keeps it: a send goes, a critical step asks", async () => {
  const a = await agents("auto");
  expect(a.mode).toBe("auto");
  page.facts = [{ name: "Salvar" }];
  await a.answer(CLICK);
  expect(page.questions).toEqual([]);
  page.facts = [{ name: "Transmitir" }];
  await a.answer(CLICK);
  expect(page.questions).toHaveLength(1);
  expect(page.clicks).toBe(2);
});

test("a check that fails asks, in both modes", async () => {
  for (const mode of ["approve", "auto"] as const) {
    page = { facts: [new Error("boom")], clicks: 0, keys: [], typed: [], questions: [] };
    const a = await agents(mode);
    answer = () => false;
    expect(await a.answer(CLICK)).toMatchObject({ ok: false, code: "declined" });
    expect(page.questions).toEqual(["agentConfirmUnknown Ana"]);
    expect(page.clicks).toBe(0);
  }
});

test("the target changed after the yes: asked again, about the new one", async () => {
  const a = await agents("approve");
  page.facts = [{ name: "Salvar" }, { name: "Excluir", mark: "2" }];
  answer = (n) => n === 1;
  expect(await a.answer(CLICK)).toMatchObject({ ok: false, code: "declined" });
  expect(page.questions).toEqual(["agentConfirm Ana | Salvar", "agentConfirmChanged  agentConfirm Ana | Excluir"]);
  expect(page.clicks).toBe(0);
});

test("a control that turns into another under the pointer asks, even when the first asked nothing", async () => {
  const a = await agents("auto");
  page.facts = [{ name: "Detalhes" }, { name: "Excluir" }];
  answer = () => false;
  expect(await a.answer(CLICK)).toMatchObject({ ok: false, code: "declined" });
  expect(page.clicks).toBe(0);
});

test("a page that changes under every click is given up on", async () => {
  const a = await agents("approve");
  page.facts = Array.from({ length: 30 }, (_, i) => ({ name: "Salvar", mark: `m${i}` }));
  expect((await a.answer(CLICK)).ok).toBe(false);
  expect(page.clicks).toBe(0);
});

test("Parar during the question stops the step", async () => {
  const a = await agents("approve");
  answer = () => "stop";
  page.facts = [{ name: "Salvar" }];
  expect(await a.answer(CLICK)).toMatchObject({ ok: false, code: "stopped" });
  expect(page.clicks).toBe(0);
  expect(await a.answer(CLICK)).toMatchObject({ ok: false, code: "stopped" });
});

test("every step that can click or change the page is checked, keys and listening too", async () => {
  const a = await agents("auto");
  answer = () => false;
  page.facts = [{ name: "Excluir" }];
  const at = { ref: "e1" };
  const calls: AgentCall[] = [
    ...["click", "double_click", "right_click", "check", "uncheck"].map((kind) => act({ kind, at })),
    act({ kind: "fill", at, text: "x" }),
    act({ kind: "type", at, text: "x" }),
    act({ kind: "press", key: "Enter" }),
    act({ kind: "press", key: "Space" }),
    { agent: AGENT, op: "listen", ref: "e1" },
  ];
  for (const c of calls) expect(await a.answer(c)).toMatchObject({ ok: false, code: "declined" });
  expect(page).toMatchObject({ clicks: 0, keys: [], typed: [] });
});

test("filling, ticking and the way out of a dialog never ask", async () => {
  const a = await agents("approve");
  page.facts = [{ kind: "field", name: "Valor a pagar" }];
  expect((await a.answer(act({ kind: "fill", at: { ref: "e1" }, text: "10,00" }))).ok).toBe(true);
  page.facts = [{ kind: "box", name: "Cliente ativo" }];
  expect((await a.answer(act({ kind: "check", at: { ref: "e1" } }))).ok).toBe(true);
  page.facts = [{ name: "Cancelar", context: "Deseja excluir?" }];
  expect((await a.answer(CLICK)).ok).toBe(true);
  expect(page.questions).toEqual([]);
  expect(page.typed).toEqual(["10,00"]);
});
