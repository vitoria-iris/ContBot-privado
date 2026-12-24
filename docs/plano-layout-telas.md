# Plano: deixar o app igual às telas do design (layout visual)

Referência: página "ContBot – Telas" do `design/contbot.pen`, telas 1, 2, 3 e 6 (em claro e escuro).
As telas 4 (Arrastar e Soltar) e 5 (Menu da Pasta) são da árvore de QGs, que virou prioridade (seção própria abaixo).

Este documento é só o plano. Nada foi alterado no código ainda.

## Como ler este plano

- **O que muda**: o que a pessoa vai ver de diferente.
- **Arquivos**: onde a mudança acontece no código.
- **Banco ou API**: se precisa mudar o banco de dados ou a comunicação com o servidor. Mudar isso é mais arriscado
  do que mudar só a aparência.
- **Riscos**: o que pode quebrar no que já funciona.
- **Tamanho**: pequeno (algumas horas), médio (cerca de um dia), grande (alguns dias).

## Ponto de partida: como o app é hoje

O app de hoje (o "formato lab", que vale para todo mundo) tem:

- a lista de conversas à esquerda, com abas Todos, Agentes, Pessoas e Grupos, uma fileira de favoritos e o Doug
  (o CONTO) em destaque no topo;
- uma barra fina de ícones **à direita** (Início, Revisão, Portal, Tarefas, WhatsApp, Marketplace, Apps etc.);
- um botão que encolhe a lista de conversas até virar uma faixa de rostinhos.

O design pede a barra de ícones **à esquerda**, a lista num formato mais simples e uma barra recolhida que some de vez.

Uma observação importante: este app é uma cópia (fork) do DougBot. Quanto mais mexermos nos arquivos grandes da casca
do app (`LabShell.tsx`, `ChannelPage.tsx`), mais trabalho dá trazer as novidades do DougBot original depois. Por isso
a proposta é fazer o máximo possível pela aparência (CSS, no arquivo `packages/ui/src/styles/contbot.css`) e mexer na
estrutura das telas só onde não houver outro jeito.

---

## Tela 6 — Login e cadastro (tela dividida com os mascotes)

**O que muda**
- A tela vira duas metades. À esquerda, um painel verde-claro com o logo do ContBot, os sete mascotes espalhados e o
  texto "Seu time de agentes está esperando você." À direita, o formulário: título "Entrar no ContBot", campo de
  e-mail, botão Continuar, "ou", Entrar com Google, "Ainda não tem conta? Criar conta" e, no rodapé, em qual servidor
  você está entrando.
- O cadastro, o convite e a redefinição de senha usam a mesma moldura (todas essas telas compartilham o mesmo
  "esqueleto").
- Em telas estreitas (celular), o painel dos mascotes some e fica só o formulário.

**Arquivos**: `apps/web/src/components/AuthLayout.tsx` (a moldura), `apps/web/src/components/auth.css`,
`apps/web/src/pages/AuthPage.tsx` (títulos e textos), `packages/i18n/src/pt-BR-rest.ts` e `en-rest.ts` (os textos
novos), e o componente `Mascote` que já existe.

**Banco ou API**: não.

**Atenção**: o design diz "Mandamos um código de acesso, sem senha". Hoje o login é com senha. Trocar para um código
por e-mail é mudança de funcionamento (servidor e envio de e-mails), não de aparência. A proposta é manter a senha
agora, só com a cara nova, e ajustar o texto. O login por código pode virar um passo separado, se você quiser.

**Riscos**: baixos. A moldura é usada por várias telas de entrada (convite, entrada pelo app de computador, várias
contas no mesmo aparelho), então é preciso conferir cada uma depois.

**Tamanho**: médio.

---

## Telas 1 e 3 — Barra de ícones à esquerda e barra recolhida

**O que muda**
- A barra de ícones sai da direita e passa para a **esquerda**, colada na borda da janela, com 60 px de largura e
  fundo próprio.
