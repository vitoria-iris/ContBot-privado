/*
 * What a step in the person's tab may do, read before it is done
 * (docs/adr/doug-0228-extension-for-accounting-and-the-store.md). `factsOf` (page-scripts.ts) says what is about to be
 * clicked or typed on; the rules here, which know nothing of Chrome, say whether the person is asked first.
 *
 * Adapted from agentes.chat's `apps/browser-extension/src/risk.ts` at 8cb9f8d (AGPL-3.0-only, NOTICE, THIRD_PARTY.md):
 * reading a control's name apart from the page's words, `words`, and the pay, access, destruction and disclosure words.
 * The accounting words, the levels, the keys and the unknown targets are ContoBot's.
 */

/** What `factsOf` found under a click or behind a key. */
export interface ControlFacts {
  /** `plain`: text or a box of the page that is no control; `frame`: another page inside it; `none`: nothing there. */
  kind: "button" | "link" | "box" | "switch" | "option" | "select" | "field" | "plain" | "frame" | "none";
  /** What the person reads on it. */
  name: string;
  /** What the page calls it (id, name, accessible label), for a control whose words say little. */
  hint: string;
  /** The words of the dialog or form around it, other buttons' left out. */
  context: string;
  /** It sends a form. */
  submits: boolean;
  /** It looks like something to click (the pointer turns into a hand). */
  pointer: boolean;
  /** A link's address. */
  href: string;
  /** A field to search or filter with. */
  search: boolean;
  /** A field where Enter may be a new line or may send. */
  multiline: boolean;
  /** The form a one-line field is in, by its button: what Enter does there. */
  form: { name: string; hint: string } | null;
  /** The very element in the very document. */
  mark: string;
}

/**
 * `ask`: asked in "Aprovar envios". `critical`: asked in "Automático" too. `unknown`: nobody can say what it does, or
 * the check failed, so it is asked in both.
 */
export type RiskLevel = "none" | "ask" | "critical" | "unknown";
export interface Risk {
  level: RiskLevel;
  /** What the question names. */
  label: string;
  /** What the person said yes to: another key is another question. */
  key: string;
}

export const asks = (mode: "approve" | "auto", level: RiskLevel): boolean =>
  level === "critical" || level === "unknown" || (level === "ask" && mode === "approve");

