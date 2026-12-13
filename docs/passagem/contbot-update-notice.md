# Passagem: contbot-update-notice

Branch criada a partir de `origin/main` em `ce230d595d` ("Desktop: number ContBot builds by their commit count on main").

## Objetivo

Deixar claro para a pessoa, no app desktop do ContBot, quando há uma versão nova e quando a atualização terminou. A atualização é a de "ContBot › Atualizar pela main do GitHub…" (`apps/desktop/electron/main/github-update.ts`), que monta o app a partir da `main` de `vitoria-iris/ContBot-privado` e o troca em `/Applications`.

1. Um aviso na barra lateral do app de que há atualização disponível.
2. Um sinal de que a montagem está em andamento (ela leva minutos e não tinha janela própria).
3. Um aviso, ao reabrir, de que o app foi atualizado (ou de que a troca não foi concluída).

## O que já foi feito (neste commit)

- `apps/desktop/electron/main/github-update-notice.ts` (novo): estado "montando" lido pelo menu; o bilhete `contbot-update.json` na pasta `userData`, escrito antes de o app fechar para a troca; `updateNotice` (texto puro, testado) e `announceGithubUpdate`, que no próximo início compara a revisão em execução (`ContBotRevision` no Info.plist) com o bilhete e mostra "ContBot atualizado para a versão X" ou "A atualização não foi concluída".
- `github-update.ts`:
  - `availableMainUpdate()`: olha a `main` no GitHub no máximo a cada 30 minutos e devolve a versão nova ("0.8.26 (13570)") só quando ela passaria nas mesmas verificações da atualização (ContBot compatível e depois da versão instalada).
  - `githubUpdateBusy()`.
  - Ao confirmar: notificação do Mac "Montando a atualização do ContBot…" e o item do menu vira "Montando a atualização…".
  - Antes de fechar: grava o bilhete.
  - A pasta do clone saiu para `cloneFolder()`.
- `menus.ts`: o item do menu mostra "Montando a atualização…" (desligado) enquanto monta.
- `index.ts`: chama `announceGithubUpdate()` em `bootLate`.
- `main-window.ts`: nova chamada `contbotUpdate` na ponte `this_mac`. Sem `install` responde `{ update, busy }`. Com `install: true` inicia `githubUpdate()`, cuja janela pede confirmação.
- Site:
  - `apps/web/src/lib/desktop-env.ts`: `thisMac.contbotUpdate()` e `thisMac.installContbotUpdate()`.
  - `apps/web/src/components/ContbotUpdate.tsx` (novo): botão "Atualizar app" no pé da barra lateral, no lugar do botão de atualização do servidor, com o número da versão na dica. Com a barra recolhida (rail), fica só o ícone. Mostra "Atualizando…" com carregamento enquanto monta.
  - `Sidebar.tsx`: o botão nos dois lugares.
- Textos `contbotUpdate.{label,building,title}` em `en-rest.ts`, `pt-BR-rest.ts` e nos 12 outros idiomas (`locales/*.json` e `*.source.json`, só acréscimos).
- Teste novo `apps/desktop/test/electron/github-update-notice.test.ts`.

## O que falta fazer, em ordem

1. Rodar a checagem de tipos do site: `cd apps/web && bunx tsc --noEmit --singleThreaded -p tsconfig.json`. Ela não terminou no Mac, por falta de memória e de tempo.
2. Rodar `bunx biome check` nos arquivos alterados. A última rodada passou depois de `--write`, mas antes de os idiomas serem acrescentados.
3. Rodar `bun test apps/web/test/sidebar-agents.test.tsx apps/web/test/lab-side.test.tsx` numa máquina sem carga e confirmar 57 de 57.
4. Conferir na tela, seguindo `.claude/skills/ui-polish`: o botão na barra aberta e recolhida, a 1280 e a 390, claro e escuro, sem quebrar a linha do pé (Uso à esquerda, botão à direita). Para ver o botão sem uma versão nova de verdade, simular a resposta de `thisMac.contbotUpdate()`. Depois rodar `bun test scripts/geometry/check.test.ts`.
5. Abrir o PR para `main` (Squash and merge, pedido da dona) e deixar o merge com ela.
6. Depois do merge e de uma atualização pelo menu, confirmar no Mac: o botão aparece quando houver versão nova, a notificação sai ao confirmar, e a janela "ContBot atualizado…" aparece ao reabrir.

## Testes

Passaram:
- `apps/desktop/test/electron/github-update-notice.test.ts`, `github-update.test.ts` e `links-prepare-ipc.test.ts`: 28 de 28.
- Checagem de tipos do app desktop (`tsconfig.electron.json` e `tsconfig.json`): sem erros.
- `packages/i18n/test/help.test.ts`: 30 de 30 rodado sozinho.

Falharam:
- `bun test packages/i18n`: 15 falhas. As mesmas 14 já falham na `main` (`ce230d595d`), entre elas "every language against English" e "a client's name over this build's". A 15ª ("links to the help pages") passa quando rodada sozinha: parou por tempo com o Mac carregado. Os textos novos não aparecem mais como faltando.
- `apps/web/test/sidebar-agents.test.tsx` e `lab-side.test.tsx`: numa rodada 57 de 57. Em outras, de 5 a 10 falhas, sempre testes diferentes e por tempo, com a carga do Mac em torno de 15. Na `main` passam 57 de 57.
- A suíte completa de `apps/desktop` não foi rodada nesta branch. Na branch anterior ela tinha as mesmas 100 falhas da `main`, quase todas testes de tela que estouram 5 s.

Não rodados:
- Checagem de tipos do site (`apps/web`): interrompida duas vezes, sem resultado.
- Suíte completa de `apps/web` e `bun run ci:local`.
- `scripts/geometry` e a conferência visual (ui-polish, break-ui, Impeccable).

## Decisões que dependem da dona

- O texto do botão: "Atualizar app", com a versão só na dica ao passar o mouse. Outra opção seria mostrar a versão no próprio botão.
- O intervalo da checagem no GitHub: 30 minutos, e o site pergunta ao app a cada 5.
- A janela ao reabrir mostra as novidades (os títulos dos commits, até 6). Pode ser só a versão, se os títulos estiverem técnicos demais.
- A janela "Atualização não foi concluída" aparece quando o app volta sozinho para a versão anterior. Decidir se isso basta ou se deve abrir também a pasta de logs.