- Em cima ficam os ícones das páginas. Embaixo ficam Ajuda, Configurações e a sua foto (a letra "V").
- O número de notificações aparece como uma bolinha vermelha no sino.
- **Barra recolhida (tela 3)**: o botão de recolher esconde a lista de conversas por inteiro (hoje ela vira uma faixa
  de rostinhos). Sobra a barra de ícones, e no topo do chat aparece um botão para abrir a lista de novo.

**Decidido**: as páginas da barra ficam como no ContoBot hoje (Início, Revisão, Portal, Tarefas, WhatsApp etc.,
cada pessoa escolhendo as suas). Neste momento muda só o lado da barra.

**Arquivos**: `apps/web/src/routes/org.$orgId.tsx` (a ordem das peças na tela), `apps/web/src/components/lab/LabShell.tsx`
(a parte `PageRail`, que desenha a barra), `apps/web/src/lab.css` e `apps/web/src/layout.css` (posição e medidas),
`apps/web/src/components/SidebarResizer.tsx` (o recolher), `apps/web/src/responsive.css`.

**Banco ou API**: não. A escolha de páginas de cada pessoa já fica salva no servidor e continua igual.

**Riscos**: médios.
- A barra aparece em todas as páginas, então qualquer erro aparece em todo lugar.
- No app de Mac, os três botões da janela (fechar, minimizar, ampliar) ficam no canto superior esquerdo, exatamente
  onde a barra vai ficar. É preciso reservar espaço para eles.
- No celular a barra não aparece (lá existe uma gaveta), então isso precisa continuar igual.

**Tamanho**: médio.

---

## Tela 1 — Barra lateral (busca, favoritos e lista de conversas)

**O que muda**
- Topo: nome do workspace ("Contbot" com setinha) e o botão de recolher.
- Uma linha com o campo Buscar (com ícone de filtro) e um botão redondo "+" ao lado.
- Duas abas apenas, **Todos** e **Não lidas**, no lugar de Todos, Agentes, Pessoas e Grupos.
- **Favoritos**: uma fileira de mascotes grandes com o nome embaixo e uma bolinha vermelha quando há algo novo.
- **Lista de conversas**: linhas de 32 px com o mascote pequeno, o nome e, à direita, uma bolinha (vermelha para
  "tem novidade", contorno verde para "trabalhando"). Os canais aparecem com "#". A conversa aberta fica com fundo
  verde-claro.
- Como a árvore de QGs fica de fora, a lista continua sem as pastas de QG por enquanto: mesmo formato de linha, sem
  os grupos.

**Arquivos**: `apps/web/src/components/lab/LabShell.tsx` (a parte `LabSidebar`: cabeçalho, busca, abas, favoritos,
linhas), `apps/web/src/lab.css`, `packages/ui/src/styles/contbot.css`, textos em `packages/i18n`.

**Banco ou API**: não. Os favoritos já ficam salvos por pessoa e o "não lido" já é conhecido pelo app.

**Riscos**: médios a altos.
- Este é o maior arquivo da casca do app (cerca de 2 mil linhas) e faz muita coisa: arrastar favoritos, pastas
  pessoais, o destaque do Doug, sessões, menus do botão direito.
- Tirar as abas Agentes, Pessoas e Grupos pode esconder algo que alguém usa. A busca continua achando tudo.
- É a parte que mais vai conflitar quando trouxermos novidades do DougBot original.

**Tamanho**: grande.

---

## Tela 1 — Área do chat e cartão de aprovação

**O que muda**
- **Topo do chat**: mascote, nome do agente em destaque, o papel dele em cinza ("Diretor-geral do Contbot") e, à
  direita, o seletor de modelo ("Claude Sonnet 5.5"), a lupa de busca e o botão do painel lateral. Uma linha fina
  separa o topo do resto.
- **Conversa** numa coluna central de 720 px:
  - a sua mensagem fica à direita, num balão verde-claro, com a hora embaixo;
  - a resposta do agente fica sem balão, com o mascote, o nome e a hora em cima do texto.
