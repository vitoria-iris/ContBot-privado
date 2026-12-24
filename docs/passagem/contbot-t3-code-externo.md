# Passagem: contbot-t3-code-externo

## Objetivo

Deixar os agentes programadores do ContBot (`@junin` e agentes com cargo de programador) trabalharem no T3 Code da própria pessoa, em vez de um T3 Code isolado e invisível por agente. Um pedido feito num chat do ContBot abre uma thread que a pessoa vê, acompanha e responde no app dela. Como o app é distribuído, nada pode ficar preso a uma máquina específica: o T3 Code é indicado por um parâmetro obrigatório, sem valor padrão, e o único requisito é estar ligado e acessível.

## O que já foi feito

- Comando do runner `dougbot-runner t3 use <argumento>` (`apps/server/runner/t3-command.ts`), com o argumento obrigatório em uma de duas formas:
  - **link de pareamento** (qualquer máquina online): o link que o T3 Code gera com `t3 pair` ou "parear dispositivo" (`https://host/pair#token=…`, ou o endereço com `--code`). O código é trocado na hora pelo token de acesso (`pairWithT3`), que fica guardado no `config.json` do runner (modo 600). Pela internet só `https`. `http` só no próprio computador, em rede privada ou Tailscale (`t3UrlRefusal`). O token vale 30 dias e o runner nunca pareia de novo sozinho.
  - **pasta de dados** (mesma máquina): o runner lê o endereço em `<pasta>/userdata/server-runtime.json` (só loopback) e pareia sozinho com `t3 auth pairing create --base-dir … --label "ContoBot agents"`.
  - `t3 status [--json]` e `t3 off`. A mudança vale sem reiniciar o runner, que lê a configuração a cada pedido.
- `T3CodeManager` (`apps/server/runner/t3-code.ts`): modo externo, sem iniciar processo e sem espelhar contas de IA. Responde com `external: true` (e `remote: true` para link) no `t3.status`. Erros claros (`tool_missing`): "abra o T3 Code", "pareie de novo".
- Config `t3Code` (`apps/server/runner/config.ts`), `config.set`/`config.get` com `t3CodeDir`/`t3CodeUrl` (`packages/adapters/src/runner-control.ts`), daemon ligado (`apps/server/runner/daemon.ts`). Recusado em modo sistema.
- Playbook do agente e auditoria (`packages/engine/src/t3-code/playbook.ts`, `tools.ts`).
- ADR `docs/adr/doug-0137-junin-t3-code-orchestrator.md` (adendo 2026-12-13) e linha no mapa do `CLAUDE.md`.
- Testado de ponta a ponta contra um T3 Code real (0.1.16), num servidor descartável, nos dois modos: `t3 use`, `t3 status`, `t3_environment_read` e `t3_project_list` funcionaram. As sessões aparecem no T3 Code como `dougbot-runner`.

## O que falta fazer, em ordem

1. Rodar o typecheck do servidor (`cd apps/server && bun run typecheck`) no último commit. Passou na versão do primeiro commit, mas não foi rodado depois do modo por link. Também `packages/engine` e `packages/adapters`.
2. Rodar `bun run ci:local` ou a suíte completa na VPS.
3. Abrir o PR para a `main` (a dona do projeto faz o merge).
4. (Próximo passo, fora deste PR) uma tela no app desktop ou web para colar o link de pareamento. Hoje só existe pela linha de comando; o `config.set` já aceita `t3CodeDir`, mas o link precisa de uma troca assíncrona (um campo novo ou uma operação de controle própria).

## Testes

- **Passaram:** `apps/server/test/runner/t3-code.test.ts` (16, incluindo 7 novos dos dois modos), `apps/server/test/runner/config.test.ts`, `packages/engine/test/t3-code.test.ts`, `bun run lint` (repositório inteiro: só avisos já existentes), `bun run check:boundaries`, typecheck de `apps/server` na versão do primeiro commit (`fedc67f0a7`) e de `packages/adapters` com o modo por pasta.
- **Falharam:** `apps/server/test/runner/control.test.ts`, o teste "reconnect from the app: the socket is dropped and dialed again at once, with a fresh hello". Falha igual no `origin/main` sem estas mudanças, então já existia antes. Outro, de auto-update, falhou uma vez só com a máquina carregada e passou ao repetir.
- **Não rodados:** typecheck de `apps/server` e `packages/engine` no último commit, a suíte completa e `bun run ci:local`.

## Decisões que ainda dependem de você

- Se o PR sai só com a linha de comando ou se já inclui a tela para colar o link (o item 4).
- O token do link dura 30 dias (definido pelo T3 Code). Ao vencer, o agente avisa e a pessoa pareia de novo. Se preferir renovação automática, seria preciso outro mecanismo do T3 Code (por exemplo um token de sessão mais longo via `t3 auth session issue`).
- Se o modo por pasta (mesma máquina) continua, ou se fica só o modo por link para simplificar.
