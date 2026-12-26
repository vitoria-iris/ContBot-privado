/**
 * The extension in a real Chrome (`bun apps/server/scripts/extension-chrome.ts`): a ContoBot server of this checkout
 * in memory, a made-up accounting page on this computer, and an agent's calls through the server to the panel, answered
 * with real clicks (docs/adr/doug-0228-extension-for-accounting-and-the-store.md). No account, no site outside this
 * computer, nothing kept. Needs Google Chrome (`CHROME` names another). `--shots <folder>` saves
 * pictures.
 */
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { desc, eq, schema } from "@contobot/db";
import { callTab, type TabCall, TabLinkError, tabLinkOf } from "@contobot/engine";
import type { SocketData } from "../src/realtime/ws";
import { type Browser, createTestServer, seedOrg, signUp } from "../test/harness";

const HERE = join(import.meta.dir, "../../extension");
const EMAIL = "teste@example.com";
const shots = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : undefined;
if (shots) mkdirSync(shots, { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const PAGE = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Escrita fiscal de teste</title>
<style>body{font:15px system-ui;margin:32px;max-width:720px}label{display:block;margin:8px 0}button{margin:6px 6px 6px 0;padding:8px 12px}dialog{padding:20px}</style>
<h1>Empresa Fictícia Ltda.</h1>
<nav><a href="/menu/transmissoes">Transmissões</a> <a href="/menu/periodo-de-emissao">Período de emissão</a>
<a href="#" onclick="did('falso')">Importações</a></nav>
<form id="f" onsubmit="event.preventDefault();did('form')">
<label>Descrição <input id="desc" name="desc"></label>
<label>Valor a pagar <input id="valor" name="valor"></label>
<label><input type="checkbox" id="ativo"> Cliente ativo</label>
<label>Competência <select id="comp"><option>Janeiro</option><option>Fevereiro</option></select></label>
<button type="button" id="salvar" onclick="did('salvar')">Salvar</button>
<button type="button" id="cancelar" onclick="did('cancelar')">Cancelar</button></form>
<p><button id="transmitir" onclick="did('transmitir')">Transmitir</button>
<button id="excluir" onclick="did('excluir')">Excluir</button>
<button id="consultar" onclick="did('consultar')">Consultar</button>
<button id="aderir" onclick="did('aderir')">Aderir ao parcelamento</button>
<button id="baixa" onclick="did('baixa')">Dar baixa</button>
<button id="pdf" onclick="did('pdf')">Baixar PDF</button>
<button id="mudo" onclick="did('mudo')"><svg width="16" height="16"><circle cx="8" cy="8" r="6"/></svg></button>
<button id="abrir" onclick="d.showModal()">Abrir aviso</button></p>
<iframe id="fr" style="width:300px;height:70px" srcdoc="<button onclick=&quot;parent.did('iframe')&quot;>Transmitir</button>"></iframe>
<dialog id="d"><p id="aviso">Confirma a transmissão da declaração?</p><button id="ok" onclick="did('ok');d.close()">OK</button>
<button id="fechar" onclick="did('fechar');d.close()">Fechar</button></dialog>
<script>window.done=[];const did=(x)=>done.push(x);const d=document.getElementById("d")</script></html>`;

// ── The server, its person and the page ──────────────────────────────────────────────────────────────────────────────

const manifest = JSON.parse(readFileSync(join(HERE, "static/manifest.json"), "utf8")) as { key?: string };
const digest = new Bun.CryptoHasher("sha256").update(Buffer.from(manifest.key ?? "", "base64")).digest("hex");
const EXTENSION = [...digest.slice(0, 32)].map((c) => String.fromCharCode(97 + Number.parseInt(c, 16))).join("");
const built = Bun.spawnSync(["bun", "scripts/build.ts"], { cwd: HERE });
if (built.exitCode !== 0) throw new Error(built.stderr.toString());

// A free port, found by taking it for a moment: the server's own address has to name it.
const spot = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
const PORT = spot.port as number;
await spot.stop(true);
const ORIGIN = `http://localhost:${PORT}`;
const t = await createTestServer({
  env: { PUBLIC_URL: ORIGIN, ALLOW_SIGNUP: "true", BROWSER_EXTENSION_IDS: EXTENSION },
});
const server = Bun.serve<SocketData>({
  port: PORT,
  hostname: "127.0.0.1",
  fetch: (req, srv) => t.realtime.fetch(req, srv, (r) => t.app.fetch(r)),
  websocket: t.realtime.websocket,
});
const site = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: () => new Response(PAGE, { headers: { "content-type": "text/html" } }),
});
let jar = "";
const request = async (path: string, init: { method?: string; json?: unknown } = {}) => {
  const res = await fetch(`${ORIGIN}${path}`, {
    method: init.method ?? (init.json === undefined ? "GET" : "POST"),
    headers: { origin: ORIGIN, cookie: jar, "content-type": "application/json" },
    ...(init.json === undefined ? {} : { body: JSON.stringify(init.json) }),
  });
  const set = res.headers.getSetCookie().map((c) => c.split(";")[0]);
  if (set.length) jar = set.join("; ");
  return res;
};
const owner: Browser = Object.assign(request, { cookie: () => jar });
await signUp(owner, EMAIL);
const { orgId, agentId } = await seedOrg(owner);
const [person] = await t.db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, EMAIL));
const userId = person?.id as string;

