#!/usr/bin/env bash
# Prepara uma worktree nova do ContBot (o T3 Code cria uma a cada conversa).
# 1. Copia da pasta principal os arquivos locais que não vão para o Git (.env).
# 2. Instala as dependências com o Bun.
# Uso: bash ~/t3code/ContBot/scripts/worktree-setup.sh [pasta-da-worktree]
set -euo pipefail

export PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

worktree="$(git -C "${1:-$PWD}" rev-parse --show-toplevel)"
common_dir="$(git -C "$worktree" rev-parse --path-format=absolute --git-common-dir)"
main="$(dirname "$common_dir")"

if [ "$worktree" = "$main" ]; then
  echo "Esta é a pasta principal do ContBot; nada a fazer."
  exit 0
fi

cd "$worktree"
echo "Preparando a worktree: $worktree"
echo "Copiando arquivos locais de: $main"

for f in "$main"/.env "$main"/.env.*; do
  [ -f "$f" ] || continue
  name="$(basename "$f")"
  [ "$name" = ".env.example" ] && continue
  if [ -e "$worktree/$name" ]; then
    echo "  $name já existe, mantido."
  else
    cp "$f" "$worktree/$name"
    echo "  $name copiado."
  fi
done

if ! command -v bun >/dev/null 2>&1; then
  echo "Bun não encontrado. Instale em https://bun.sh e depois rode: bun install" >&2
  exit 1
fi

echo "Instalando dependências (bun install)..."
bun install

echo "Worktree pronta."
