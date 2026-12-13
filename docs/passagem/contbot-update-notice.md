# Passagem: contbot-update-notice

Branch criada a partir de `origin/main` em `ce230d595d` ("Desktop: number ContBot builds by their commit count on main").

## Objetivo

Deixar claro para a pessoa, no app desktop do ContBot, quando há uma versão nova e quando a atualização terminou. A atualização é a de "ContBot › Atualizar pela main do GitHub…" (`apps/desktop/electron/main/github-update.ts`), que monta o app a partir da `main` de `vitoria-iris/ContBot-privado` e o troca em `/Applications`.

1. Um aviso na barra lateral do app de que há atualização disponível.
2. Um sinal de que a montagem está em andamento (ela leva minutos e não tinha janela própria).
3. Um aviso, ao reabrir, de que o app foi atualizado (ou de que a troca não foi concluída).

## Estado atual

A main em `463f5ecec4` já inclui o botão “Atualizar ContBot”, a consulta automática ao GitHub uma vez a cada 24 horas e a janela de novidades ao reabrir. A barra consulta o resultado salvo no Mac a cada 30 minutos. Reiniciar o app não reinicia o prazo de 24 horas.

A janela mostra até cinco títulos. A seleção ignora merges antes de buscar os seis títulos mais recentes. A janela também omite títulos que começam com WIP. Se a instalação for desfeita, o app avisa que a atualização não foi concluída.

## Conferência

- Typecheck do site e Biome nos 38 arquivos verificados passaram.
- Barra lateral e laboratório passaram nos 57 testes. Os cinco testes de atualização do site, os 31 do desktop selecionados e os 14 de geometria passaram.
- Com a resposta de atualização simulada, a barra renderizada no Chrome manteve Uso à esquerda e o botão inteiro à direita. Recolhida, mostrou só o ícone. Conferido a 1280, 390 e 320 px nos temas claro e escuro.

Falta validar no Mac uma instalação real pelo menu, a notificação de montagem e a janela ao reabrir.
