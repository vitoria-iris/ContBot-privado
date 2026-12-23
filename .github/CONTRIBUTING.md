# Contribuindo com o ContoBot

<p><b>Português</b> · <a href="#english">English</a></p>

Obrigado por ajudar. Este é o repositório do ContoBot, o time de agentes de IA para escritórios contábeis. Ele é um
fork do [DougBot](https://github.com/DougBotAPP/dougbot), que é baseado no [agentes.chat](https://agentes.chat) (veja o
[NOTICE](../NOTICE)). O que entra na `main` chega aos servidores depois da imagem do dia (publicada uma vez por dia
pelo GitHub Actions); cada servidor puxa essa imagem, não monta de novo. A decisão de como o fork acompanha o DougBot está em
[docs/adr/doug-0044-dougbot-official-repo.md](../docs/adr/doug-0044-dougbot-official-repo.md).

## O caminho de um PR

1. **Faça um fork** deste repositório (botão Fork, no alto da página). Quem tem acesso de escrita pode abrir um branch
   aqui mesmo.
2. **Clone e crie um branch** a partir da `main` atual:
   ```sh
   git clone https://github.com/<seu-usuario>/ContoBot.git contobot && cd contobot
   git remote add upstream https://github.com/vitoria-iris/ContoBot.git
   git fetch upstream && git switch -c corrige-algo upstream/main
   ```
3. **Faça a mudança com testes.** As regras de engenharia estão em [CLAUDE.md](../CLAUDE.md) (vale para pessoas e para
   agentes de código): PostgreSQL é a única dependência obrigatória, toda tabela de um workspace tem `org_id`, chaves
   nunca vão para o cliente, variáveis de ambiente só em `packages/config/src/schema.ts` e migração commitada não muda.
4. **Rode as verificações** antes de abrir o PR:
   ```sh
   bun install
   bun run lint && bun run check:boundaries
   (cd packages/engine && bun run typecheck)   # só os pacotes que você mudou, um por vez
   bun test caminho/do/arquivo.test.ts         # os testes do que você mudou, um arquivo por vez
   ```
   Os testes rodam no PGlite em memória, com um provedor de modelo falso: sem `.env`, sem Docker, sem rede. A CI
   confere todos os pacotes em cada PR.