// ── Chrome, over its debugging pipe ──────────────────────────────────────────────────────────────────────────────────

const profile = mkdtempSync(join(tmpdir(), "contobot-chrome-"));
const chrome = spawn(
  process.env.CHROME ?? "google-chrome",
  [
    "--headless=new",
    "--no-sandbox",
    "--lang=pt-BR",
    "--no-first-run",
    "--window-size=1200,900",
    `--user-data-dir=${profile}`,
    "--remote-debugging-pipe",
    "--enable-unsafe-extension-debugging",
    "about:blank",
  ],
  { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], env: { ...process.env, LANGUAGE: "pt_BR" } },
);
const toChrome = chrome.stdio[3] as Writable;
const fromChrome = chrome.stdio[4] as Readable;
const waiting = new Map<number, { ok: (v: never) => void; no: (e: Error) => void }>();
let seq = 0;
let buffered = "";
fromChrome.setEncoding("utf8");
fromChrome.on("data", (chunk: string) => {
  buffered += chunk;
  for (let end = buffered.indexOf("\0"); end >= 0; end = buffered.indexOf("\0")) {
    const m = JSON.parse(buffered.slice(0, end)) as { id?: number; result?: unknown; error?: { message: string } };
    buffered = buffered.slice(end + 1);
    const w = m.id === undefined ? undefined : waiting.get(m.id);
    if (!w) continue;
    waiting.delete(m.id as number);
    if (m.error) w.no(new Error(m.error.message));
    else w.ok(m.result as never);
  }
});
const cdp = <T>(method: string, params: object = {}, sessionId?: string) =>
  new Promise<T>((ok, no) => {
    const id = ++seq;
    waiting.set(id, { ok, no });
    toChrome.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
  });

