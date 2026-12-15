# CB-029: varredura de marca

Feita em 2026-12-15 sobre a `main` em `8d835ca682`. O nome do produto na base é **ContoBot** (`BRAND_NAME`, em `packages/i18n/src/brand.ts`); o logo oficial é o arco-íris de `apps/web/public/contbot.svg` e a versão pequena, `favicon.svg`. Nenhuma arte nova foi criada.

## Causa

O ícone do print é o botão "Agora" da barra de título do app de Mac. Parado, ele usava o ícone `stageProgress`, cujo contorno vinha da cabeça do Doug (`packages/ui/src/brand/doug-outline.ts`). As trocas anteriores corrigiram o `Logo`, mas não esse contorno nem os scripts que geram ícones do celular, do desktop e do navegador.

## Corrigido

| Onde aparece | Arquivo |
|---|---|
| Barra de título, botão "Agora" (o print) | `apps/web/src/components/Agora.tsx`, `DesktopTitleBar.tsx`, `agora.css` |
| Ícones de estado, carregamento e glifo do agente principal (web, desktop, celular) | `packages/ui/src/brand/doug-outline.ts`, `brand/doug-logo.gen.ts`, `icons/extra.ts` |
| Rosto animado em estados vazios e carregamento | `packages/ui/src/motion/doug-face-art.gen.ts`, `apps/mobile/src/ui/motion/doug-art.ts`, `DougWalkStage.tsx` |
| Aba do navegador, sem a versão de 48 px, e ícones escolhíveis | `apps/web/public/favicon.ico`, `apps/web/public/app-icons/*` |
| Notificação do navegador no Android | `apps/web/public/push-badge.png`, `apps/web/public/sw.js` (título padrão) |
| Convite, redefinir senha, conexão, conta do dono e espaço suspenso | `InvitePage`, `ResetPasswordPage`, `ConnectingPage`, `OwnerPage`, `Standing` |
| Página de download, galeria e página para empresas (logo e nome) | `install/scenes.tsx`, `GalleryPage.tsx`, `CompaniesLanding.tsx` |
| Título da tela remota | `apps/web/screen.html` |
| Desktop: bandeja, Dock, barra de tarefas, instalador do Windows, notch e bloco do espaço | `apps/desktop/scripts/{icons,brand-art,installer-art,contbot-art}.ts`, `windows/Notch.tsx`, `ui/bits.tsx` |
| Celular: ícone do app (iOS e Android), abertura e ícone de notificação | `apps/mobile/assets/**`, `src/brand/doug-icons.js` |
| Celular: abertura, login, erro de servidor, cartão fixado, aviso de push, assinatura e escolha de ícone | `LaunchSplash`, `AuthScaffold`, `HomeServerError`, `DougPinnedCard`, `PushAskSheet`, `LogoMark`, `DougLogo`, `Assinatura`, `AppIconPage` |
| Celular: rosto do agente principal nas listas e conversas (agora o arco-íris de feltro, como na web) | `apps/mobile/src/agent/AgentAvatar.tsx` |
| Celular: agente principal em figurinhas e na Atividade ao Vivo | `apps/mobile/src/brand/bots.ts` |
| CarPlay: imagens e textos | `apps/mobile/plugins/carplay/*` |
| Nome em textos nativos (controles do iPhone, atalho do Android, permissão de rede local) e no aviso de versão nova | `targets/live-activity`, `plugins/talk-shortcuts`, `modules/talk-entry`, `assets/locales`, `update-hero.ts` |
| Cartão de link antigo com o logo, sem nenhum uso | `apps/web/public/og.jpg` (removido) |

Já estavam certos: `favicon.svg`, `contbot.svg`, `icon-512.png`, ícone da Apple, `manifest.webmanifest`, logo dos e-mails e página de servidor fora do ar.

## Ainda com o logo antigo

| Onde | Por que ficou |
|---|---|
| `apps/web/public/landing/*.webp` (12 capturas do produto) | Mostram o app antigo inteiro. Só aparecem na página para empresas, que o servidor libera com `landingPage`. Precisam ser refeitas com o app atual. |
| Extensão do Chrome (`apps/extension`: ícones, nome e selo na página) | Fora do escopo pedido (web, desktop e mobile). |
| Logo do instalador no terminal (`packages/setup/src/term.ts`) | Fora das três telas; um teste o prende ao desenho original. |

## Mantido de propósito

| O quê | Por quê |
|---|---|
| Mascotes de feltro e fundo verde do instalador do Mac | Visual próprio do ContBot; o instalador do Mac mostra os mascotes e o nome certo. |
| Pacotes `@dougbot/*`, nomes `Doug*` em código, rotas, chaves, cache `dougbot-assets-v1`, `dougbot.app` | Internos; trocar quebraria atualização, login ou dados guardados. |
| `DougBot` nos arquivos de tradução | O nome é trocado na saída por `brandTree`/`brandText`. |
| `dougbot-avatar.js`, `bot-still.ts` | Desenhos do projeto de origem. Os apps de web, desktop e celular não mostram mais a cabeça antiga a partir deles. |
| Links `github.com/DougBotAPP`, "Baseado em…", licença | Atribuição legal e endereço do projeto de origem. |
| Cartão "DougBot" em importar dados e `brands/agenteschat.svg` | Nomeiam o outro produto, de onde os dados vêm. |
| `email/{logo,mark,avatar}*.png` e `doug-*-1.png` | Imagens de e-mails já enviados; não são usadas em novos. |
