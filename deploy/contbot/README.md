# ContBot on a server, built from this repository

The app is built on the server from the ContBot repository and updated only when the installation's owner presses the
update button in the app (docs/adr/doug-0173-contbot-update-from-main.md). Don't use the upstream's one-line
installer or its `docker-compose.yml`: both install DougBot's published image.

You need a Linux server with Docker Engine and the Compose plugin, Git, Python 3, and a GitHub sign-in that can read
the repository (`gh auth login`, then `gh auth setup-git`). Run everything as a user in the `docker` group, not root.

## Install

```sh
mkdir -p ~/contbot && cd ~/contbot
# From a checkout of the repository:
cp /path/to/checkout/deploy/contbot/docker-compose.yml /path/to/checkout/deploy/contbot/contbot-update.sh .
(umask 077 && cat > .env <<EOF
CONTBOT_SECRET=$(openssl rand -base64 48)
POSTGRES_PASSWORD=$(openssl rand -hex 24)
PUBLIC_URL=http://100.x.y.z:3100
BIND_ADDRESS=100.x.y.z
HOST_PORT=3100
EOF
)
sh contbot-update.sh build main    # builds the image (the first build takes a while)
sh contbot-update.sh start         # docker compose up -d
sh contbot-update.sh install       # the update button's timer, and the app after a restart
```

`BIND_ADDRESS` is the one address of the machine the app answers on (here its Tailscale address); without it, only the
machine itself reaches it. `PUBLIC_URL` is exactly the address people open. Keep a copy of `.env` somewhere safe:
`CONTBOT_SECRET` opens every key stored in the database, and a lost one can't be recovered. After a restart with nobody
signed in, the user units run only with lingering on (`sudo loginctl enable-linger <user>`).

The first person to sign up becomes the installation's owner. To keep that for one person, add the SHA-256 of a random
token as `OWNER_CLAIM_SHA256` to `.env` before the first start and send them `<PUBLIC_URL>/owner#claim=<token>`
(SELF_HOSTING.md, Sign-up).

## Updating

The app's owner sees an arrow at the foot of the sidebar when main has something newer: it lists what changed and
**Update now**. The updater then builds that commit, backs the database up into `backups/`, waits for the agents to
reach a stopping point, swaps the app and goes back to the version before if the new one isn't healthy in 5 minutes.
Its log is `update.log`. From the terminal: `sh contbot-update.sh check` reads main now, `sh contbot-update.sh now`
updates without the button.

## Turning things on later

- WhatsApp: in `.env`, `COMPOSE_PROFILES=whatsapp`, `WHATSAPP_GATEWAY_URL=http://whatsapp:8080` and
  `WHATSAPP_HOOK_URL=http://dougbot:3000`, then `docker compose up -d`.
- The meeting bot: add `meetings` to `COMPOSE_PROFILES` and `MEETING_BRIDGE_URL=http://meeting-egress:8090`.
- Both profiles together: `COMPOSE_PROFILES=whatsapp,meetings`.
- The usage report or the upstream's version notice: `TELEMETRY=on`, `SERVER_UPDATE_CHECK=on`.