async function openPage(url: string) {
  const { targetId } = await cdp<{ targetId: string }>("Target.createTarget", { url, newWindow: true });
  const { sessionId } = await cdp<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
  const js = async <T>(expression: string) => {
    const out = await cdp<{ result: { value: T }; exceptionDetails?: { exception?: { description?: string } } }>(
      "Runtime.evaluate",
      { expression, awaitPromise: true, returnByValue: true, userGesture: true },
      sessionId,
    );
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description ?? "page error");
    return out.result.value;
  };
  const clickAt = async (x: number, y: number) => {
    for (const type of ["mousePressed", "mouseReleased"])
      await cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 }, sessionId);
  };
  return {
    js,
    clickAt,
    /** In front, where Chrome draws it and fires its scroll events. */
    front: () => cdp("Page.bringToFront", {}, sessionId),
    async until<T>(expression: string, ms = 15_000): Promise<T> {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
        const v = await js<T>(expression).catch(() => null);
        if (v) return v as T;
      }
      throw new Error(`never true: ${expression}\n${await js("document.body.innerText").catch(() => "")}`);
    },
    /** A real click on a button by its words. */
    async press(words: string) {
      const at = await this.until<{ x: number; y: number }>(
        `(()=>{const b=[...document.querySelectorAll("button")].find(b=>b.textContent.trim()===${JSON.stringify(words)}&&b.checkVisibility());if(!b)return null;b.scrollIntoView({block:"center"});const r=b.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await clickAt(at.x, at.y);
    },
    /** The same inside the card on the page, whose shadow root is closed to the page. */
    async pressOnCard(words: string) {
      interface Node {
        nodeId: number;
        nodeName: string;
        nodeValue?: string;
        children?: Node[];
        shadowRoots?: Node[];
      }
      const text = (n: Node): string => (n.nodeValue ?? "") + (n.children ?? []).map(text).join("");
      const find = (n: Node): Node | null => {
        if (n.nodeName === "BUTTON" && text(n).trim() === words) return n;
        for (const c of [...(n.shadowRoots ?? []), ...(n.children ?? [])]) {
          const f = find(c);
          if (f) return f;
        }
        return null;
      };
      for (let i = 0; i < 50; i++, await sleep(100)) {
        const { root } = await cdp<{ root: Node }>("DOM.getDocument", { depth: -1, pierce: true }, sessionId);
        const found = find(root);
        const box = found
          ? await cdp<{ model: { content: number[] } }>("DOM.getBoxModel", { nodeId: found.nodeId }, sessionId).catch(
              () => null,
            )
          : null;
        if (!box) continue;
        const [x1 = 0, y1 = 0, , , x2 = 0, y2 = 0] = box.model.content;
        return clickAt((x1 + x2) / 2, (y1 + y2) / 2);
      }
      throw new Error(`no "${words}" on the page's card`);
    },
    /** As wide as Chrome's side panel. */
    narrow: () =>
      cdp(
        "Emulation.setDeviceMetricsOverride",
        { width: 400, height: 800, deviceScaleFactor: 2, mobile: false },
        sessionId,
      ),
    async shot(name: string) {
      if (!shots) return;
      const { data } = await cdp<{ data: string }>("Page.captureScreenshot", { format: "png" }, sessionId);
      await Bun.write(join(shots, `${name}.png`), Buffer.from(data, "base64"));
    },
  };
}
type Page = Awaited<ReturnType<typeof openPage>>;

// ── The checks ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** The visible words whose color is under 4.5:1 on their ground, each ground laid over the ones behind it. */
const CONTRAST = `(()=>{
  const c=document.createElement("canvas").getContext("2d",{willReadFrequently:true});
  const over=(colors)=>{c.clearRect(0,0,1,1);for(const x of colors){c.fillStyle=x;c.fillRect(0,0,1,1)}return [...c.getImageData(0,0,1,1).data]};
  const lum=(p)=>{const [r,g,b]=p.slice(0,3).map(v=>{v/=255;return v<=0.03928?v/12.92:((v+0.055)/1.055)**2.4});return 0.2126*r+0.7152*g+0.0722*b};
  const low=[];
  const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
  for(let n=walker.nextNode();n;n=walker.nextNode()){
    const e=n.parentElement,text=n.textContent.trim();
    if(!text||!e||e.closest("script,style,.input-mirror,.face")||!e.checkVisibility()||e.closest(":disabled,.msg--pending"))continue;
    const grounds=[];
    for(let p=e;p;p=p.parentElement)grounds.unshift(getComputedStyle(p).backgroundColor);
    const color=getComputedStyle(e).color;
    const a=lum(over(grounds)),b=lum(over([...grounds,color]));
    const ratio=(Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
    if(ratio<4.5)low.push(text.slice(0,40)+" "+ratio.toFixed(2)+" "+color);
  }
  return low})()`;

