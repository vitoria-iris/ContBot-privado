# Revisão da Wiki e da documentação do ContoBot

Feita em 2026-12-24, a partir da `main` em `e1be7ef300`, e atualizada no mesmo dia com as decisões da Vitória.

## Fonte usada e bloqueio

- **Revisado:** as páginas de ajuda que o ContoBot mostra em `/docs` (`packages/i18n/src/help`, 13 páginas em 14 idiomas, mais a página "Código aberto" de `apps/web/src/docs/doug-docs.ts`) e a seção do app de computador no `SELF_HOSTING.md`. A leitura foi feita em português e inglês. Nos outros idiomas, só as trocas mecânicas e os links.
- **Não revisado: a Wiki da organização, dentro do app.** As páginas que a equipe escreve ficam no banco do ContoBot, e esta revisão não teve um acesso autorizado a elas (conta, token ou exportação). Nada delas foi lido nem alterado.
- **Não revisado a fundo:** o restante do `SELF_HOSTING.md` e o conteúdo técnico de cada página (limites, telas, botões), além do citado abaixo.

## Corrigido em todas as páginas

| O que havia | Como ficou | Base |
|---|---|---|
| "Doug" como nome do braço direito, "DougBot" e "DougBot Cloud" no texto | ContoBot | `right-hand.ts` (`name: "ContoBot"`); as páginas passam pela mesma troca de nome dos apps (`brandText`) |

## Por página

"Nada a corrigir" quer dizer: sem nome antigo fora de comandos e identificadores, e sem link interno quebrado. Não quer dizer que cada frase foi conferida no app.

| Página (`/docs/…`) | Encontrado e corrigido (base) | Pendente ou para decidir |
|---|---|---|
| `import` | Nada a corrigir. | |
| `wiki` | Nada a corrigir. | |
| `memory` | Nada a corrigir. | |
| `approvals` | "O Doug, seu braço direito" agora sai como ContoBot. | |
| `who-answers` | Nada a corrigir. | |
| `apps-de-ia` | Nada a corrigir. | Os comandos usam `doug` e `dougbot://…`. São os nomes que o código usa hoje (`app-clients.ts`, `mcp-sessions.ts`), então ficaram. |
| `integration-apps` | Nada a corrigir. | |
| `computers` | A frase sobre o ContoBot Cloud saiu do resumo, e a do computador partilhado agora fala em "servidores diferentes". | Cita `.agentes` como a pasta do banco num computador que roda o ContoBot. O app de computador usa `contobot`; um servidor instalado pelo terminal ainda usa `.agentes`. Falta decidir como dizer os dois. |
| `ai-plans` | Nada a corrigir. | |
| `jev` | Link da política do OpenRouter em chinês dava 404, porque o ponto final entrava no endereço. | `console.typesafe.ai` respondeu 403 ao teste automático. Não dá para dizer que está quebrado. |
| `install-on-a-server` | Reescrita nos 14 idiomas: instalar é clonar o repositório e rodar `deploy/update/doug-update.sh install`, como no README. E-mail da implantação: `contato@contobot.com.br`. Estatísticas: desligadas por padrão, e vão ao ContoBot quando ligadas. | Os textos em 12 idiomas não tiveram revisão de falante nativo. |
| `run-on-your-computer` | Pastas e nomes (`contobot`, `ContoBot erased`, `.contobot-runner`, `app.contobot.desktop`, `ContoBot.app`, `CONTOBOT_SECRET`). O passo "mudar para um servidor" segue o caminho do README. Saiu a menção à Cloud. | `DougBot.plist` ficou: o código só o conhece como item antigo a remover. |
| `workspace-computer` | Ganhou o aviso de que é o computador da Nuvem ContoBot, ainda não disponível. | |
| `open-source` | Nada a corrigir: a atribuição ao projeto original é obrigatória. | |

No `SELF_HOSTING.md`, a seção "From the desktop app" recebeu as mesmas pastas e nomes, além de `/opt/ContoBot` e do nome do arquivo de backup (`contobot-<data>.tar.gz`). O início rápido, o roteiro para agentes, a instalação manual, a atualização manual e a compilação do código-fonte agora partem do repositório do ContoBot. Outras partes do guia ainda falam do "setup" do projeto original, e o topo do guia avisa que ele não instala o ContoBot. Falta conferir a frase que diz que o app oferece **Use it** para um servidor instalado pelo terminal (`~/.agentes`), já que o app agora olha a pasta `~/contobot`.

## Links

