# Revisão da Wiki e da documentação do ContoBot

Feita em 2026-12-24 sobre a `main` em `e1be7ef300`.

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
| `computers` | Nada corrigido. | Cita `.agentes` como a pasta do banco num computador que roda o ContoBot. O app de computador usa `contobot`; um servidor instalado pelo terminal ainda usa `.agentes`. Falta decidir como dizer os dois. Cita "ContoBot Cloud" (decisão 4). |
| `ai-plans` | Nada a corrigir. | |
| `jev` | Link da política do OpenRouter em chinês dava 404, porque o ponto final entrava no endereço. | `console.typesafe.ai` respondeu 403 ao teste automático. Não dá para dizer que está quebrado. |
| `install-on-a-server` | E-mail da implantação: `dev@dougbot.app` virou `contato@contobot.com.br` (`.github/README.md`, `SUPPORT.md`). | Decisões 1 e 2. |
| `run-on-your-computer` | Pasta de dados `.agentes` virou `contobot`; `DougBot erased` virou `ContoBot erased`; `.dougbot-runner` virou `.contobot-runner`; `app.dougbot.desktop` virou `app.contobot.desktop`; `DougBot.app` virou `ContoBot.app`; o segredo a copiar é `CONTOBOT_SECRET` (`paths.ts`, `server-folder.ts`, `electron-builder.yml`). | `DougBot.plist` ficou: o código só o conhece como item antigo a remover. O passo "mudar para um servidor" ainda usa o instalador do DougBot (decisão 1). |
| `workspace-computer` | Nada a corrigir. | A página é da Cloud (decisão 4). |
| `open-source` | Nada a corrigir: a atribuição ao projeto original é obrigatória. | |

No `SELF_HOSTING.md`, a seção "From the desktop app" recebeu as mesmas pastas e nomes, além de `/opt/ContoBot` e do nome do arquivo de backup (`contobot-<data>.tar.gz`). Os trechos sobre um servidor instalado pelo terminal continuam com `~/.agentes`. Falta conferir a frase que diz que o app oferece **Use it** para um servidor desses, já que o app agora olha a pasta `~/contobot`.

## Links

252 links internos conferidos em todos os idiomas, sem nenhum quebrado. Os links externos responderam 200, salvo os dois casos da linha `jev`.

## Decisões da Vitória

1. **Instalação (a mais séria).** `install-on-a-server`, o passo de mudança em `run-on-your-computer` e o `SELF_HOSTING.md` mandam rodar `curl … dougbot.app/install` e usar a imagem `ghcr.io/dougbotapp/dougbot`. O `.github/README.md` avisa que esse comando instala o DougBot, não o ContoBot. Sugestão: trocar pelo caminho do README (clonar o repositório). Não foi feito porque é reescrever o guia, e testes e telas do app repetem o mesmo comando.
2. **Estatísticas de uso.** A página diz que o servidor manda as estatísticas "ao ContoBot". O padrão do código (`TELEMETRY_URL`) é `painel.dougbot.app`, o projeto original, como o `SELF_HOSTING.md` já diz. Sugestão: corrigir o texto ou mudar o destino. É uma escolha de privacidade.
3. **Endereço da ajuda.** Os links de ajuda e download dos apps levam a `dougbot.app`, o site do projeto original (`BRAND_SITE`). O `SYNC-DOUG.md` dá `time.zimcontent.com` como o nosso, mas hoje ele redireciona para `dougbot.app`. `app.contobot.com.br`, que o app de computador usa, não resolveu no DNS neste teste.
4. **Cloud.** As páginas falam em "ContoBot Cloud (só por convite)". O README diz "Nuvem ContoBot (em breve)". Qual vale?
5. **Wiki da organização.** Para revisá-la: exportar as páginas, ou autorizar o acesso (conta ou token) para uma leitura, com as mudanças propostas antes de qualquer edição.

## Fora da Wiki, visto de passagem

- `apps/web/src/components/install/guide.tsx` ainda usa `/Applications/DougBot.app`, e `CompaniesLanding.tsx` usa `dev@dougbot.app`. São telas do app, não mudadas aqui.
- O `CLAUDE.md` diz que o escopo dos pacotes é `@dougbot/*`; hoje é `@contobot/*`.
