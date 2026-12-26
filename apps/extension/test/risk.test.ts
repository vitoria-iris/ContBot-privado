import { describe, expect, test } from "bun:test";
import { asks, type ControlFacts, needsCheck, type RiskAction, riskOf, words } from "../src/risk";

/** What a step in the person's tab may do (docs/adr/doug-0228-extension-for-accounting-and-the-store.md). */

const facts = (over: Partial<ControlFacts> = {}): ControlFacts => ({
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
  mark: "doc:1",
  ...over,
});
const click = (over: Partial<ControlFacts>, action: RiskAction = { kind: "click" }) =>
  riskOf(action, facts(over)).level;
const press = (key: string, over: Partial<ControlFacts>) => click(over, { kind: "press", key });
const bare = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

const CRITICAL = [
  "Transmitir",
  "Transmitir declaração",
  "Transmissão",
  "Transmit",
  "Retificar",
  "Retificação",
  "Retificadora",
  "Encerrar",
  "Encerrar período",
  "Encerramento do exercício",
  "Fechar período",
  "Fechar o mês",
  "Fechar competência",
  "Close period",
  "Close the books",
  "Emitir",
  "Emitir nota",
  "Emitir NF-e",
  "Emissão",
  "Issue invoice",
  "File tax return",
  "Cancelar nota",
  "Cancelar NFS-e",
  "Cancelamento da nota",
  "Inutilizar nota",
  "Void invoice",
  "Pagar",
  "Pagar agora",
  "Confirmar pagamento",
  "Transferir",
  "Pay now",
  "Buy now",
  "Excluir",
  "Excluir lançamento",
  "Exclusão",
  "Apagar",
  "Deletar",
  "Delete",
  "Dar acesso",
  "Alterar acesso",
  "Autorizar",
  "Conceder permissão",
  "Adicionar usuário",
  "Gerar procuração",
  "Grant access",
  "Change role",
  "Entregar",
  "Entregar declaração",
  "Entregar a escrituração",
  "Entrega da ECD",
  "Enviar declaração",
  "Enviar a declaração",
  "Enviar escrituração",
  "Enviar arquivo da EFD",
  "Enviar ao eSocial",
  "Envio da DCTFWeb",
  "Aderir",
  "Aderir ao parcelamento",
  "Adesão",
  "Parcelar",
  "Parcelar débitos",
  "Parcelamento",
  "Reparcelar",
  "Desistir",
  "Desistência do parcelamento",
  "Compensar",
  "Compensar créditos",
  "Compensação",
  "Substituir nota",
  "Substituir NFS-e",
  "Substituir a nota fiscal",
  "Substituição da nota",
  "Aceitar nota",
  "Aceitar serviço",
  "Aceite do serviço",
  "Recusar nota",
  "Recusar o serviço",
  "Rejeitar NFS-e",
  "Rejeitar serviço",
  "Rejeição da nota",
  "Ciência da operação",
  "Homologar",
  "Homologação",
  "Admitir",
  "Admitir funcionário",
  "Admissão",
  "Demitir",
  "Demissão",
  "Desligar funcionário",
  "Rescindir",
  "Rescindir contrato",
  "Rescisão",
  "Protocolar",
  "Protocolar pedido",
  "Optar",
  "Optar pelo Simples Nacional",
  "Opção pelo Simples",
];
const SENDS = [
  "Reabrir",
  "Reabertura do período",
  "Reopen",
  "Importar",
  "Importação",
  "Import",
  "Gravar",
  "Gravação",
  "Salvar",
  "Salve",
  "Save",
  "Estornar",
  "Estorno",
  "Declarar",
  "Gerar guia",
  "Geração da guia",
  "Gerar DARF",
  "Enviar",
  "Send",
  "Submit",
  "Confirmar",
  "Concluir",
  "Finalizar",
  "Publicar",
  "Postar",
  "Assinar",
  "Remover",
  "Reservar",
  "Contratar",
  "Unsubscribe",
  "Aprovar",
  "Aprovação",
  "Registrar",
  "Registre",
  "Lançar",
  "Lançar nota",
  "Contabilizar",
  "Dar baixa",
  "Baixa de título",
  "Baixa manual",
  "Baixar título",
  "Baixar títulos selecionados",
  "Baixar duplicata",
  "Baixar as parcelas",
  "Baixar",
  "Processar",
  "Processamento",
  "Reprocessar",
  "Consolidar",
  "Consolidação",
  "Liberar",
  "Liberação",
  "Incluir",
  "Incluir cliente",
  "Inclusão",
  "Alterar",
  "Alteração",
  "Atualizar cadastro",
  "Atualizar o cadastro",
  "Atualização cadastral",
  "Ativar",
  "Reativar",
  "Inativar",
  "Inativação",
  "Desativar",
  "Bloquear",
  "Bloqueio",
  "Desbloquear",
  "Desfazer",
  "Zerar",
  "Zerar saldo",
  "Limpar lançamentos",
  "Limpar os lançamentos",
  "Limpeza dos lançamentos",
  "Recusar",
  "Rejeitar",
  "Rejeitar documento",
  "Efetivar",
  "Efetivar lançamentos",
  "Efetivação",
  "Conciliar",
  "Conciliar extrato",
  "Conciliação automática",
  "Integrar",
  "Integrar com a contabilidade",
  "Integração",
  "Sincronizar",
  "Sincronizar agora",
  "Sincronização",
];

