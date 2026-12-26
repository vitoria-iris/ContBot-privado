# Publicar a extensão do ContoBot na Chrome Web Store

Guia para quem publica, com os textos prontos para copiar. Regras da loja conferidas na documentação oficial em
26/12/2026 (links no fim). A decisão técnica está em
[doug-0228](adr/doug-0228-extension-for-accounting-and-the-store.md).

## Antes de enviar

1. **Atualize o servidor** para uma versão que já tenha este trabalho. Ele precisa aceitar a identidade nova da extensão.
2. **Preencha os dados da empresa** na política de privacidade do servidor: as variáveis `LEGAL_COMPANY_NAME`,
   `LEGAL_COMPANY_TAX_ID`, `LEGAL_COMPANY_ADDRESS`, `LEGAL_DPO_NAME`, `LEGAL_DPO_EMAIL`, `LEGAL_SERVER_LOCATION` e
   `LEGAL_LOG_RETENTION`. Sem elas a página `/privacidade` fica incompleta, e a loja exige uma política correta. Depois
   da revisão jurídica, `LEGAL_DRAFT=false` tira o aviso de rascunho.
3. **Crie uma conta de teste** num workspace só com dados inventados. O revisor da loja vai usá-la. Nunca coloque nele
   cliente, documento ou senha de verdade.

## Passo a passo

1. **Conta de desenvolvedor.** Entre em <https://chrome.google.com/webstore/devconsole> com um e-mail da empresa. Ele não
   pode ser trocado depois, então prefira um só para isso. Ative a verificação em duas etapas nessa conta Google, aceite
   os termos e pague a taxa única que a tela mostrar.
2. **Dados do editor.** Em Conta, preencha o nome do editor (aparece na loja) e confirme o e-mail de contato.
3. **Pacote.** Peça o arquivo `contobot-extension-<versão>.zip` a quem cuida do código. Ele é criado com
   `bun run --filter @contobot/extension zip` e fica em `apps/extension/dist/`.
4. **Envio.** Clique em Novo item e envie o zip inteiro, sem abrir.
5. **ID da loja.** O item ganha um ID de 32 letras. Copie-o, mas **ainda não envie para revisão**.
6. **Onde colocar o ID.** Passe o ID a quem cuida do código. Ele entra em um lugar só: `EXTENSION_STORE_ID`, em
   `packages/i18n/src/brand.ts`. Depois o servidor precisa ser atualizado de novo. Se o servidor usa a variável
   `BROWSER_EXTENSION_IDS`, o ID entra nela também.
7. **Textos.** Preencha as abas Página na loja, Privacidade e Instruções de teste com os textos abaixo.
8. **Distribuição.** Comece com **Não listado**: só instala quem tem o link, e a revisão é a mesma. Quando estiver
   seguro, mude para Público.
9. **Revisão.** Envie. A opção de publicar na hora pode ficar desmarcada: aprovado, você tem até 30 dias para publicar.
   Costuma levar poucos dias, mas pode levar semanas, porque a extensão é nova e pede acesso a todos os sites.
10. **Conferência.** Instale pela loja, conecte ao servidor e faça um pedido numa página sem dado de cliente.

Cada envio novo precisa de um número de versão maior (`version` em `apps/extension/package.json`).

## Página na loja

**Nome:** ContoBot

**Descrição curta** (vem do pacote, até 132 caracteres):

> Converse com os agentes da sua equipe no painel lateral do Chrome, sobre a página em que você está.

**Descrição longa:**