- **Cartão de aprovação** dentro da conversa: borda fina e cantos arredondados; à esquerda o mascote de quem pede, o
  título em negrito ("Diretor de Arte quer liberar a Fase 2 dos mascotes") e, embaixo, "QG Design · aguardando sua
  aprovação"; à direita, o botão verde **Aprovar** e o link **Ver**.
- **Caixa de mensagem** embaixo, com a mesma largura de 720 px: "Peça algo para o CONTO…", clipe, microfone e o
  botão de enviar redondo.

**Arquivos**: `apps/web/src/components/ChannelHeader.tsx` e `components/lab/SessionTabs.tsx` (o topo),
`apps/web/src/pages/ChannelPage.tsx` (a lista de mensagens, só onde o CSS não bastar), `apps/web/src/components/ApprovalAsk.tsx`
e `ActionCard.tsx` (o cartão de aprovação), a caixa de mensagem em `packages/ui` (o `Composer`), e os estilos em
`layout.css` e `contbot.css`.

**Banco ou API**: não. Aprovar já funciona; muda só a aparência do cartão.

**Riscos**: médios.
- O chat é a tela mais usada e tem muitos tipos de conteúdo (cartões, ferramentas, provas de entrega, arquivos,
  enquetes). Mudar o espaçamento pode desalinhar algum deles.
- O topo atual mostra as "sessões" da conversa. Elas precisam continuar acessíveis.
- O cartão de aprovação tem variações ("Aprovar sempre", editar antes de aprovar, várias etapas). O visual novo vale
  para todas, e o "Ver" abre os detalhes.

**Tamanho**: médio.

---

## Tela 2 — Início

**O que muda**
- Saudação no centro: "Boa noite, Vitória" e a data embaixo ("Sábado, 12 de dezembro").
- Logo abaixo, a **caixa de mensagem** ("Peça algo para o CONTO…"). Ao enviar, a mensagem vai para a conversa com o
  CONTO, que se abre.
- **"Esperando você"**: uma lista simples, uma linha por pedido, com o mascote (e a bolinha vermelha), o nome em
  negrito, o que ele pede e um "Ver" à direita, separadas por linhas finas.
- Tudo numa coluna central de 720 px.

**Decisão sua**: o Início de hoje tem mais coisas (widgets, menções, quem está trabalhando, rotinas, o que terminou).
Proposta: o design mostra só a saudação, a caixa e "Esperando você"; as outras seções ficam escondidas por padrão,
podendo ser ligadas pelo botão "Personalizar" que já existe.

**Arquivos**: `apps/web/src/pages/HomePage.tsx`, os estilos do Início em `layout.css` e `contbot.css`, e a caixa de
mensagem reaproveitada do chat.

**Banco ou API**: não. Mandar mensagem para o CONTO usa o mesmo caminho do chat.

**Riscos**: baixos a médios. É uma tela isolada; o cuidado é não perder as seções que alguém já usa.

**Tamanho**: médio.

---

## Também em todas as telas

- **Modo escuro**: o design tem a versão escura de cada tela. Cada passo acima inclui o escuro.
- **Celular**: o design é de computador (1440 px). Em cada passo, conferir que no celular continua usável.
- **Rotina de qualidade do projeto**: cada mudança de tela passa pela rotina de polimento do projeto (fotos antes e
  depois em 1280 px e 390 px, teste com nomes compridos e listas grandes, e a auditoria visual).

## Decisões tomadas (12 de dezembro de 2026)

- **Barra de ícones**: as páginas ficam como no ContoBot. Agora só muda o lado (para a esquerda).
- **Abas**: ficam só Todos e Não lidas.
- **Início**: mostra só o que está no design. O resto fica escondido e pode ser ligado em "Personalizar".
- **Login**: continua com senha, só com a cara nova.
- **Árvore de QGs**: entra no plano e é prioridade.

## Árvore de QGs (telas 1, 4 e 5): prioridade

**O que muda**
- A lista de conversas vira uma árvore: o workspace no topo ("Contbot"), com seus agentes e canais, e dentro dele as
  pastas de QG (QG Design, QG Design System, QG Código), cada uma com seus agentes e canais.
