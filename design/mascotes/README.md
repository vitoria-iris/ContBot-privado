# Mascotes de feltro

Catálogo das formas que um agente pode ter. O registro que o sistema lê é `packages/tokens/src/look.ts` (`MASCOT_SHAPES`, `MASCOT_NAMES`, `MASCOT_DEFAULT_COLORS`). Cada forma tem, nesta pasta e em `apps/web/public/mascotes/{id}/`:

- `{id}.png`: o render 1024 na cor padrão.
- `{id}-mini.png`: 256 px, para os tamanhos abaixo de 32 px.
- `{id}-textura.png`: o feltro cinza, usado para tingir qualquer cor do seletor.
- `{id}-detalhes.png`: os olhos da arte entregue (brancos no Pentágono, pretos nas demais).
- `{id}-olhos-pretos.png` e `{id}-olhos-brancos.png`: os olhos que os apps põem por cima do feltro tingido.

Só em `apps/web/public/mascotes/{id}/` ficam as cópias em WebP que o app web desenha (`-192.webp` até 48 px e `-384.webp` até 128 px; acima disso vale o PNG de 1024). `bun scripts/mascot-small.ts` as refaz a partir dos PNGs: rode-o ao trocar qualquer um deles (um teste acusa a cópia velha). `bun scripts/mascot-eyes.ts` já o roda no fim.

A cor dos olhos vem da cor do mascote, nunca da forma (`mascotEyes`, pela luminância): feltro claro, olhos pretos; feltro escuro, olhos brancos. No Arco-íris vale a cor do corpo. `bun scripts/mascot-eyes.ts` gera os dois arquivos a partir das camadas entregues (os olhos brancos do Pentágono e os pretos da Nuvem) e, quando os olhos do render não são os que a cor padrão pede (Nuvem e Torre, brancos), refaz `{id}.png` e `{id}-mini.png`. Rode-o ao acrescentar uma forma ou mudar uma cor padrão.

O Arco-íris é a exceção: quatro texturas (`-textura-1` a `-textura-4`), os três arcos nas cores próprias e o corpo na cor do agente.

## Formas

| id | nome | cor padrão |
| --- | --- | --- |
| `arco-iris` | Arco-íris | `#8c8dee` |
| `nuvem` | Nuvem | `#7b49d6` |
| `gota` | Gota | `#f33b7c` |
| `triangulo` | Triângulo | `#fab21d` |
| `hexagono` | Hexágono | `#0ca49c` |
| `quadrado` | Quadrado | `#2d7ae6` |
| `pentagono` | Pentágono | `#3d4c5c` |
| `circulo` | Círculo | `#ff7a3d` |
| `losango` | Losango | `#22c55e` |
| `estrela` | Estrela | `#0ea5e9` |
| `torre` | Torre | `#744dc7` |
| `cadeado` | Cadeado | `#13b1a2` |

A paleta do seletor continua com as nove cores de `MASCOT_PALETTE`. Quem não escolheu forma continua nas seis de `DEFAULT_MASCOT_SHAPES`; o braço direito continua o Arco-íris. Torre e Cadeado só entram quando alguém escolhe ou sorteia.

## Torre e Cadeado

Os 16 PNGs entregues ficam em `torre/origem/` e `cadeado/origem/`: neutro e a cor da forma (`violeta`, `turquesa`), em 1024, 512, 64 e 48, com fundo transparente. O render `{id}.png` é o 1024 colorido, sem alteração.

O pacote não trazia as camadas que o componente usa para tingir. Elas foram derivadas da própria arte, sem redesenhar:

- Os olhos são os pixels que não mudam entre o neutro e a cor, mais a borda escura em volta (o feltro não desce abaixo de cerca de 145). Vão para `{id}-detalhes.png`, copiados do render colorido.
- A textura é o neutro, com o lugar dos olhos preenchido pelo cinza do feltro ao lado, para o tingimento não pintar o olho. O cinza mediano do corpo (175 na Torre, 183 no Cadeado) foi levantado até 221, a mediana da textura da Nuvem, somando 46 e 38. Sem isso o feltro tingido sairia mais escuro que o das outras formas. A sombra e o relevo da arte ficam; só o nível do cinza muda.
- O mini é o render 1024 reduzido a 256 por média de 4×4, com alfa pré-multiplicado.

A cor padrão é a mediana do feltro no render colorido: Torre `#744dc7`, Cadeado `#13b1a2`. Nenhuma coincide com as dez cores padrão anteriores.

## Abertura do desktop

A abertura (`apps/desktop/src/cover/mascots.ts`) continua com as dez formas de antes. A fileira diária foi medida para dez; com doze, numa janela perto de 800 px, o espaço entre elas cai abaixo do que o teste da abertura exige, e a composição da marca está feita em volta de nove mais o Arco-íris. Incluir Torre e Cadeado nessa abertura pede um redesenho da fileira, que não faz parte desta entrega. Os estados (trabalhando, dormindo) também não: o rosto é o da arte entregue.