describe("what asks", () => {
  for (const name of CRITICAL)
    test(`"${name}" asks in both modes`, () => {
      for (const n of [name, bare(name), name.toUpperCase()]) expect([n, click({ name: n })]).toEqual([n, "critical"]);
      expect(asks("auto", "critical")).toBe(true);
      expect(asks("approve", "critical")).toBe(true);
    });
  for (const name of SENDS)
    test(`"${name}" asks in "Aprovar envios" only`, () => {
      for (const n of [name, bare(name), name.toUpperCase()]) expect([n, click({ name: n })]).toEqual([n, "ask"]);
      expect(asks("approve", "ask")).toBe(true);
      expect(asks("auto", "ask")).toBe(false);
    });

  test("the page's own name for a control counts when its words say little", () => {
    expect(click({ name: "Avançar", hint: "btnTransmitirDeclaracao" })).toBe("critical");
    expect(click({ name: "", hint: "fa fa-trash" })).toBe("critical");
    expect(click({ name: "", hint: "icon-save salvar" })).toBe("ask");
    expect(words("btnEmitirNota")).toBe("btn emitir nota");
  });

  test("a general yes is read with the dialog or form around it", () => {
    for (const name of ["OK", "Sim", "Confirmar", "Continuar", "Yes"]) {
      expect(click({ name, context: "Deseja transmitir a declaração?" })).toBe("critical");
      expect(click({ name, context: "Esta ação não poderá ser desfeita." })).toBe("critical");
      expect(click({ name, context: "Salvar as alterações do lançamento?" })).toBe("ask");
    }
    expect(click({ name: "Salvar", context: "Valor a pagar. Data de emissão da nota" })).toBe("ask");
    expect(click({ name: "OK", context: "Consulta concluída. 3 registros encontrados." })).toBe("none");
    expect(click({ name: "Continuar", context: "Escolha o período do relatório" })).toBe("none");
    expect(riskOf({ kind: "click" }, facts({ name: "OK", context: "Excluir 3 notas?" })).label).toBe(
      "OK (Excluir 3 notas?)",
    );
  });

  test("a yes to any question asks, whatever the question's words", () => {
    for (const name of ["Sim", "OK", "Confirmar", "Continuar", "Prosseguir", "Sim, continuar"]) {
      for (const context of [
        "Tem certeza?",
        "Tem certeza que quer seguir",
        "Deseja prosseguir com a operação?",
        "Deseja continuar",
        "Confirma os dados acima?",
        "Atenção: o movimento de janeiro já existe. Usar o novo?",
        "Precisa de ajuda? Deseja continuar?",
      ])
        expect([name, context, click({ name, context })]).toEqual([name, context, "ask"]);
      for (const context of [
        "Tem certeza que deseja aderir ao parcelamento?",
        "Confirma a entrega da declaração?",
        "Deseja recusar a nota 12?",
        "Demitir o funcionário?",
        "A declaração será transmitida.",
        "Os lançamentos serão excluídos. Deseja continuar?",
        "Arquivo validado com sucesso. Transmitir a declaração agora",
        "Emissão concluída com sucesso. Deseja excluir o rascunho?",
      ])
        expect([name, context, click({ name, context })]).toEqual([name, context, "critical"]);
    }
    expect(press("Enter", { kind: "none", context: "Tem certeza?" })).toBe("ask");
    expect(press("Enter", { kind: "none", context: "Operação realizada com sucesso" })).toBe("none");
  });

  test("a notice that only says it is done asks nothing", () => {
    for (const name of ["OK", "Continuar", "Entendi"])
      for (const context of [
        "Operação realizada com sucesso",
        "Operação realizada com sucesso. Precisa de ajuda?",
        "Transmissão da declaração realizada com sucesso.",
        "Exclusão concluída com sucesso!",
        "Nenhum registro encontrado.",
      ])
        expect([name, context, click({ name, context })]).toEqual([name, context, "none"]);
  });

  test("an answer to an invoice or a service is read with the words around it", () => {
    for (const name of ["Aceitar", "Recusar", "Rejeitar"]) {
      expect([name, click({ name, context: "NFS-e 123, serviço de consultoria" })]).toEqual([name, "critical"]);
      expect([name, click({ name, context: "Usamos cookies em nossos serviços" })]).not.toEqual([name, "critical"]);
    }
    expect(click({ name: "Recusar", context: "Deseja receber avisos?" })).toBe("none");
  });

  test("a switch is saved as it is turned", () => {
    expect(click({ kind: "switch", name: "Bloquear cliente" })).toBe("ask");
    expect(click({ kind: "switch", name: "Mostrar inativos" })).toBe("none");
  });

  const MENU = ["Período de emissão", "Transmissões", "Importações", "Folha de pagamento"];
  test("a menu's link to a screen goes on only when it can do nothing else", () => {
    const link = (name: string, over: Partial<ControlFacts> = {}) =>
      click({ kind: "link", name, href: "https://exemplo.test/fiscal/tela", opens: true, ...over });
    for (const name of [
      ...MENU,
      "Transmissões pendentes",
      "Relatório de emissões",
      "Parcelamentos",
      "Conciliações",
      "Integrações",
    ])
      expect([name, link(name)]).toEqual([name, "none"]);
    expect(link("Transmissões", { href: "https://exemplo.test/transmissoes", hint: "menuTransmissoes" })).toBe("none");
    for (const name of MENU) {
      // Anything but a plain address, a button of the same name, or an address or id that orders something.
      expect([name, link(name, { opens: false })]).not.toEqual([name, "none"]);
      expect([name, click({ name })]).not.toEqual([name, "none"]);
      expect([name, link(name, { href: "https://exemplo.test/declaracao/transmitir" })]).not.toEqual([name, "none"]);
      expect([name, link(name, { href: "https://exemplo.test/x?acao=excluir" })]).not.toEqual([name, "none"]);
      expect([name, link(name, { hint: "lnkEmitirNota" })]).not.toEqual([name, "none"]);
    }
    // The act's own name may be the act, and a verb always is.
    for (const name of ["Emissão", "Transmissão", "Importação", "Transmitir", "Emitir notas", "Fechar folha"])
      expect([name, link(name)]).not.toEqual([name, "none"]);
    expect(link("Transmissões e encerrar período")).toBe("critical");
  });

  test("what nobody can name asks in both modes", () => {
    expect(click({ name: "" })).toBe("unknown");
    expect(click({ kind: "frame" })).toBe("unknown");
    expect(press("Enter", { kind: "frame" })).toBe("unknown");
    expect(press("Space", { kind: "frame" })).toBe("unknown");
    expect(asks("auto", "unknown")).toBe(true);
    expect(asks("approve", "unknown")).toBe(true);
  });

  test("a double click, a right click and a box that is really a button are clicks", () => {
    for (const kind of ["double_click", "right_click", "check", "uncheck", "fill", "type"])
      expect(click({ name: "Excluir" }, { kind, text: "x" })).toBe("critical");
    for (const kind of ["click", "double_click", "right_click", "check", "uncheck", "fill", "type", "select", "press"])
      expect(needsCheck(kind)).toBe(true);
  });

  test("Enter and Space do what they do where the keyboard is", () => {
    for (const key of ["Enter", "Space", "Enter+", " enter "]) {
      expect(press(key, { name: "Excluir" })).toBe("critical");
      expect(press(key, { name: "Salvar" })).toBe("ask");
    }
    const field = { kind: "field", name: "CNPJ" } as const;
    expect(press("Enter", { ...field, form: { name: "Transmitir", hint: "" } })).toBe("critical");
    expect(press("Enter", { ...field, form: { name: "Salvar", hint: "" } })).toBe("ask");
    expect(press("Enter", { ...field, form: { name: "", hint: "" } })).toBe("ask");
    expect(press("Enter", { kind: "field", name: "Mensagem", multiline: true })).toBe("ask");
    expect(press("Control+Enter", { kind: "field", name: "Observação", multiline: true })).toBe("ask");
    expect(press("Control+s", field)).toBe("ask");
    expect(press("Enter", { kind: "none", context: "Deseja excluir a nota?" })).toBe("critical");
  });

  test("a choice that gives access or shows to everyone", () => {
    const select = (value: string, name: string) =>
      riskOf({ kind: "select", value }, facts({ kind: "select", name })).level;
    expect(select("Administrador", "Perfil")).toBe("critical");
    expect(select("Todos", "Quem pode ver")).toBe("critical");
    expect(select("Todos", "Situação")).toBe("none");
  });
});

