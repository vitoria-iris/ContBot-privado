# Política de segurança

<p><b>Português</b> · <a href="#security-policy">English</a></p>

O ContoBot guarda as chaves de IA e as credenciais de conexão de um escritório, e os agentes agem com permissões
reais. Levamos os relatos a sério e agradecemos a divulgação responsável.

## Como relatar uma vulnerabilidade

**Não abra uma issue pública.** Em vez disso:

1. Escreva para [contato@contobot.com.br](mailto:contato@contobot.com.br), com "Segurança" no assunto.
2. Se a aba **Security** deste repositório mostrar **Report a vulnerability**, você também pode usar esse relato
   privado do GitHub.

Responderemos em até 72 horas. Inclua os passos para reproduzir, a versão (o commit instalado ou o campo `version` de
`/api/health`) e como o ContoBot está instalado (servidor próprio, implantação pela equipe ou app de Mac).

## Escopo

Este repositório (o servidor, o app web, o runner e os apps de celular e de computador) e as instalações do ContoBot.
O mais importante: qualquer coisa que atravesse a fronteira de um workspace, passe por cima do cargo de uma pessoa, dos
acessos de um agente ou de uma aprovação, ou exponha uma chave guardada. Um comando que só faz o agente usar mal o
acesso que recebeu é um limite conhecido dos agentes; relate quando os nossos padrões facilitarem isso mais do que
deveriam.

Nos servidores que cada escritório instala, falhas em software de terceiros (Postgres, Docker, o seu proxy reverso, um
provedor de IA) vão para esses projetos, mas se a nossa configuração padrão torna uma delas insegura, isso é nosso e
queremos saber. O ContoBot atualiza o servidor sozinho pela `main`; quem desligou a atualização automática precisa
atualizar à mão ([SELF_HOSTING.md](SELF_HOSTING.md), "Upgrades").

O ContoBot é um fork do [DougBot](https://github.com/DougBotAPP/dougbot). Uma falha que venha do código do projeto
original também pode ser relatada a ele; avise-nos igualmente, para corrigirmos a nossa cópia.

---

## Security policy

ContoBot keeps an accounting office's AI keys and connector credentials, and its agents act with real permissions. We
take reports seriously and appreciate coordinated disclosure.

### Reporting a vulnerability

**Please do not open a public issue.** Instead:

1. Email [contato@contobot.com.br](mailto:contato@contobot.com.br) with "Security" in the subject.
2. If this repository's **Security** tab shows **Report a vulnerability**, you may use GitHub's private report too.

You'll get a reply within 72 hours. Please include reproduction steps, the version (the installed commit, or `version`
from `/api/health`) and how ContoBot is installed (your own server, a team deployment or the Mac app).

### Scope

This repository (the server, the web app, the runner, and the phone and desktop apps) and ContoBot installations. Most
wanted: anything that crosses a workspace's boundary, gets past a person's role, an agent's access or an approval, or
exposes a stored key. A prompt that only makes an agent misuse access it was given is a known limit of agents; report
it when our defaults make it easier than they should.

Issues in third-party software (Postgres, Docker, your reverse proxy, an AI provider) go to those projects, but if our
default configuration makes one unsafe, that's ours and we want to know. ContoBot servers update themselves from
`main`; if you turned automatic updates off, update by hand ([SELF_HOSTING.md](SELF_HOSTING.md), Upgrades).

ContoBot is a fork of [DougBot](https://github.com/DougBotAPP/dougbot). A flaw that comes from the original project's
code can also be reported there; tell us as well, so we can fix our copy.