252 links internos conferidos em todos os idiomas na primeira passagem, sem nenhum quebrado. Os links externos responderam 200, salvo os dois casos da linha `jev`. Os endereços novos do ContoBot **ainda não respondem**: veja a lista abaixo.

## Decisões da Vitória (24/12/2026) e o que foi feito

1. **Instalação:** pelo caminho do README. Saiu o comando `curl … dougbot.app/install` das páginas de ajuda, do `SELF_HOSTING.md`, da página de apresentação (`CompaniesLanding.tsx`) e do guia de convidados (`docs/self-host-convidados.md`, agora um atalho para o README). O `.github/README.md` deixou de dizer que não há imagem publicada.
2. **Estatísticas de uso:** `TELEMETRY_URL` passou a ser `https://painel.contobot.com.br/v1/report`. Continua desligado por padrão. Os textos legais e o guia dizem que vai ao ContoBot.
3. **Links de ajuda e download:** `BRAND_SITE` passou a ser `https://app.contobot.com.br`. O app de computador agora só aceita baixar atualização desse endereço.
4. **Nuvem:** não há nuvem hoje (`app.contobot.com.br` não resolve e o README diz "em breve"). A documentação passou a dizer "em breve".

A decisão está registrada em [`docs/adr/doug-0223-contobot-addresses.md`](../adr/doug-0223-contobot-addresses.md).

## O que precisa ser criado ou publicado

| Endereço | O que precisa ter | Enquanto não existir |
|---|---|---|
| `app.contobot.com.br` (DNS e HTTPS) | Um servidor ContoBot com `PUBLIC_URL=https://app.contobot.com.br`, servindo `/docs` e `/docs/<página>` (ajuda), `/download`, `/api/desktop/latest` e `/api/desktop/download/…` (atualização do app), `/privacy`, `/terms`, `/privacidade`, `/termos` (lojas; pedem os dados da empresa em `LEGAL_*`) e `/api/app/connectors/oauth/callback`. **Definir `DESKTOP_RELEASES_REPO=vitoria-iris/ContoBot` e `DESKTOP_DOWNLOADS_REPO=off`:** o padrão do código é o repositório do DougBot, e `/download` ofereceria o app deles. Publicar ali as versões do app com a tag `desktop-v<versão>`. | Links de ajuda e de download dos apps não abrem, e o app de computador não acha atualização. |
| `painel.contobot.com.br` (DNS e HTTPS) | Um serviço que receba `POST /v1/report` com o relatório em JSON (campos em `SELF_HOSTING.md`, "Optional services and what they receive") e responda 2xx. Esse serviço **não está neste repositório**: precisa ser criado. | Relatórios ligados são tentados e descartados. |
| Caixa `contato@contobot.com.br` | Receber pedidos de implantação, suporte, denúncias e assuntos jurídicos. O domínio já tem e-mail configurado (Google); confirmar que a caixa existe. | Mensagens se perdem. |
| `contobot.com.br` | Já está no ar. Aparece como site nas fichas das lojas. | |
| Repositório `github.com/vitoria-iris/ContoBot` e imagem `ghcr.io/vitoria-iris/contobot:latest` | Continuar **públicos** (hoje são). | A instalação do guia falha. |
| Nuvem ContoBot | Quando lançar: cadastro em `app.contobot.com.br`, e trocar "em breve" nas páginas e no README. | Já está como "em breve". |

## Ainda aponta para o DougBot (precisa de decisão)

Não são links de ajuda, instalação, estatísticas nem nuvem. Trocar exige o ContoBot ter o serviço próprio.

- Serviços intermediários em `dougbot.app`: login com Google, carteira, conectores (Composio), Jev, Marketplace, notificações do celular, aviso de versão nova do servidor e envio de sugestões.
- Imagens opcionais `ghcr.io/dougbotapp/*` (backup, fala, WhatsApp, reuniões).
- App de celular: o servidor padrão é `dougbot.app` (`apps/mobile/app.config.ts`, `eas.json`), e as fichas das lojas ainda dizem "Já tenho conta no dougbot.app". O link da App Store na página de apresentação é o do app do DougBot.
- O instalador do projeto original (`install.sh`, `packages/setup`, `/install`), que o código ainda serve.
- O e-mail de coautoria `noreply@dougbot.app`.

## Ainda falta

- **Wiki da organização, dentro do app:** para revisá-la, exportar as páginas ou autorizar o acesso (conta ou token), com as mudanças propostas antes de qualquer edição.
- O `CLAUDE.md` diz que o escopo dos pacotes é `@dougbot/*`; hoje é `@contobot/*`.