let failed = 0;
const say = (ok: boolean, what: string, more: unknown = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "ok    " : "FALHOU"} ${what}${ok ? "" : ` ${JSON.stringify(more)}`}`);
};

try {
  const { id } = await cdp<{ id: string }>("Extensions.loadUnpacked", { path: join(HERE, "dist") });
  say(id === EXTENSION, "a extensão carrega com o ID do manifesto", { id, EXTENSION });
  const page: Page = await openPage(site.url.href);
  await page.until("window.done");
  const signin = await openPage(`${ORIGIN}/api/health`);
  await signin.until("document.body");
  say(
    (await signin.js<number>(
      `fetch("/api/auth/sign-in/email",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({email:${JSON.stringify(EMAIL)},password:"correct horse battery"})}).then(r=>r.status)`,
    )) === 200,
    "a pessoa entra no servidor de teste",
  );
  // The app's page says its name in its head, as `apps/web/index.html` does.
  await signin.js(
    `(()=>{const m=document.createElement("meta");m.name="apple-mobile-web-app-title";m.content="ContoBot";document.head.append(m)})()`,
  );
  // The panel as a page of its own: headless Chrome has no side panel to open.
  const helper = await openPage(`chrome-extension://${EXTENSION}/options.html`);
  const tab = await helper.until<number>(
    `chrome.tabs.query({}).then(l=>l.find(x=>x.url===${JSON.stringify(site.url.href)})?.id)`,
  );
  const panel = await openPage(`chrome-extension://${EXTENSION}/panel.html?tab=${tab}`);
  await panel.narrow();
  await panel.until(`document.querySelector("#server")`);
  const type = (address: string) =>
    panel.js(
      `(()=>{const i=document.querySelector("#server");i.value=${JSON.stringify(address)};i.form.requestSubmit()})()`,
    );
  await panel.until(`[...document.querySelectorAll("button")].some(b=>b.textContent==="Usar localhost:${PORT}")`);
  await panel.shot("01-conectar");
  say(true, "o ContoBot aberto numa aba é oferecido sem digitar");
  await type(site.url.href);
  await panel.until(`document.querySelector(".note").textContent.includes("não é um servidor do ContoBot")`);
  await type("http://localhost:9");
  await panel.until(`document.querySelector(".note").textContent.includes("Não deu para chegar")`);
  say(
    (await helper.js<number>(`chrome.storage.local.get("server").then(x=>Object.keys(x).length)`)) === 0,
    "endereço errado ou fora do ar não é guardado",
  );
  await panel.press(`Usar localhost:${PORT}`);
  await panel.until(`document.querySelector(".head")`);
  // Its socket opens right after the conversation: a call before that is heard by nobody.
  await sleep(2_000);
  say(true, "o painel conecta ao servidor e abre a conversa");

  const link = async () => {
    for (let i = 0; i < 100; i++, await sleep(100)) {
      const l = await tabLinkOf(t.db, orgId, userId);
      if (l) return l;
    }
    throw new Error("the panel never linked");
  };
  type Reply = { ok: boolean; code?: string; error?: string; look?: { snapshot: string } };
  const call = async (c: { op: string } & Record<string, unknown>): Promise<Reply> =>
    callTab(
      { db: t.db, pubsub: t.adapters.pubsub },
      {
        orgId,
        userId,
        link: await link(),
        call: { agent: { id: agentId, name: "Dev" }, ...c } as unknown as TabCall,
        timeoutMs: 60_000,
      },
    ).then(
      (r) => r as unknown as Reply,
      (e: unknown) => ({ ok: false, error: String(e), ...(e instanceof TabLinkError ? { code: e.code } : {}) }),
    );
  const act = (action: object) => call({ op: "act", action, settle: true });
  const done = () => page.js<string[]>("done.splice(0)");
  const question = () =>
    panel.js<string | null>(
      `(()=>{const b=document.querySelector('.bar--agent[data-tone="waiting"]');return b&&!b.hidden?b.querySelector(".bar__text").textContent:null})()`,
    );
  const asked = async () => {
    for (let i = 0; i < 60; i++, await sleep(100)) {
      const q = await question();
      if (q) return q;
    }
    return null;
  };
  let snapshot = "";
  const ref = (words: string) => {
    const line = snapshot.split("\n").find((l) => l.includes(words) && l.includes("ref="));
    const r = /\bref=(e\d+)\]/.exec(line ?? "")?.[1];
    if (!r) throw new Error(`no "${words}" in\n${snapshot}`);
    return { ref: r };
  };
  const read = async () => {
    snapshot = (await call({ op: "look" })).look?.snapshot ?? "";
  };
  /** A step nobody should be asked about. */
  const quiet = async (what: string, action: object, expected: string[] | null) => {
    let q: string | null = null;
    let over = false;
    const going = act(action).finally(() => {
      over = true;
    });
    while (!over) {
      q = await question();
      if (q) {
        await panel.press("Não");
        break;
      }
      await sleep(50);
    }
    const r = await going;
    const d = await done();
    say(r.ok && !q && (!expected || d.join() === expected.join()), `sem pergunta: ${what}`, { r: r.error, q, d });
  };
  /** A step that must ask; `answer` presses a button. */
  const asks = async (
    what: string,
    action: object,
    answer: "Aprovar" | "Não" | "card" | (() => Promise<void>),
    expected: string[],
    says?: RegExp,
  ) => {
    const going = act(action);
    const q = await asked();
    const early = await done();
    if (q && typeof answer === "function") await answer();
    else if (q && answer === "card") await page.pressOnCard("Aprovar");
    else if (q) await panel.press(answer as string);
    const r = await going;
    const d = await done();
    say(
      Boolean(q) && early.length === 0 && d.join() === expected.join() && (!says || says.test(q ?? "")),
      `pergunta: ${what}`,
      { q, early, d, r: r.error },
    );
    return r;
  };
  const setMode = (m: string) =>
    helper.js(`chrome.storage.local.set({agentMode:${JSON.stringify(m)}})`).then(() => sleep(400));

  /** Both themes: the pictures, and the panel's words against what is really behind them (4.5:1). */
  const inBothThemes = async (name: string, pages: [string, Page][]) => {
    for (const theme of ["claro", "escuro"]) {
      await helper.js(`chrome.storage.local.set({uiTheme:${JSON.stringify(theme === "claro" ? "light" : "dark")}})`);
      await sleep(700);
      for (const [where, p] of pages) await p.shot(`${name}-${where}-${theme}`);
      const low = await panel.js<string[]>(CONTRAST);
      say(low.length === 0, `contraste do painel, ${name}, ${theme}`, low);
    }
  };
  say((await link()).mode === "approve", "sem escolha guardada, o modo é Aprovar envios");
  const entry = call({ op: "ask" });
  await asked();
  await panel.shot("02-permitir");
  await panel.press("Permitir");
  say((await entry).ok, "o agente só entra depois do Permitir");
  await read();

  await quiet("preencher campo", { kind: "fill", at: ref("Descrição"), text: "Honorários de teste" }, []);
  await quiet("preencher campo com nome de pagamento", { kind: "fill", at: ref("Valor a pagar"), text: "100,00" }, []);
  await quiet("marcar caixa", { kind: "check", at: ref("Cliente ativo") }, []);
  await quiet("escolher na lista", { kind: "select", at: ref("Competência"), value: "Fevereiro" }, []);
  await quiet("rolar", { kind: "scroll", direction: "down", pixels: 200 }, []);
  say(
    (await page.js<string>(`[desc.value,valor.value,ativo.checked,comp.value].join("|")`)) ===
      "Honorários de teste|100,00|true|Fevereiro",
    "os campos ficaram preenchidos",
  );
  await quiet("Consultar", { kind: "click", at: ref("Consultar") }, ["consultar"]);
  await quiet("Cancelar", { kind: "click", at: ref("Cancelar") }, ["cancelar"]);

  await asks(
    "Salvar, aprovado no painel",
    { kind: "click", at: ref('"Salvar"') },
    async () => {
      await inBothThemes("03-aprovar", [
        ["painel", panel],
        ["pagina", page],
      ]);
      await panel.press("Aprovar");
    },
    ["salvar"],
    /Salvar/,
  );
  const no = await asks("Transmitir, recusado", { kind: "click", at: ref("Transmitir") }, "Não", [], /Transmitir/);
  say(/didn't approve/.test(no.error ?? ""), "o agente fica sabendo da recusa", no);
  await asks("Enter que envia o formulário", { kind: "press", key: "Enter" }, "Não", []);

  await setMode("auto");
  say((await link()).mode === "auto", "Automático guardado vale");
  await quiet("Salvar em Automático", { kind: "click", at: ref('"Salvar"') }, ["salvar"]);
  await asks(
    "Transmitir em Automático, aprovado no cartão da página",
    { kind: "click", at: ref("Transmitir") },
    "card",
    ["transmitir"],
  );
  const mute = await page.js<{ x: number; y: number }>(
    `(()=>{const r=mudo.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
  );
  await asks("botão sem nome em Automático", { kind: "click", at: mute }, "Não", []);
  const inside = await page.js<{ x: number; y: number }>(
    `(()=>{fr.scrollIntoView({block:"center"});const r=fr.getBoundingClientRect();return{x:r.x+45,y:r.y+22}})()`,
  );
  await asks("clique dentro de outra página (iframe)", { kind: "click", at: inside }, "Não", []);
  await page.js("excluir.focus()");
  await asks("Enter com Excluir em foco", { kind: "press", key: "Enter" }, "Não", []);
  await page.js("excluir.focus()");
  await asks("Espaço com Excluir em foco", { kind: "press", key: "Space" }, "Aprovar", ["excluir"]);
  await quiet("Abrir aviso", { kind: "click", at: ref("Abrir aviso") }, []);
  await read();
  await asks("OK de um aviso de transmissão", { kind: "click", at: ref('button "OK"') }, "Não", [], /transmissão/);
  await page.shot("05-aviso");
  await quiet("Fechar o aviso", { kind: "click", at: ref("Fechar") }, ["fechar"]);
  await read();

  await setMode("approve");
  await asks(
    "o botão mudou depois da pergunta: pergunta de novo",
    { kind: "click", at: ref('"Salvar"') },
    async () => {
      await page.js(`salvar.textContent="Excluir tudo"`);
      await panel.press("Aprovar");
      await panel.until(`document.querySelector(".bar--agent .bar__text")?.textContent.includes("Excluir tudo")`);
      await panel.press("Não");
    },
    [],
  );
  await page.js(`salvar.textContent="Salvar"`);
  await read();
  await asks("Dar baixa, recusado", { kind: "click", at: ref("Dar baixa") }, "Não", [], /Dar baixa/);
  await quiet("Baixar PDF", { kind: "click", at: ref("Baixar PDF") }, ["pdf"]);
  await asks("item de menu que roda um comando", { kind: "click", at: ref("Importações") }, "Não", []);
  /** The same dialog with other words: what its OK asks. */
  const dialog = async (words: string) => {
    await page.js(`aviso.textContent=${JSON.stringify(words)};d.showModal()`);
    await read();
    return { kind: "click", at: ref('button "OK"') };
  };
  await asks('OK em "Tem certeza?"', await dialog("Tem certeza?"), "Não", [], /Tem certeza/);
  await page.js("d.close()");
  await quiet("OK de um aviso informativo", await dialog("Operação realizada com sucesso"), ["ok"]);
  await setMode("auto");
  await quiet('OK em "Tem certeza?" em Automático', await dialog("Tem certeza?"), ["ok"]);
  await asks("OK numa pergunta crítica em Automático", await dialog("Deseja aderir ao parcelamento?"), "Não", []);
  await page.js("d.close()");
  await read();
  await asks("Aderir em Automático", { kind: "click", at: ref("Aderir") }, "Não", [], /Aderir/);
  await setMode("approve");
  for (const [name, path] of [
    ["Transmissões", "transmissoes"],
    ["Período de emissão", "periodo-de-emissao"],
  ] as const) {
    await quiet(`menu ${name}`, { kind: "click", at: ref(`"${name}"`) }, []);
    await page.until(`location.pathname==="/menu/${path}"&&window.done`);
    await read();
  }
  await quiet("Consultar outra vez", { kind: "click", at: ref("Consultar") }, ["consultar"]);
  const again = ref("Consultar");
  await asks(
    "Parar durante a pergunta (botão das Configurações)",
    { kind: "click", at: ref('"Salvar"') },
    async () => {
      // It sits in a closed part of the page ("Diagnóstico").
      await helper.js(`document.querySelectorAll("details").forEach((d)=>{d.open=true})`);
      await helper.press("Parar");
    },
    [],
  );
  say(/stopped/.test((await act({ kind: "click", at: again })).error ?? ""), "depois do Parar nada mais acontece");
  say((await done()).length === 0, "nenhum clique depois do Parar");
  await panel.shot("06-parado");

  await panel.front();
  // The conversation: files, a send that fails, reading above, a new session.
  const send = async (body: string) => {
    await panel.js(
      `(()=>{const i=document.querySelector(".input");i.value=${JSON.stringify(body)};i.dispatchEvent(new Event("input"))})()`,
    );
    await panel.js(`document.querySelector(".send").click()`);
  };
  const written = () =>
    t.db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.authorType, "person"))
      .orderBy(desc(schema.messages.id));
  await panel.js(
    `(()=>{const d=new DataTransfer();d.items.add(new File(["conteudo de teste"],"balancete-de-teste.txt",{type:"text/plain"}));const i=document.querySelector(".file-tray input");i.files=d.files;i.dispatchEvent(new Event("change"))})()`,
  );
  await panel.until(`document.querySelector(".picked-file")`);
  await panel.shot("07-anexo-escolhido");
  await send("Confira este arquivo");
  await panel.until(`document.querySelector(".msg--me:not(.msg--pending) .file-link")`);
  say(
    (await panel.js<string>(
      `fetch(document.querySelector(".msg--me .file-link").href,{credentials:"include"}).then(r=>r.text())`,
    )) === "conteudo de teste" && !(await panel.js(`document.querySelector(".picked-file")`)),
    "o arquivo vai com o pedido e pode ser baixado de volta",
  );
  await panel.js(
    `(()=>{window.realFetch=fetch;window.fetch=(u,i)=>String(u).endsWith("/messages")&&i?.method==="POST"?Promise.reject(new TypeError("offline")):realFetch(u,i)})()`,
  );
  await send("Pedido sem internet");
  await panel.until(`document.querySelector(".msg--failed .msg__retry")`);
  await inBothThemes("08-conversa", [["painel", panel]]);
  await panel.js("window.fetch=realFetch");
  await panel.press("Tentar de novo");
  await panel.until(`!document.querySelector(".msg--failed,.msg--pending")`);
  const all = await written();
  const again2 = all.filter((m) => m.body === "Pedido sem internet");
  say(again2.length === 1, "o pedido que falhou é reenviado uma vez só", again2.length);
  const root = again2[0]?.threadId as string;

  await panel.js(
    `(()=>{const d=document.createElement("div");d.style.cssText="flex:none;height:1500px";const c=document.querySelector(".chat");c.prepend(d);c.scrollTop=9999;setTimeout(()=>{c.scrollTop=0},300)})()`,
  );
  await panel.until(`!document.querySelector(".latest").hidden`);
  await owner(`/api/app/organizations/${orgId}/channels/${again2[0]?.channelId}/messages`, {
    json: { body: "Chegou enquanto lia", threadId: root, clientId: crypto.randomUUID() },
  });
  await panel.until(`document.querySelector(".chat").textContent.includes("Chegou enquanto lia")`);
  say((await panel.js<number>(`document.querySelector(".chat").scrollTop`)) === 0, "mensagem nova não tira da leitura");
  await panel.shot("09-lendo-acima");
  await panel.press("Ir para a última mensagem");
  say(
    await panel.js<boolean>(
      `(()=>{const c=document.querySelector(".chat");return c.scrollHeight-c.scrollTop-c.clientHeight<2})()`,
    ),
    "o botão volta para a última mensagem",
  );

  const before = (await written()).length;
  await panel.js(`document.querySelector('.head__btn[title="Nova sessão"]').click()`);
  await panel.until(`document.querySelector(".chat--draft")`);
  await panel.shot("10-nova-sessao");
  await send("Outro assunto");
  const outcome = await panel.until<string>(
    `document.querySelector(".draft__failed")?"ficou":(!document.querySelector(".chat--draft")?"abriu":null)`,
    30_000,
  );
  console.log(
    `       a nova sessão ${outcome === "abriu" ? "abriu outra aba" : "não abriu aba (Chrome sem painel lateral)"}`,
  );
  await sleep(outcome === "abriu" ? 4_000 : 500);
  const after = (await written()).slice(0, (await written()).length - before);
  say(
    after.every((m) => m.threadId !== root),
    "a nova sessão não entra na conversa desta aba",
    after.map((m) => m.body),
  );
  if (outcome === "abriu")
    say(
      after.some(
        (m) => m.body === "Outro assunto" && !m.threadId && (m.meta as { panelSession?: boolean }).panelSession,
      ),
      "a nova sessão começa sozinha na outra aba, com o pedido",
      after.map((m) => m.body),
    );
  else
    say((await panel.js<string>(`document.querySelector(".input").value`)) === "Outro assunto", "o texto não se perde");
} finally {
  chrome.kill();
  server.stop(true);
  site.stop(true);
  await sleep(500);
  rmSync(profile, { recursive: true, force: true });
  rmSync(join(HERE, "dist"), { recursive: true, force: true });
  await t.close();
}
console.log(failed ? `\n${failed} falharam` : "\ntudo certo");
process.exit(failed ? 1 : 0);
