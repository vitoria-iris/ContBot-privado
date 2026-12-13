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

## Validação da web e do desktop

- O typecheck passou em `apps/web`, `packages/ui` e `apps/desktop`, inclusive em `OpenOnPhone.tsx` e
  `DeviceNotice.tsx`. Biome, limites entre pacotes e os testes de geometria passaram.
- No Chromium, em claro e escuro a 1280, 390 e 320 px, foram conferidas as três telas iniciais com dados dos testes
  e os componentes de figurinha, paleta, aprovação pendente, busca vazia, notificações vazias e ícones de agentes.
  A grade de ícones agora ajusta o número de colunas para dar espaço aos nomes longos.
- Passaram os 13 testes de `onboarding.test.tsx`, incluindo a ordem dos mascotes e os dois cartões, e os de
  `desktop-strip-clearance`, `titlebar-strip-clicks`, `phase5-deep-perf`, `app-icon` e `open-on-phone`.
  Em `media`, 17 passaram e o teste do modo pixel art ficou desativado. As quatro falhas vistas no Mac não se
  repetiram no Linux.
- As mesmas falhas ocorreram na branch e na `main` (5d3a29b542), com cada arquivo executado separadamente.
  Foram dois casos de `doug-approve-clock`, um de `routine-edit` e um de `mac-desktop-perf`. No teste extra
  `devices`, um caso espera o esquema antigo `dougbot://` e recebe `contbot://` nas duas versões.
- A suíte completa e `ci:local` não foram executados. O app nativo do celular ficou fora desta etapa.

## O que falta

App do celular (`apps/mobile`): ainda desenha o Doug e o Time Doug em tudo (`src/agent/AgentAvatar.tsx` com
   `BotVivoMobile`, figurinhas, onboarding `features/onboarding`, `features/right-hand/Intro.tsx`). Precisa de um
   `Mascote` nativo: copiar `apps/web/public/mascotes` (~12 MB) para os assets do app e tingir com Skia (máscara pela
   textura + `multiply`), como o `Mascote` da web.