- Cada pasta abre e fecha com a setinha e mostra quantos itens tem. Uma bolinha vermelha na pasta fechada avisa que
  tem novidade dentro.
- **Arrastar e soltar (tela 4)**: dá para arrastar um agente ou canal de uma pasta para outra. Uma linha mostra onde
  ele vai cair.
- **Menu da pasta (tela 5)**, nos três pontinhos ou no botão direito: Nova subpasta, Novo agente aqui, Novo canal
  aqui, Renomear, Cor, Mover para…, Arquivar.
- Todo mundo do workspace vê a mesma árvore. Cada pessoa vê dentro dela só os agentes e canais que já pode ver hoje.

**Banco de dados**: precisa mudar. Hoje só os canais podem ficar numa categoria, e as pastas que existem são de cada
pessoa. A proposta:
- uma tabela nova de **pastas do workspace**: nome, cor, pasta-mãe (para subpasta), ordem, arquivada ou não;
- uma tabela nova que diz **em qual pasta está cada agente ou canal**, e em que ordem. Cada um fica num lugar só.
- Uma pasta arquivada some da árvore, mas o que está dentro dela volta para o topo; nada é apagado.
- Como é uma decisão de arquitetura nova, ela ganha um registro em `docs/adr/`, como o projeto pede.

**API**: rotas novas para listar a árvore, criar, renomear, colorir, mover e arquivar pastas, e para mover um item.
A árvore muda ao vivo para todos (pelo mesmo canal que já avisa as outras mudanças).

**Arquivos**: o banco em `packages/db/src/schema/` (tabelas novas), as regras em `packages/engine/src/` (um arquivo
novo para as pastas), as rotas em `apps/server/src/routes/app/`, o acesso pelo app em `packages/client/src/`, a
árvore em `apps/web/src/components/lab/LabShell.tsx` e no reaproveitamento do arrastar que já existe
(`components/lab/side-drag.ts`), mais os testes de cada parte.

**Riscos**: médios.
- Tabelas novas no banco não podem ser desfeitas depois de publicadas (só corrigidas com outra mudança). Por isso o
  desenho delas vai primeiro, testado.
- A árvore substitui a lista de hoje, então precisa continuar mostrando todas as conversas que a pessoa vê: o que
  não está em nenhuma pasta fica no topo.
- O app de celular continua com a lista de hoje até ganhar a árvore num passo próprio.

**Tamanho**: grande (a maior parte do trabalho deste plano).

**Uma decisão sua**: quem pode mudar a árvore (criar pastas, arrastar, arquivar)? Proposta: donos e administradores
mudam, todo mundo vê. A outra opção é qualquer membro mudar, e aí uma pessoa reorganiza para todas.

## Ordem combinada

1. **Barra de ícones à esquerda**: feito e conferido na tela.
2. **Árvore de QGs**: feito. O banco e a API, depois a árvore na barra lateral, o arrastar e o menu da pasta. A árvore
   aparece na aba Todas assim que o workspace tem a primeira pasta (antes disso a lista continua igual). Donos e
   administradores criam a primeira pelo "+", em "Nova pasta do workspace". No celular a árvore ainda não aparece.
3. **Barra lateral no formato do design** (busca, abas Todos e Não lidas, favoritos), junto com a árvore.
4. **Barra recolhida (tela 3)**.
5. **Área do chat e cartão de aprovação**.
6. **Início**.
7. **Login e cadastro**.

Cada passo vira um commit separado.

## Como rodar este worktree

O `.env` deste worktree aponta para o mesmo banco `contbot-dev-db` do setup-local, mas usa outras portas: o site na
**5174** e o servidor na **3002** (a 3001 é a da API de operador). Para isso o `apps/web/vite.config.ts` passou a ler `DEV_WEB_PORT` e `DEV_API_PORT`
(sem essas variáveis continua 5173 e 3000). Essa mudança ainda não foi commitada. Para subir: `bun run dev` na pasta do
worktree e abrir http://localhost:5174.
