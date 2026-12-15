<p align="center">
  <img src="../apps/web/public/icon-512.png" alt="Símbolo do ContoBot, um arco-íris com olhos" width="112">
</p>

<h1 align="center">ContoBot</h1>

<p align="center"><b>O time de agentes de IA para escritórios contábeis.</b></p>

<p align="center">
  <a href="#planos">Planos</a> ·
  <a href="#instalar-no-seu-servidor">Instalar</a> ·
  <a href="#atualizações">Atualizações</a> ·
  <a href="#desenvolvimento">Desenvolvimento</a> ·
  <a href="mailto:contato@contobot.com.br">contato@contobot.com.br</a>
</p>

O ContoBot é um espaço de trabalho onde a equipe do escritório e os agentes de IA trabalham juntos. Cada agente tem um
papel, um responsável e um limite de gasto, trabalha à vista de todos e pede aprovação antes de ações sensíveis.

Ele atende o contábil e o fiscal, e também o comercial, o marketing e a conversa interna da equipe. Tudo é
customizável, e cada pessoa pode ter os seus agentes pessoais.

![Simulação do ContoBot: agentes organizados em QGs e um pedido de aprovação na conversa](../docs/images/contobot-simulacao.png)

<sub>Simulação usada no site, com dados fictícios. Os QGs e agentes da imagem são um exemplo de organização.</sub>

## O que ele faz

- **QGs:** pastas que organizam agentes e canais por área, como Fiscal, Contábil, Pessoal, Comercial e Marketing. Todos
  veem a mesma árvore, e só donos e administradores a mudam.
- **Aprovações:** o que é sensível vira um pedido de Sim ou Não na conversa.
- **A IA que você já paga:** entre com o seu plano do Claude ou do ChatGPT, ou use uma chave de API (Claude, OpenAI,
  Gemini, DeepSeek, Kimi, OpenRouter e outras).
- **Computador para os agentes:** eles usam navegador, arquivos e código num computador que você conecta, seja um
  servidor ou o seu Mac.
- **Rotinas e tarefas:** trabalhos que rodam no horário ou quando algo acontece, com tarefas, arquivos e revisões no
  mesmo lugar.
- **Conexões:** WhatsApp, Gmail, Google Drive e outros apps, além de servidores MCP. Cada agente recebe só o acesso que
  você der.
- **Mascotes:** cada agente tem forma e cor próprias.

<p align="center">
  <img src="../apps/web/public/mascotes/arco-iris/arco-iris-mini.png" alt="Mascote arco-íris" width="72">
  <img src="../apps/web/public/mascotes/triangulo/triangulo-mini.png" alt="Mascote triângulo" width="72">
  <img src="../apps/web/public/mascotes/hexagono/hexagono-mini.png" alt="Mascote hexágono" width="72">
  <img src="../apps/web/public/mascotes/quadrado/quadrado-mini.png" alt="Mascote quadrado" width="72">
  <img src="../apps/web/public/mascotes/gota/gota-mini.png" alt="Mascote gota" width="72">
  <img src="../apps/web/public/mascotes/pentagono/pentagono-mini.png" alt="Mascote pentágono" width="72">
  <img src="../apps/web/public/mascotes/nuvem/nuvem-mini.png" alt="Mascote nuvem" width="72">
</p>

## Planos

| Opção | Preço | Como funciona |
| --- | --- | --- |
| **No seu servidor** | Grátis | Você instala e cuida do servidor |
| **Implantação pela equipe** | Sob consulta | Instalamos no seu servidor, a partir de 5 dias úteis, conforme o projeto |
| **Nuvem ContoBot** (em breve) | R$ 99,00 para 1 usuário | Sem servidor para cuidar |

Agentes prontos (R$ 39,00) e skills (R$ 59,00) são vendidos à parte. A assinatura de IA é a do próprio cliente.

Para contratar ou tirar dúvidas: [contato@contobot.com.br](mailto:contato@contobot.com.br).

## Onde usar

| Plataforma | Situação |
| --- | --- |
| Navegador | Disponível, no endereço do seu servidor |
| Mac (Apple Silicon) | Disponível, gerado a partir deste repositório |
| Windows e Linux | Em breve |
| iPhone e Android | Código em [`apps/mobile`](../apps/mobile), ainda sem link de loja |