/** Lower case, no accents, no punctuation, `btnEmitirNota` in words. */
export function words(text: string): string {
  return text
    .slice(0, 2048)
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const PAY =
  /\b(pay( now)?|send money|place (the |my |your )?order|buy( now| with)?|purchase now|send payment|confirm (the |your )?(order|purchase|payment|transfer)|complete (the |your )?(order|purchase|payment)|transfer (funds|money)|withdraw|pagar|pague|comprar|compre|finalizar (a |o )?(compra|pedido|pagamento)|(confirmar|efetuar|realizar|fazer|autorizar|agendar) (a |o )?(compra|pedido|pagamento|transferencia|pix)|transferir( dinheiro| fundos| via pix| r | [0-9]+|$)|enviar (dinheiro|pix)|sacar|assinar agora|payer|bezahlen|jetzt kaufen|paga ora|pago ahora)\b/;
const ACCESS =
  /\b(authori[sz]e|grant (access|permissions?)|allow access|approve (access|login)|revoke access|reset password|make (admin|owner)|transfer ownership|change (email|password|roles?|permissions?)|(add|invite) (an? |new )?(users?|members?|people)|disable (2fa|mfa|two factor)|autorizar|(dar|liberar|mudar|alterar|remover|retirar) (o )?acessos?|revogar( acesso)?|conceder (acesso|permissao|permissoes)|permitir acesso|tornar (administrador|proprietario)|transferir propriedade|(alterar|mudar|trocar) (o |a |as )?(e mail|email|senha|perfil de acesso|permissao|permissoes)|(adicionar|convidar|incluir) (um |novo |novos )?(usuarios?|membros?|pessoas?)|outorgar|(cadastrar|gerar|nova) procuracao|desativar (2fa|mfa|verificacao em duas etapas|protecao)|autoriser|zugriff erlauben)\b/;
const DISCLOSE =
  /\b(make public|publish publicly|anyone with the link|share (publicly|with everyone)|export all data|tornar public[oa]|publicar para todos|qualquer pessoa com o link|compartilhar com todos|exportar todos os dados)\b/;
const DESTROY =
  /\b(delete|erase|destroy|wipe|purge|excluir|exclua|exclusao|apagar|apague|deletar|delete|eliminar|destruir|supprimer|loschen|(remove|remover) (permanently|permanentemente|definitivamente|(a |o |the )?(conta|account|empresa|company|cliente|client|usuario|user|lancamentos?|notas?))|empty trash|esvaziar (a )?lixeira|sem possibilidade de recuperacao|cannot be undone|nao pode(ra)? ser desfeit[ao])\b/;
const NOTE = "(nota|notas|nf|nfe|nfse|nfs|nfce|cte|cupom|recibo|fatura|guia|invoice|receipt|declaracao)";
const CANCEL_NOTE = new RegExp(
  `\\b((cancelar|cancele|cancelamento|inutilizar|void|cancel)( de| da| do| a| o| as| os| the| this| esta| essa)? ${NOTE})\\b`,
);
/** What a tax or accounting system files, closes or issues. "Encerrar sessão" only signs out. */
const FILE = new RegExp(
  [
    "\\b(transmit(ir|a|e|indo|o)?|transmiss(ao|oes)|retific(ar|a|ando|acao|acoes|adora)|retifique|rectif(y|ication)|amend",
    "encerr(ar|e|a|ando|amento|amentos)(?! (a |minha )?(sessao|session|chamada|conversa|ligacao))",
    "(fechar|feche|fechamento)( de| do| da| o| a)?( [a-z]+)? ?(periodo|mes|competencia|exercicio|folha|caixa|livro|livros|balanco|ano|movimento)",
    "clos(e|ing) (the |this )?([a-z]+ )?(period|month|year|books|ledger|payroll)",
    "emit(ir|a|e|indo)|emiss(ao|oes)|issue (an? |the |this )?(invoice|receipt|credit note|certificate|slip)s?",
    "file (an? |the |my )?(tax )?(return|declaration))\\b",
  ].join("|"),
);
/** Changes that stay in the books or on the screen's record: asked in "Aprovar envios". */
const RECORD = new RegExp(
  [
    "\\b(reabr(ir|a|e|indo)|reabertura|reopen|import(ar|e|a|ando|acao|acoes|ing)?|grav(ar|e|ando|acao)",
    "salv(ar|e|ando)|save|estorn(ar|e|a|o|os|ando)|refund|revers(e|al)( (the|this|entry|payment))?|declar(ar|e|o|ando)",
    "(gerar|gere|geracao)( de| da| do| a| o)?( [a-z]+)? ?(guia|guias|das|darf|gps|dae|gare|fgts|boleto|boletos)",
    "generate (an? |the )?([a-z]+ )?(slip|payment form|tax form|invoice)s?)\\b",
  ].join("|"),
);
/** The words the extension always asked about. */
const SEND =
  /\b(enviar|envie|envio|send|submit|pagar|pague|pagamento|pay|comprar|compre|buy|purchase|checkout|finalizar|concluir|confirmar|confirm|excluir|exclua|delete|apagar|apague|remover|remove|publicar|publish|postar|post|assinar|sign|transferir|transfer|reservar|book|order|pedido|contratar|cancelar assinatura|unsubscribe)\b/;
/** A button that says yes to whatever is around it. "Salvar" says what it does by itself. */
const YES =
  /^(ok|okay|yes|sim|confirm|confirmar|confirmo|accept|aceitar|aceito|continue|continuar|proceed|prosseguir|avancar|next|proximo|proxima|submit|enviar|allow|permitir|apply|aplicar|agree|concordo|finalizar|concluir|done|pronto|remove|remover|entendi)\b/;
const LEAVE =
  /^(cancel|cancelar|back|voltar|close|fechar|dismiss|deny|negar|recusar|reject|no|nao|discard|descartar|x)( (window|dialog|janela|dialogo|aviso|menu|modal|popup|e voltar|and go back|thanks|obrigad[oa]))?$/;
/** A form that only looks something up. */
const LOOK_UP =
  /^(pesquisar|pesquisa|buscar|busca|procurar|search|find|filtrar|filter|consultar|localizar|limpar|clear|go|ir)( [\p{L}\p{N}]+){0,3}$/u;
const HARMLESS_ICON =
  /\b(close|fechar|dismiss|menu|hamburger|toggle|search|busca|buscar|next|prev|previous|play|pause)\b/;
const HARMLESS_SYMBOL = /^[×✕✖‹›<>«»←→↑↓…⋮⋯☰▼▲▾▴▸◂+\-−\s]+$/u;
const TRASH = /\b(trash|lixeira|bin|garbage)\b/;

/** What a control does that is asked about in every mode, or false. */
const critical = (text: string): boolean =>
  PAY.test(text) ||
  ACCESS.test(text) ||
  DISCLOSE.test(text) ||
  DESTROY.test(text) ||
  CANCEL_NOTE.test(text) ||
  FILE.test(text);

/** A long line is a headline or a table row, not a button's name. */
const NAME_MAX = 90;

function pressRisk(f: ControlFacts): RiskLevel {
  const name = words(f.name);
  const hint = f.kind === "link" ? "" : words(f.hint);
  const around = words(f.context);
  if (/^nao\b/.test(name) || LEAVE.test(name)) {
    // "Cancelar" under "Deseja cancelar a nota?" is the yes, not the way out.
    return /^(cancel|cancelar)$/.test(name) && CANCEL_NOTE.test(around) ? "critical" : "none";
  }
  if ((f.kind === "link" || f.kind === "plain") && f.name.length > NAME_MAX) return "none";
  if (critical(name) || critical(hint)) return "critical";
  if (YES.test(name)) {
    if (critical(around)) return "critical";
    if (RECORD.test(around)) return "ask";
  }
  if (SEND.test(name) || RECORD.test(name) || RECORD.test(hint)) return "ask";
  if (!name) {
    if (HARMLESS_SYMBOL.test(f.name) && f.name.trim()) return "none";
    if (TRASH.test(hint)) return "critical";
    if (HARMLESS_ICON.test(hint)) return "none";
    if (/^https?:/.test(f.href)) {
      const at = words(f.href.replace(/^https?:\/\/[^/]*/, ""));
      return critical(at) ? "critical" : SEND.test(at) || RECORD.test(at) ? "ask" : "none";
    }
    return f.kind === "plain" && !f.pointer ? "none" : "unknown";
  }
  return f.submits && !LOOK_UP.test(name) ? "ask" : "none";
}

/** Ticking a box or picking from a list fills a form: only a choice that opens access or shows to everyone is asked. */
function choiceRisk(choice: string, f: ControlFacts): RiskLevel {
  const c = words(choice);
  if (ACCESS.test(c) || DISCLOSE.test(c)) return "critical";
  if (/\b(admin|administrator|administrador|owner|proprietario|full access|acesso total)\b/.test(c)) return "critical";
  // "Todos" is a routine filter too: only beside a sharing setting does it show something to everyone.
  if (
    /^(everyone|anyone|all|todos|qualquer pessoa|public|publico|publica)$/.test(c) &&
    /\b(visibility|audience|access|sharing|share|viewers|permissions?|visibilidade|acesso|compartilhar|compartilhamento|permissoes|quem pode)\b/.test(
      `${words(f.name)} ${words(f.hint)} ${words(f.context)}`,
    )
  )
    return "critical";
  return "none";
}

function clickRisk(f: ControlFacts): RiskLevel {
  switch (f.kind) {
    case "frame":
      return "unknown";
    case "none":
    case "field":
    case "select":
      return "none";
    case "box":
    case "option":
      return choiceRisk(f.name, f);
    case "switch":
      return critical(words(f.name)) ? "critical" : choiceRisk(f.name, f);
    default:
      return pressRisk(f);
  }
}

/** Keys that only move, close or select. */
const MOVES = new Set([
  ..."tab escape esc arrowup arrowdown arrowleft arrowright up down left right home end pageup pagedown f5".split(" "),
]);
const EDITS = new Set([..."acvxzyf"]);

function keyRisk(combo: string, f: ControlFacts): RiskLevel {
  const parts = combo
    .toLowerCase()
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  const key = parts.pop() ?? "";
  const command = parts.some((p) => ["control", "ctrl", "meta", "cmd", "command"].includes(p));
  const alt = parts.some((p) => ["alt", "option"].includes(p));
  if (MOVES.has(key)) return "none";
  if (command && EDITS.has(key)) return "none";
  // The keyboard is inside another page: nobody can say what the key does there.
  if (f.kind === "frame") return "unknown";
  if (key === "enter" || key === "return") {
    if (f.kind === "none") return critical(words(f.context)) ? "critical" : "none";
    if (f.kind !== "field") return clickRisk(f);
    if (f.multiline && !command) return parts.includes("shift") ? "none" : "ask";
    const sends = pressRisk({
      ...f,
      kind: "button",
      name: f.form?.name || "OK",
      hint: f.form?.hint ?? "",
      submits: f.form !== null,
    });
    if (sends === "critical") return sends;
    if (command) return "ask";
    if (f.search) return "none";
    if (sends !== "none") return sends;
    // With no button to say it, a form is sent all the same; a message box sends with no form at all.
    if (f.form && !f.form.name) return "ask";
    return /\b(mensagem|message|chat|comentario|comment|resposta|reply)\b/.test(words(`${f.name} ${f.hint}`))
      ? "ask"
      : "none";
  }
  const typing = f.kind === "field";
  if (key === "space" && !command && !alt) return typing ? "none" : clickRisk(f);
  if (typing && !command && !alt && (key.length === 1 || key === "backspace" || key === "delete")) return "none";
  // A shortcut of the page's own (Control+S, F9, Delete on a chosen row): it does something, and says nothing.
  return "ask";
}

/** The panel's action, as far as the rules read it. */
export interface RiskAction {
  kind: string;
  key?: string;
  value?: string;
  text?: string;
}

/** Steps that click or change nothing on the page. */
const LOOKS = new Set(["open", "back", "pause", "scroll", "hover"]);
export const needsCheck = (kind: string) => !LOOKS.has(kind);

const short = (text: string, n: number) => {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

export function riskOf(action: RiskAction, f: ControlFacts): Risk {
  let level: RiskLevel;
  let name = f.name;
  if (action.kind === "press") {
    level = keyRisk(action.key ?? "", f);
    name = f.kind === "field" ? f.form?.name || action.key || "Enter" : f.name || action.key || "";
  } else if (f.kind === "select" && (action.kind === "select" || action.kind === "fill")) {
    name = action.value ?? action.text ?? "";
    level = choiceRisk(name, f);
  } else level = clickRisk(f);
  // "OK" alone says nothing: the question carries the dialog's own words.
  const vague = YES.test(words(name)) || LEAVE.test(words(name));
  const label = short(vague && f.context ? `${short(name, 40)} (${short(f.context, 120)})` : name, 180);
  // A clock or a countdown around the button isn't another question.
  const around = f.context.replace(/\d{1,2}:\d{2}(:\d{2})?|\d+\s*(s|seg|segundos?|seconds?)\b/gi, "");
  return { level, label, key: JSON.stringify([f.mark, f.kind, name, f.hint, f.href, around, f.form]) };
}

/** The check itself failed: asked, never let through. */
export const UNCHECKED: Risk = { level: "unknown", label: "", key: "unchecked" };