> O ContoBot coloca os agentes de IA da sua equipe no painel lateral do Chrome, ao lado da página em que você trabalha.
>
> O que dá para fazer:
>
> • Pedir um resumo da página aberta ou tirar os dados dela em tabela.
> • Pedir para o agente navegar, preencher campos e clicar por você, acompanhando cada passo.
> • Marcar pontos da página e perguntar sobre eles.
> • Anexar arquivos e gravar pedidos por voz.
> • Trabalhar em várias abas, cada uma com a sua conversa.
>
> Você no controle:
>
> • O agente só lê e usa a página depois que você permite.
> • No modo padrão, ele pede aprovação antes de enviar, salvar, pagar, transmitir ou excluir.
> • No modo Automático, as ações críticas continuam pedindo aprovação.
> • O botão Parar encerra na hora, e fechar o painel tira o acesso.
>
> A checagem lê o que a página mostra e pode errar. Acompanhe os passos em sistemas importantes.
>
> Para usar, você precisa de uma conta num servidor do ContoBot. A extensão não funciona sozinha.
>
> O ContoBot não tem vínculo com o Google nem com órgãos públicos.

**Categoria:** Produtividade (fluxo de trabalho). **Idioma:** português (Brasil). **Site e suporte:** o endereço do seu
ContoBot.

## Privacidade

**Finalidade única:**

> Conversar, no painel lateral, com os agentes de IA do servidor ContoBot da pessoa e deixar que eles leiam e operem, com
> a permissão dela, a página aberta ao lado.

**Justificativa de cada permissão:**

| Permissão | Texto para colar |
| --- | --- |
| `sidePanel` | Mostra a conversa com o agente no painel lateral, ao lado da página. |
| `storage` | Guarda no navegador o endereço do servidor, as preferências e qual conversa está em cada aba. |
| `scripting` | Mostra na página o cartão de aprovação e o botão Parar, e permite que a pessoa marque pontos para perguntar. Também reconhece uma aba em que o ContoBot já está aberto, lendo só o nome do aplicativo. |
| `tabs` | Sabe o endereço e o título da aba ao lado do painel, para o pedido se referir à página certa, e abre uma aba para cada conversa nova. |
| `activeTab` | Dá acesso à aba atual quando a pessoa clica no ícone, inclusive quando ela limitou os sites da extensão no Chrome. |
| `tabGroups` | Agrupa e colore as abas em que um agente trabalha, para a pessoa saber quais são. |
| `alarms` | Fecha, se a pessoa quiser, abas paradas que o próprio agente abriu. |
| `debugger` | É o que permite ao agente ler a página, clicar, digitar e rolar na aba, mesmo quando ela não está na frente. Só é usado depois que a pessoa permite no painel (ou escolhe o modo Automático), o Chrome mostra um aviso enquanto isso, e Parar ou fechar o painel encerra. Não pode ser opcional: o Chrome só aceita essa permissão na instalação. |
| Acesso a todos os sites (`<all_urls>`) | A pessoa escolhe em qual site quer ajuda, e cada empresa usa sistemas e um endereço de servidor ContoBot diferentes. Não há lista fixa possível. Nenhuma página é lida sem permissão para o agente. |
| `notifications` (opcional) | Avisa quando um agente espera uma aprovação ou termina. Só é pedida se a pessoa ligar os avisos. |

**Código remoto:** Não. Todo o código está no pacote.

**Dados coletados.** Marque o que a extensão trata (os nomes na tela podem variar um pouco):

| Categoria | Marcar | Por quê |
| --- | --- | --- |
| Conteúdo de sites | Sim | O agente lê o texto, os campos e capturas da página, depois de permitido. |
| Histórico da Web | Sim | Cada pedido leva o endereço e o título da aba. |
| Atividade do usuário | Sim | Os pontos marcados na página e as informações de rede e de erro da aba, quando o agente precisa. |
| Comunicações pessoais | Sim | As mensagens, os áudios e os arquivos enviados ao agente. |
| Informações de identificação pessoal | Sim | Podem aparecer na página ou no pedido. |
| Informações financeiras | Sim | Podem aparecer na página, comum em contabilidade. |
| Informações de autenticação | Não | O valor de campos de senha não é lido. A entrada é feita na página do servidor. |
| Saúde | Não | A extensão não procura esse dado. Marque se a sua equipe for usar em sistemas de saúde. |
| Localização | Não | Não é usada. |

**Declarações finais.** Marque que os dados não são vendidos, não são usados para fim diferente da finalidade única e não
são usados para avaliar crédito. Só marque depois de confirmar que o contrato com os provedores de IA permite dizer isso.