describe("what goes on without asking", () => {
  test("filling, ticking, picking from a list", () => {
    for (const name of ["CNPJ", "Valor a pagar", "Data de emissão", "Senha", "Motivo da exclusão", ""]) {
      expect(click({ kind: "field", name }, { kind: "fill", text: "Transmitir" })).toBe("none");
      expect(click({ kind: "field", name }, { kind: "type", text: "Excluir" })).toBe("none");
      expect(click({ kind: "field", name })).toBe("none");
      expect(click({ kind: "box", name }, { kind: "check" })).toBe("none");
      expect(click({ kind: "box", name }, { kind: "uncheck" })).toBe("none");
    }
    for (const value of ["Janeiro/2026", "Nota emitida", "Pagamento", "Excluir da lista", "Simples Nacional"]) {
      expect(riskOf({ kind: "select", value }, facts({ kind: "select", name: "Tipo" })).level).toBe("none");
      expect(click({ kind: "option", name: value })).toBe("none");
    }
  });

  test("reading, scrolling, pointing and moving", () => {
    for (const kind of ["open", "back", "pause", "scroll", "hover"]) expect(needsCheck(kind)).toBe(false);
    for (const key of ["Tab", "Escape", "ArrowDown", "PageDown", "Control+a", "Control+c"])
      expect(press(key, { name: "Excluir" })).toBe("none");
    expect(press("a", { kind: "field", name: "Nome" })).toBe("none");
    expect(press("Backspace", { kind: "field", name: "Nome" })).toBe("none");
    expect(press("Enter", { kind: "field", name: "Pesquisar", search: true, form: { name: "Buscar", hint: "" } })).toBe(
      "none",
    );
  });

  test("the way out of an ordinary dialog", () => {
    for (const name of ["Cancelar", "Voltar", "Fechar", "Cancel", "Back", "Close", "Não", "Fechar janela", "×"])
      for (const context of ["", "Deseja excluir o lançamento?", "Transmitir a declaração?"])
        expect([name, click({ name, context, submits: true })]).toEqual([name, "none"]);
    // There it is the yes.
    expect(click({ name: "Cancelar", context: "Tem certeza que quer cancelar a nota 123?" })).toBe("critical");
  });

  test("looking things up and moving around", () => {
    for (const name of [
      "Consultar",
      "Pesquisar",
      "Buscar notas",
      "Filtrar",
      "Limpar filtros",
      "Limpar busca",
      "Imprimir",
      "Imprimir recibo",
      "Exportar PDF",
      "Baixar PDF",
      "Baixar arquivo",
    ])
      expect([name, click({ name, submits: true })]).toEqual([name, "none"]);
    for (const name of [
      "Clientes",
      "Relatórios",
      "Notas emitidas",
      "Detalhes",
      "Próxima página",
      "Encerrar sessão",
      "Balancete",
      "Baixar PDF",
      "Baixar arquivo",
      "Baixar o arquivo",
      "Baixar XML da nota",
      "Baixar boleto",
      "Baixa prioridade",
      "Processos",
      "Registros",
      "Lançamentos",
      "Protocolo",
      "Parcelas",
      "Ativo circulante",
      "Atualizar",
      "Atualizar página",
      "Substituição tributária",
      "Ambiente de homologação",
      "Optante pelo Simples",
      "Rejeitar cookies",
      "Apurar",
      "Apurar impostos",
      "Calcular",
      "Calcular folha",
      "Valor efetivo",
      "Tempo integral",
      "Conciliados",
    ])
      expect([name, click({ name })]).toEqual([name, "none"]);
    expect(click({ kind: "link", name: "", href: "https://exemplo.test/clientes/12" })).toBe("none");
    expect(click({ kind: "plain", name: "", pointer: false })).toBe("none");
  });
});

test("the yes is for one element with those words: any other is another question", () => {
  const key = (over: Partial<ControlFacts>) => riskOf({ kind: "click" }, facts({ name: "Enviar", ...over })).key;
  const first = key({ context: "Nota 12. Expira em 0:59" });
  expect(key({ context: "Nota 12. Expira em 0:41" })).toBe(first);
  expect(key({ context: "Nota 13. Expira em 0:59" })).not.toBe(first);
  expect(key({ context: "Nota 12. Expira em 0:59", mark: "doc:2" })).not.toBe(first);
  expect(key({ context: "Nota 12. Expira em 0:59", name: "Excluir" })).not.toBe(first);
});