5. **Assine cada commit** se o PR vem de um fork: `git commit -s` põe a linha `Signed-off-by: Seu Nome <seu@email>`,
   que diz que você tem o direito de mandar esse código sob a licença do projeto
   ([Developer Certificate of Origin](https://developercertificate.org)), e o PR só passa na verificação DCO com ela.
   Esqueceu? `git rebase --signoff upstream/main` e `git push --force-with-lease`.
6. **Abra o PR** do seu branch para a `main` deste repositório. O título segue o
   [Conventional Commits](https://www.conventionalcommits.org) (`feat(web): …`, `fix(engine): …`, `docs: …`). Diga o
   que mudou e por quê, e como testou. Quem mantém o repositório revisa e faz o merge.

## Rodar na sua máquina

Você precisa do [Bun](https://bun.sh) (a versão do `packageManager` no `package.json`) e de um PostgreSQL 15 ou mais
novo com a extensão pgvector, só para desenvolvimento: nunca um de produção.

```sh
bun install
cp .env.example .env   # preencha DATABASE_URL e CONTOBOT_SECRET (openssl rand -base64 48)
bun run dev
```

O servidor escuta na porta 3000 e o app web em http://localhost:5173. A primeira conta criada é a dona da instância.
Mais no [CONTRIBUTING.md](../CONTRIBUTING.md) da raiz e no [SELF_HOSTING.md](../SELF_HOSTING.md) (em inglês).

## O que vai para onde

- **Serve para todo escritório** (correção, recurso, agente pronto, tradução): PR aqui.
- **Só de um escritório** (marca, um cliente, uma integração que ninguém mais usa): no fork dele, ou atrás de uma
  variável de ambiente ou de uma pasta em `clients/` (docs/adr/doug-0032-client-code.md), desligado para os outros.
- **Problema que vem do DougBot** (o código de origem): pode vir aqui também; quando fizer sentido, levamos ao projeto
  de lá.

## Licença

O ContoBot é AGPL-3.0 (veja [LICENSE](../LICENSE) e [NOTICE](../NOTICE), que diz de onde ele vem). A sua contribuição
entra sob a mesma licença, com a sua assinatura em cada commit de um fork (passo 5). O [CLA.md](../CLA.md) da raiz é
um contrato do projeto de origem e não vale para PRs daqui.

## Dúvidas e segurança

Dúvidas e ideias vão nas [issues](https://github.com/vitoria-iris/ContoBot/issues) ou para
[contato@contobot.com.br](mailto:contato@contobot.com.br). Problemas de segurança nunca vão numa issue pública: veja o
[SECURITY.md](../SECURITY.md).

---

## English

Thanks for helping. This is the ContoBot repository, the team of AI agents for accounting offices. It is a fork of
[DougBot](https://github.com/DougBotAPP/dougbot), which is based on [agentes.chat](https://agentes.chat) (see
[NOTICE](../NOTICE)). What lands on `main` reaches servers after the day's image (published once a day by GitHub
Actions); each server pulls that image instead of building. How
the fork follows DougBot is in
[docs/adr/doug-0044-dougbot-official-repo.md](../docs/adr/doug-0044-dougbot-official-repo.md).

### The path of a pull request

1. **Fork this repository** (the Fork button at the top of the page). Someone with write access can open a branch here
   instead.
2. **Clone and make a branch** from the current `main`:
   ```sh
   git clone https://github.com/<your-user>/ContoBot.git contobot && cd contobot
   git remote add upstream https://github.com/vitoria-iris/ContoBot.git
   git fetch upstream && git switch -c fix-something upstream/main
   ```
3. **Make the change, with tests.** The engineering rules are in [CLAUDE.md](../CLAUDE.md), for people and coding
   agents alike: PostgreSQL is the only required dependency, every tenant-owned table has `org_id`, keys never reach a
   client, environment variables live only in `packages/config/src/schema.ts`, and committed migrations never change.
4. **Run the checks** before you open the pull request:
   ```sh
   bun install
   bun run lint && bun run check:boundaries
   (cd packages/engine && bun run typecheck)   # only the packages you changed, one at a time
   bun test path/to/file.test.ts               # the tests of what you changed, one file at a time
   ```
   Tests run on in-memory PGlite with a fake model provider: no `.env`, no Docker, no network. CI checks every package
   on each pull request.
5. **Sign off every commit** if the pull request comes from a fork: `git commit -s` adds the line
   `Signed-off-by: Your Name <you@example.com>`, which says you have the right to send this code under the project's
   license ([Developer Certificate of Origin](https://developercertificate.org)), and the DCO check fails without it.
   Forgot? `git rebase --signoff upstream/main`, then `git push --force-with-lease`.
6. **Open the pull request** from your branch to `main` of this repository. Its title follows
   [Conventional Commits](https://www.conventionalcommits.org) (`feat(web): …`, `fix(engine): …`, `docs: …`). Say what
   changed and why, and how you tested it. The maintainers review and merge.

### Run it locally

You need [Bun](https://bun.sh) (the version in `packageManager` in `package.json`) and a PostgreSQL 15 or newer
database with the pgvector extension, of its own: never a production one.

```sh
bun install
cp .env.example .env   # set DATABASE_URL and CONTOBOT_SECRET (openssl rand -base64 48)
bun run dev
```

The server listens on port 3000 and the web app on http://localhost:5173. The first account you create owns the
instance. More in [CONTRIBUTING.md](../CONTRIBUTING.md) at the root and in [SELF_HOSTING.md](../SELF_HOSTING.md).

### What goes where

- **Good for every office** (a fix, a feature, a ready-made agent, a translation): a pull request here.
- **Only one office's** (its brand, a client, an integration nobody else uses): in its own fork, or behind an
  environment variable or a folder in `clients/` (docs/adr/doug-0032-client-code.md), off for everyone else.
- **A problem that comes from DougBot** (the code we started from): it can come here too; when it makes sense, we take
  it there.

### License

ContoBot is AGPL-3.0 (see [LICENSE](../LICENSE), and [NOTICE](../NOTICE) for where it comes from). Your contribution
comes in under the same license, with your sign-off on every commit of a fork (step 5). [CLA.md](../CLA.md) at the root
is the original project's agreement and does not apply to pull requests here.

### Questions and security

Questions and ideas go in [issues](https://github.com/vitoria-iris/ContoBot/issues) or to
[contato@contobot.com.br](mailto:contato@contobot.com.br). Security problems never go in a public issue: see
[SECURITY.md](../SECURITY.md).