**Link da política:** o endereço `/privacidade` do seu servidor, por exemplo `https://app.contobot.com.br/privacidade`.

### Para onde vão os dados

1. Da extensão para o servidor ContoBot que a pessoa conectou.
2. Do servidor para os provedores de IA configurados no workspace, só o necessário para o agente responder.

O endereço do servidor precisa ser `https`. Um endereço `http` serve só para teste na rede interna.

## O que a política de privacidade precisa dizer

**Rascunho para revisão jurídica.** O texto proposto está em `docs/legal/privacidade.pt-BR.md` (item 13) e em
`docs/legal/privacy.en.md`. Ele precisa dizer:

- o que vai em cada pedido (endereço, título, anexos, áudio e marcações) e o que só é lido com permissão;
- que os dados vão para o servidor da pessoa e, dali, para os provedores de IA do workspace;
- o que fica guardado no navegador;
- que `debugger` e o acesso aos sites são concedidos na instalação, e `notifications` é opcional;
- quando o agente pede aprovação, e que a checagem pode errar;
- que os dados não são vendidos nem usados em publicidade;
- a frase de Uso Limitado da Chrome Web Store;
- quem é a empresa responsável e como falar com o encarregado.

## Imagens

| Imagem | Tamanho | Obrigatória |
| --- | --- | --- |
| Ícone | 128 × 128, PNG, desenho em 96 × 96 com 16 de margem transparente | Sim |
| Capturas de tela | 1280 × 800 ou 640 × 400, cantos retos, sem margem | Pelo menos 1, o ideal são 5 |
| Bloco promocional pequeno | 440 × 280, PNG ou JPEG | Não, mas sem ele a extensão aparece depois das outras |
| Bloco grande (destaque) | 1400 × 560, PNG ou JPEG | Não |

Capturas sugeridas, sempre com empresa e valores inventados:

1. O painel aberto ao lado de uma página, com o convite "Como posso ajudar nesta página?".
2. O agente preenchendo um formulário, com os passos à vista.
3. O pedido de aprovação antes de "Transmitir", no painel e na página.
4. Uma resposta em tabela com dados da página.
5. Duas abas, cada uma com a sua conversa.

## Instruções de teste para o revisor

> 1. Open the extension from the toolbar and connect to: [endereço do servidor].
> 2. Sign in with: [e-mail de teste] / [senha de teste]. The workspace holds made-up data only.
> 3. Open any public page and ask in the side panel: "Resuma esta página". Tap "Permitir" when asked.
> 4. Ask the agent to fill in a form. It asks for approval ("Aprovar") before submitting it.
> 5. "Parar" ends the agent's access at once.

Preencha os colchetes na tela da loja, nunca neste arquivo.

## Fontes

- [Registro](https://developer.chrome.com/docs/webstore/register),
  [conta](https://developer.chrome.com/docs/webstore/set-up-account) e
  [verificação em duas etapas](https://developer.chrome.com/docs/webstore/program-policies/two-step-verification)
- [Preparar](https://developer.chrome.com/docs/webstore/prepare),
  [publicar](https://developer.chrome.com/docs/webstore/publish),
  [distribuição](https://developer.chrome.com/docs/webstore/cws-dashboard-distribution) e
  [revisão](https://developer.chrome.com/docs/webstore/review-process)
- [Página na loja](https://developer.chrome.com/docs/webstore/cws-dashboard-listing),
  [imagens](https://developer.chrome.com/docs/webstore/images),
  [privacidade](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy) e
  [instruções de teste](https://developer.chrome.com/docs/webstore/cws-dashboard-test-instructions)
- [Uso Limitado](https://developer.chrome.com/docs/webstore/program-policies/limited-use),
  [política de privacidade](https://developer.chrome.com/docs/webstore/program-policies/privacy) e
  [dados do usuário](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)
- [Permissões que não podem ser opcionais](https://developer.chrome.com/docs/extensions/reference/api/permissions)