## Instalar no seu servidor

Você precisa de um servidor Linux de 64 bits com Git e Docker. O ContoBot não publica uma imagem pronta: ela é montada
no próprio servidor, a partir deste repositório.

> [!IMPORTANT]
> Não use o comando `curl … dougbot.app/install`. Ele instala o DougBot, o projeto original, e não o ContoBot.

### Com Docker Compose

```sh
git clone https://github.com/vitoria-iris/ContBot-privado.git contobot
cd contobot
(umask 077 && printf 'CONTBOT_SECRET=%s\nPOSTGRES_PASSWORD=%s\nPUBLIC_URL=http://localhost:3000\n' "$(openssl rand -base64 48)" "$(openssl rand -hex 24)" > .env)
```

O último comando cria o `.env` com o segredo e a senha do banco já gerados. Troque `PUBLIC_URL` pelo endereço exato que
as pessoas vão abrir.

Depois, monte e ligue:

```sh
sudo sh deploy/update/doug-update.sh install
```

Por padrão, ele atende só na própria máquina, na porta 3000. Para abrir à equipe, ponha um domínio com HTTPS ou o
Tailscale na frente, como explica o [SELF_HOSTING.md](../SELF_HOSTING.md).

### Com EasyPanel

1. Crie um Postgres com a imagem `pgvector/pgvector:0.8.7-pg18`.
2. Crie um app com este repositório, a branch `main` e o build por **Dockerfile** (não Nixpacks).
3. Aponte o domínio para a porta `3000` e monte um volume em `/data/files`.
4. Defina `PUBLIC_URL`, `DATABASE_URL`, `CONTBOT_SECRET` e `FILES_DIR=/data/files`.

### Primeiro acesso

Abra o endereço e crie a primeira conta: ela vira a dona do servidor, e as outras pessoas entram por convite. Em
seguida, conecte a sua IA em **Configurações › IA e uso**.

Guarde uma cópia do `CONTBOT_SECRET` separada do backup do banco. Sem ele, as chaves guardadas não podem ser lidas.

## Atualizações

- **Docker Compose:** o servidor confere a `main` e se atualiza todo dia às 10h (horário de Brasília). Antes, faz
  backup do banco, e volta para a versão anterior se a nova não ligar bem. Quem é dono muda a hora ou desliga em
  **Configurações › Geral › Atualização automática**, e também pode atualizar na hora pelo app.
- **Mac:** o app segue o mesmo horário e monta a versão nova a partir da `main`.
- **EasyPanel:** atualize pelo botão **Deploy** do painel.

## Desenvolvimento

Você precisa do [Bun](https://bun.sh) 1.4.4 e de um PostgreSQL 15 ou mais novo com a extensão pgvector.

```sh
bun install
cp .env.example .env   # preencha DATABASE_URL e CONTBOT_SECRET
bun run dev            # site em http://localhost:5173, servidor na porta 3000
```

| Pasta | Conteúdo |
| --- | --- |
| [`apps/web`](../apps/web) | O app no navegador |
| [`apps/server`](../apps/server) | O servidor e a API |
| [`apps/desktop`](../apps/desktop) | O app de computador |
| [`apps/mobile`](../apps/mobile) | O app de celular |
| [`packages`](../packages) | Motor dos agentes, banco, traduções e componentes |
| [`design`](../design) | Telas e marca (`contbot.pen`) e os mascotes |
| [`docs/adr`](../docs/adr) | As decisões de arquitetura |

As regras de engenharia estão no [CLAUDE.md](../CLAUDE.md). Alguns nomes internos continuam como ContBot ou DougBot
(pacotes `@dougbot/*`, `CONTBOT_SECRET`, `ContBot.app`), porque as instalações e as atualizações dependem deles.

## Licença e créditos

O ContoBot é software livre sob a licença [AGPL-3.0](../LICENSE). É um fork do
[DougBot](https://github.com/DougBotAPP/dougbot), que é baseado no [agentes.chat](https://agentes.chat), da Codari
Global, LLC. Os avisos completos estão em [NOTICE](../NOTICE) e [TRADEMARKS.md](../TRADEMARKS.md).
