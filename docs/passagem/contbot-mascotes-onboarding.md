# Passagem: contbot-mascotes-onboarding

## Objetivo

Tirar a identidade visual do DougBot (o Doug verde, o Time Doug e os bots desenhados pelo código do upstream) de todas
as telas do ContBot e mostrar no lugar os mascotes de feltro do ContBot (`Mascote`, design/mascotes), começando pelas
telas da primeira execução ("Monte sua equipe de IA", "Sua empresa", "Conecte seu plano").

## O que já foi feito (web e desktop)

- `apps/web/src/pages/onboarding/FirstRun.tsx`: a fileira de personagens e os cartões Pessoal/Profissional usam os
  sete mascotes de feltro, com o Arco-íris no meio e maior.
- `packages/ui/src/components/Mascote.tsx`: `mascotOfBot` (mascote para um bot do upstream sem agente conhecido) e
  `mascotOfWho` (mascote salvo do agente, ou a forma padrão pelo nome; Arco-íris para o braço direito). Exportados em
  `packages/ui/src/index.ts`; `mascotOf` também sai de `@dougbot/ui/agent/look`.
- `BotFace.tsx`: passou a desenhar o mascote (e o símbolo do ContBot com `marca`). Isso cobre as landing pages
  (`CompaniesLanding`, `landing/*`) e os fallbacks parados de rostos.
- `AgentSticker.tsx`: figurinhas (chat, intro do braço direito, plano do time, estados vazios, `ToolPixels`,
  `SearchPixels`, `AutonomyPixels`, `MediaPicker`) mostram o mascote do agente; o humor fica no `data-mood`/`data-estado`.
- `RunPixels.tsx`: o bot da linha de rotinas é o mascote do agente.
- `stage/doug-stage.ts`: `createDougHead` desenha o arco-íris do ContBot (olhos olham, piscam e seguem a expressão);
  as cenas animadas (`DougNap`, `DougPeek`, `DougCheer`, `DougBye`, `DougTheme`, `DougApprove`, `DougPlug`,
  `DougSearch`, `DougSeek` da paleta de comandos etc.) mudam todas por isso. O ladrilho verde virou papel claro com
  lavanda; o ladrilho noturno trocou o verde-limão pela lavanda.
- `styles/motion.css`: zzz, "?", confetes, cabo e lupa das cenas nas cores do arco-íris. `styles/doug.css`: o mascote
  preenche a caixa `.ac-bot`.
- `apps/web/src/lib/agent-app-icon.ts`: ícone do app por agente (seletor, aba do navegador, Dock e janelas do desktop)
  desenha o mascote de feltro tingido num canvas, sobre fundo claro. `app-icon.ts` e `AppIconPicker.tsx` redesenham
  quando `mascot`/`mascotColor` mudam.
- `Sky.tsx` (`botColorOf`) e `hooks/useDirectory.ts`: cor do nome do agente, das menções e dos gráficos é a cor do
  mascote (antes, o verde do Doug).
- `packages/ui/test/media.test.tsx`: o teste da figurinha agora espera o mascote de feltro.

## O que falta, em ordem

1. Rodar o typecheck do `apps/web` (não terminou no Mac por falta de memória) e corrigir o que aparecer.
2. Rodar os testes afetados (lista abaixo) e conferir que só sobram as falhas que já existiam antes.
3. Olhar as telas no navegador, em claro e escuro, a 1280 e 390 px (`.claude/skills/ui-polish`): primeira execução,
   figurinhas do chat, paleta de comandos (Cmd+K), aprovação pendente, busca sem resultado, tela de "sem
   notificações", ícone do app por agente.
4. App do celular (`apps/mobile`): ainda desenha o Doug e o Time Doug em tudo (`src/agent/AgentAvatar.tsx` com
   `BotVivoMobile`, figurinhas, onboarding `features/onboarding`, `features/right-hand/Intro.tsx`). Precisa de um
   `Mascote` nativo: copiar `apps/web/public/mascotes` (~12 MB) para os assets do app e tingir com Skia (máscara pela
   textura + `multiply`), como o `Mascote` da web.
5. Abrir o PR para `main` em `vitoria-iris/ContBot-privado` quando a usuária pedir (squash merge).

## Testes

Passaram (rodados no Mac com esta mudança):
- `apps/web/test/onboarding.test.tsx`, `desktop-strip-clearance.test.ts`, `titlebar-strip-clicks.test.tsx`,
  `phase5-deep-perf.test.tsx` (onboarding: 24 de 24).
- `packages/ui/test/media.test.tsx` › "AgentSticker in ContBot: the agent's felt mascot…".
- `packages/ui` e `apps/desktop`: typecheck sem erros.
- `bun run check:boundaries` ok; Biome sem problemas nos arquivos alterados.

Falharam, mas já falhavam antes desta mudança (conferido com `git stash` no mesmo código):
- `packages/ui/test/doug-approve-clock.test.tsx`: 2 testes.
- `packages/ui/test/media.test.tsx`: 4 testes (abas do seletor, aba de GIFs, aba de figurinhas).
- `apps/web/test/routine-edit.test.tsx` › "the card's agent is the living symbol with its look".
- `apps/web/test/mac-desktop-perf.test.ts` › "idle agents on macOS desktop render static BotFace…".
  (As duas últimas vêm do `Avatar` de agente já ser o mascote antes desta branch.)

Não rodados:
- Typecheck completo do `apps/web` com a versão final (interrompido; antes das mudanças grandes, só a mudança do
  onboarding dava os mesmos 2 erros antigos em `OpenOnPhone.tsx` e `DeviceNotice.tsx`).
- Suíte completa (`bun test`), `bun run ci:local`.
- Nada do `apps/mobile`.

## Decisões que dependem de você

- Fazer agora o app do celular (passo 4), que aumenta o app em ~12 MB de imagens, ou deixar para outro PR.
- Fundo dos ícones do app por agente e do ladrilho das cenas: escolhi papel claro com lavanda; outra cor da marca?
- Os testes que já falhavam antes (`media`, `doug-approve-clock`, `routine-edit`, `mac-desktop-perf`): atualizar para
  a identidade do ContBot neste PR ou em outro.
