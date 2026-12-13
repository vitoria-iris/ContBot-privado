# Especificação de Motion v2 · Mascotes Contbot (Pelúcia 3D em PNG)

**Versão:** 2.2 (10 formas oficiais · Aprovada pela Vitória com Opção A nas 4 decisões)  
**Autor:** Contbot · Animador  
**Revisão e aprovação:** Contbot · Diretor de Arte (validada por CONTO / Vitória)  
**Bases de referência:** `especificacao-motion-v1.md` (preservada intacta), `guia-mascote.md`, `briefing-04-revisao-fase2-pelucia.md` e pacote oficial em `/data/OpenBot/Shared/Contbot/Design/refinamentos/mascotes/` (63 PNGs: 10 formas oficiais com detalhes por estado)

---

## 1. Resumo e Arquitetura de Camadas (Fidelidade 1:1 aos PNGs 3D)

A v2 mantém 100% da fidelidade visual aos **10 mascotes aprovados em pelúcia 3D** (`arco-iris`, `nuvem`, `gota`, `triangulo`, `hexagono`, `quadrado`, `pentagono`, `circulo`, `losango`, `estrela`), usando exclusivamente os **63 PNGs oficiais** (sem estilo vetorial chapado e sem simulação de pelúcia por shader).

### Estrutura de arquivos por forma (`refinamentos/mascotes/{forma}/`)
- `{forma}.png` (`1024×1024`, RGBA): render final colorido de referência.
- `{forma}-textura.png` (`1024×1024`, RGBA): corpo em pelúcia 3D neutro calibrado em `~#D9D9D9` para **`mix-blend-mode: multiply` puro** (no `arco-iris`, 4 camadas alinhadas: `arco-iris-textura-1.png` a `arco-iris-textura-4.png`, de cima para baixo).
- `{forma}-detalhes.png` (`1024×1024`, RGBA): olhos 3D em continhas brilhantes com reflexo para **Parado** e **Precisa de você** (e as **5 estrelinhas douradas** no `hexagono`), sempre acima da camada de cor, **nunca tingidos**.
- `{forma}-detalhes-trabalhando.png` (`1024×1024`, RGBA): olhar focado/positivo em continha 3D brilhante (nunca bravo; tom claro no `pentagono`, preservando as 5 estrelinhas douradas no `hexagono`), alinhado ao pixel.
- `{forma}-detalhes-dormindo.png` (`1024×1024`, RGBA): olhos fechados em arcos suaves "U" relaxados em harmonia com a pelúcia 3D (tom claro no `pentagono`, estrelinhas discretas/preservadas no `hexagono`), alinhado ao pixel.
- `{forma}-mini.png` (`256×256`, RGBA): versão otimizada para avatares `≤ 32px`, mantendo pelúcia 3D com olhos ligeiramente maiores para leitura clara em `20px–32px`.

### Empilhamento de camadas no componente `<ContbotMascot>`

```text
┌────────────────────────────────────────────────────────────────────┐
│ Camada 3 · Overlays de estado (topo-direito: brilho, coral, Zzz)   │
├────────────────────────────────────────────────────────────────────┤
│ Camada 2 · {forma}-detalhes.png (olhos 3D brilhantes + estrelas*)  │ ← imune à cor; recebe piscar/olhar
├────────────────────────────────────────────────────────────────────┤
│ Camada 1 · Cor do usuário (multiply puro, mascarado pela textura)  │ ← 1 cor ou tupla de 4 cores (arco-íris)
├────────────────────────────────────────────────────────────────────┤
│ Camada 0 · {forma}-textura.png (~#D9D9D9) ou textura-1..4.png      │ ← pelúcia 3D real, isolamento isolate
└────────────────────────────────────────────────────────────────────┘
* No `hexagono`, as 5 estrelinhas douradas de `hexagono-detalhes.png` acompanham o corpo intactas.
```

> **Regra de escala automática:**
> - **`tamanho ≤ 32px`**: usa `{forma}-mini.png` (quando sem troca de cor dinâmica) ou a pilha padrão com `is-mini`, desligando respiração de subpixel e pulo ocasional.
> - **`33px ≤ tamanho < 48px`**: desliga respiração de subpixel no corpo para evitar serrilhado; mantém piscar, troca de estado, clique reduzido e overlays legíveis.
> - **`tamanho ≥ 48px`**: motion completo (respiração, piscar, hover, tracking, clique interativo, pulos e overlays).

---

## 2. Os 4 Estados Oficiais do Contbot

Mantemos os **4 estados oficiais** da v1, agora alinhados aos PNGs 3D de pelúcia e às transições interrompíveis:

| Estado | Corpo (`-textura` + `multiply`) | Olhos (`-detalhes.png` / camada facial) | Overlay (topo-direito) | Curva / Ritmo |
| :--- | :--- | :--- | :--- | :--- |
| **1. Parado** (`parado`) | Respiração calma (`3600 ms`, `scaleX: 1 → 1.012`, `scaleY: 1 → 0.988`) + **pulo ocasional** (Seção 4). | Expressão neutra acolhedora; piscar natural (`3.2–6.5 s`, `140 ms`, 15% dupla) + micro-olhar sutil (`±3%–4% X`, `180 ms`). | Nenhum. | `cubic-bezier(0.45, 0.05, 0.55, 0.95)` |
| **2. Trabalhando** (`trabalhando`) | Respiração ativa (`2200 ms`, `scaleY: 0.982 ↔ 1.015`, micro-inclinação `±1.2°`). | Olhar focado/positivo (nunca bravo) com varredura horizontal suave (`±3% X`, ciclo `1400 ms`) + piscar natural. No `hexagono`, as 5 estrelinhas douradas de `-detalhes.png` ganham micro-brilho suave. | Brilhos/estrelinhas douradas suaves em loop assíncrono (`1800 ms` / `2400 ms`). | Corpo: `ease-in-out` · Olhos: `cubic-bezier(0.22, 1, 0.36, 1)` |
| **3. Precisa de você** (`precisa`) | **Pulinho periódico de atenção** (parâmetros da Seção 4) + respiração alerta. | Olhos levemente mais abertos/atentos (`scale: 1.08–1.12`) voltados ao usuário + piscar natural. | Ponto coral vibrante (`#FF5A4F`) pulsando (`1600 ms`, `scale: 1 → 1.14`) + halo expandindo (`scale: 1 → 1.8`, `opacity: 0.45 → 0`). | Pulo: `cubic-bezier(0.34, 1.56, 0.64, 1)` |
| **4. Dormindo** (`dormindo`) | Respiração lenta e profunda (`4800 ms`, `scaleY: 1 → 0.96`, `scaleX: 1 → 1.025`). | Olhos fechados em arcos suaves "U" relaxado (`+3% Y`). Sem piscar e sem cursor tracking. | 3 letras `Z` cinza-azuladas escalonadas (`2800 ms`, stagger `700 ms`, subindo `-18% Y`). | `cubic-bezier(0.45, 0.05, 0.55, 0.95)` |

### Transições entre estados (sempre interrompíveis)
- **Parado → Trabalhando:** `260 ms` (`cubic-bezier(0.22, 1, 0.36, 1)`).
- **Trabalhando → Precisa de você:** `220 ms` (`cubic-bezier(0.34, 1.56, 0.64, 1)`).
- **Qualquer estado → Dormindo:** `450 ms` (`cubic-bezier(0.4, 0, 0.2, 1)`).
- **Dormindo → Parado / Precisa de você:** `300 ms` (`cubic-bezier(0.34, 1.4, 0.64, 1)`), com piscada curta de despertar.

---

## 3. Clique Interativo (Sem Giro 3D)

Clicar (ou acionar `Enter`/`Space` quando focável) no mascote com `interativo={true}` dispara uma reação tátil 2D fiel a um brinquedo de pelúcia:

1. **Sequência física do clique:**
   - **Agachamento de antecipação (`clickSquash`):** `110 ms` (`scaleX: 1.10`, `scaleY: 0.90`, `translateY: +2%`).
   - **Subida + stretch no ar:** `180 ms` até o pico (`translateY: -18%`, `scaleX: 0.92`, `scaleY: 1.09`) com **inclinação 2D opcional** (`rotate: ±4°`, alternando direção a cada clique para parecer natural — **zero giro 3D**).
   - **Queda + impacto (`clickSquash` na aterrissagem):** `160 ms` descendo + `130 ms` de squash de impacto (`scaleX: 1.12`, `scaleY: 0.88`).
   - **Acomodação (`hold`) + retorno elástico (`rise`):** `70 ms` no ponto mais baixo + `220 ms` retornando a `scale(1, 1)` e `rotate(0deg)`.
2. **Comportamento por estado:**
   - **`parado` / `trabalhando` / `precisa`:** executa o pulinho completo de clique (`~870 ms` total com `speed=1`).
   - **`dormindo`:** por padrão executa apenas um **micro-suspiro sonolento** (`scaleX: 1.04`, `scaleY: 0.96` em `260 ms`, retorno em `340 ms`, sem sair do estado *Dormindo* nem dar pulo alto). Pode ser configurado para "acordar brevemente" caso aprovado na Seção 12.
3. **Debounce e interrompibilidade:**
   - **Cooldown mínimo (debounce):** `180 ms` para evitar disparo acidental de clique duplo involuntário.
   - **Cliques repetidos após `180 ms`:** interrompem suavemente a fase atual a partir do transform corrente e reiniciam pelo agachamento (`clickSquash`) sem salto visual seco; o callback `aoClicar` sempre dispara no clique do usuário.

---

## 4. Parâmetros Numéricos de Pulo (Tabela Fechada)

Todos os tempos abaixo assumem `speed = 1` (para outros valores, dividir durações por `speed`). A altura é expressa em **% do tamanho do mascote** e com referência direta em **`px` para `tamanho={48}`** e **`tamanho={128}`**.

| Parâmetro | Precisa de você *(atenção)* | Parado *(pulo ocasional)* | Clique interativo *(toque)* | Notas técnicas |
| :--- | :---: | :---: | :---: | :--- |
| **Altura do pulo (`jumpHeight`)** | `8%` (`4 px` em `48px` · `10 px` em `128px`) | `14%` (`7 px` em `48px` · `18 px` em `128px`) | `18%` (`9 px` em `48px` · `23 px` em `128px`) | Sempre limitado para não cortar no topo do container (`padding-top` ou `overflow: visible`). |
| **Tempo no ar (`jumpTime`)** | `240 ms` | `380 ms` | `340 ms` | Metade subindo (`ease-out`), metade descendo (`ease-in`). |
| **Stretch no ar (`scaleX / scaleY`)** | `0.96 / 1.05` | `0.93 / 1.08` | `0.92 / 1.09` | Conserva volume visual aproximado (`scaleX × scaleY ≈ 1`). |
| **Squash na queda (`scaleX / scaleY`)** | `1.06 / 0.94` | `1.10 / 0.90` | `1.12 / 0.88` | Aplicado a partir do pivô inferior (base assentada). |
| **Tempo de squash de impacto (`jumpSquashTime`)** | `110 ms` | `150 ms` | `130 ms` | Curva `cubic-bezier(0.2, 0.9, 0.3, 1)`. |
| **Tempo de acomodação no chão (`hold`)** | `40 ms` | `80 ms` | `70 ms` | Breve pausa de "peso" da pelúcia no ponto mais comprimido. |
| **Tempo de retorno (`rise`)** | `180 ms` | `240 ms` | `220 ms` | Curva elástica `cubic-bezier(0.34, 1.56, 0.64, 1)`. |
| **Agachamento/aterrissagem de clique (`clickSquash`)** | — | — | `110 ms` *(antecipação)* + `130 ms` *(queda)* | Antecipação `scaleX: 1.10 / scaleY: 0.90` antes de decolar. |
| **Inclinação 2D (`lean`)** | `0°` | `±3°` | `±4°` *(faixa `±3°–5°`)* | Apenas rotação 2D no plano; **nunca giro 3D**. |
| **Intervalo entre pulos (`jumpEvery`)** | `2800 ms` | `9000 ms` *(deslocado por `seed`)* | Sob demanda *(cooldown `180 ms`)* | `0` desativa o pulo automático. |

### Adaptações obrigatórias por forma e tamanho
- **`arco-iris` (`transform-origin: 50% 92%`):** pivô fixo na base plana-arredondada; reduz `jumpHeight` em `20%` (ex.: clique `14%`, ocasional `11%`, precisa `6%`) e limita `lean` a `±2.5°` para manter a sensação de almofada larga bem assentada.
- **Demais 9 formas (`nuvem`, `gota`, `triangulo`, `hexagono`, `quadrado`, `pentagono`, `circulo`, `losango`, `estrela`):** pivô padrão `transform-origin: 50% 82%`.
- **Miniaturas (`< 48px`, ex.: `20px`, `24px`, `28px`, `32px`, `40px`):**
  - **Pulo ocasional em `parado`:** **desativado** (`0`) para não poluir listas/sidebars.
  - **Pulinho em `precisa`:** reduzido para `jumpHeight: 6%` (mín. `2 px`) e squash suave (`1.04 / 0.96`) para não borrar subpixels.
  - **Clique interativo:** simplificado para micro-quique de `10%` sem `lean` (ou `±2°` em `40px`), preservando nitidez.

---

## 5. `seed` por Mascote (Dessincronização em Listas)

Em barras laterais e grades com vários agentes, todos os mascotes **nunca** devem piscar, respirar ou pular ao mesmo tempo.

- **Prop `seed?: number`** no intervalo `[0, 1]` (ex.: `0.37`).
- **Fallback automático quando `seed` for omitido:** gerar um float determinístico em `[0, 1)` via hash leve (ex.: FNV-1a) a partir de `rotulo || forma` (ou índice estável da instância), garantindo hidratação consistente no React (SSR-safe).
- **Aplicação da fase:**
  - **Respiração CSS:** `animation-delay: calc(-1 * var(--mascote-seed) * var(--duracao-respiracao))` (delay negativo inicia o loop já deslocado sem atraso inicial).
  - **Piscar natural:** primeiro intervalo inicial calculado como `1200 + seed * 4200 ms`; intervalos seguintes variam em `3200–6500 ms` usando PRNG determinístico derivado de `seed`.
  - **Pulo ocasional (`parado`) e `precisa`:** fase inicial deslocada por `seed * jumpEvery`, distribuindo os pulos naturalmente ao longo da lista.
  - **Overlays (`estrelinhas`, `ponto coral`, `Zzz`):** deslocamento de fase proporcional (`-seed * duracaoOverlay`).

---

## 6. `prefers-reduced-motion`

Quando o sistema operacional ou navegador sinalizar `@media (prefers-reduced-motion: reduce)`:
- Exibir **pose parada** do estado atual (corpo em repouso, olhos na expressão do estado, overlay estático visível quando aplicável).
- **Zero animações contínuas:** desliga respiração, piscar em loop, pulo ocasional, pulinho de `precisa`, micro-inclinação e loops de estrelinhas/halo/`Zzz`.
- **Zero deslocamento no clique/hover:** cliques continuam disparando `aoClicar`, mas sem pulo nem squash/stretch.
- **Troca de estado:** instantânea (`0 ms`) ou crossfade de opacidade ultracurto (`≤ 100 ms`), sem qualquer `translate` ou `scale`.

---

## 7. Pausa Fora da Tela (`IntersectionObserver` + Visibilidade da Aba)

Para manter o consumo de CPU/GPU mínimo mesmo com dezenas de mascotes em listas longas ou abas em segundo plano:

1. **Fora do viewport (`IntersectionObserver`):**
   - Observar o container raiz do `<ContbotMascot>` com `threshold: 0.05` e `rootMargin: "32px"`.
   - Quando `entry.isIntersecting === false`, aplicar classe `.is-offscreen` que define `animation-play-state: paused` em todas as camadas CSS e suspende timers de piscar/pulo e qualquer `requestAnimationFrame`.
   - Ao retornar ao viewport, retoma do ponto atual sem "engasgo" nem acúmulo de pulos atrasados.
2. **Aba oculta (`document.hidden === true`):**
   - Listener global único de `visibilitychange` pausa todas as instâncias quando a aba vai para segundo plano e retoma ao voltar.
3. **Prioridade de pausa:** o mascote roda animações apenas se `isVisible && !documentHidden && !paused && speed > 0 && !reducedMotion`.

---

## 8. Acessibilidade (`role="img"` e `aria-label` Dinâmico)

Todo `<ContbotMascot>` renderiza com `role="img"` (ou `role="button"` quando `aoClicar` estiver presente, preservando o mesmo rótulo acessível) e `aria-label` dinâmico em português combinando **forma + estado** (e prefixo opcional `rotulo` quando informado, ex.: `"CONTO · Arco-íris trabalhando"`).

### Tabela completa de `aria-label` padrão (10 formas × 4 estados)

| Forma (`forma`) | `parado` | `trabalhando` | `precisa` | `dormindo` |
| :--- | :--- | :--- | :--- | :--- |
| **`arco-iris`** | `"Arco-íris parado"` | `"Arco-íris trabalhando"` | `"Arco-íris precisa de você"` | `"Arco-íris dormindo"` |
| **`nuvem`** | `"Nuvem parada"` | `"Nuvem trabalhando"` | `"Nuvem precisa de você"` | `"Nuvem dormindo"` |
| **`gota`** | `"Gota parada"` | `"Gota trabalhando"` | `"Gota precisa de você"` | `"Gota dormindo"` |
| **`triangulo`** | `"Triângulo parado"` | `"Triângulo trabalhando"` | `"Triângulo precisa de você"` | `"Triângulo dormindo"` |
| **`hexagono`** | `"Hexágono parado"` | `"Hexágono trabalhando"` | `"Hexágono precisa de você"` | `"Hexágono dormindo"` |
| **`quadrado`** | `"Quadrado parado"` | `"Quadrado trabalhando"` | `"Quadrado precisa de você"` | `"Quadrado dormindo"` |
| **`pentagono`** | `"Pentágono parado"` | `"Pentágono trabalhando"` | `"Pentágono precisa de você"` | `"Pentágono dormindo"` |
| **`circulo`** | `"Círculo parado"` | `"Círculo trabalhando"` | `"Círculo precisa de você"` | `"Círculo dormindo"` |
| **`losango`** | `"Losango parado"` | `"Losango trabalhando"` | `"Losango precisa de você"` | `"Losango dormindo"` |
| **`estrela`** | `"Estrela parada"` | `"Estrela trabalhando"` | `"Estrela precisa de você"` | `"Estrela dormindo"` |

- **Com `rotulo` / nome do agente:** se `rotulo="Diretor de Arte"` e `estado="trabalhando"`, o `aria-label` é composto como `"Diretor de Arte · Nuvem trabalhando"` (ou apenas o valor customizado se o app desejar sobrescrever).
- **Elementos decorativos internos** (`<img>` de textura/detalhes e overlays) recebem `alt=""` e `aria-hidden="true"` para não duplicar leitura em leitores de tela.

---

## 9. Props `speed` e `paused`

- **`speed?: number` (padrão `1`):**
  - Multiplicador numérico aplicado a todas as animações CSS (via variável `--mascote-speed`, dividindo durações por `speed`) e a todos os timers/físicas JS (piscar, pulo ocasional, pulo de clique).
  - Exemplos: `speed={0.5}` roda na metade da velocidade; `speed={2}` roda no dobro; `speed={0}` (ou valor `≤ 0`) congela a animação exatamente como `paused={true}`.
  - Valores recomendados em produção: faixa segura `0.25` a `3` (fazer clamp interno mínimo em `0`).
- **`paused?: boolean` (padrão `false`):**
  - Congela a animação no frame e estado atuais (`animation-play-state: paused` + suspensão de timers/tracking), útil para screenshots, listas em arraste, depuração ou vitrines estáticas.

---

## 10. API do Componente React (`<ContbotMascot>`)

### Exemplo de uso
```tsx
// Uso padrão (ex.: lista de agentes ou cabeçalho)
<ContbotMascot forma="hexagono" estado="trabalhando" tamanho={48} />

// Uso completo com cor dinâmica, seed estável e acessibilidade
<ContbotMascot
  forma="triangulo"
  estado="precisa"
  tamanho={64}
  cor="#F2B830"
  seed={0.42}
  rotulo="Animador"
  interativo
  aoClicar={() => abrirAgente("animador")}
/>

// Arco-íris com tupla de 4 cores (de cima para baixo: textura-1 a textura-4)
<ContbotMascot
  forma="arco-iris"
  estado="parado"
  tamanho={128}
  cor={["#F07563", "#F4BE45", "#4FBFA8", "#8E8FE0"]}
  rotulo="CONTO"
/>
```

### Interface TypeScript completa
```ts
export type FormaMascote =
  | "arco-iris"
  | "nuvem"
  | "gota"
  | "triangulo"
  | "hexagono"
  | "quadrado"
  | "pentagono"
  | "circulo"
  | "losango"
  | "estrela";

export type EstadoMascote =
  | "parado"
  | "trabalhando"
  | "precisa"
  | "dormindo";

export type CorMascote =
  | string
  | readonly [faixa1: string, faixa2: string, faixa3: string, faixa4: string];

export interface ContbotMascotProps {
  /** Forma oficial do mascote (corresponde à subpasta em refinamentos/mascotes/) */
  forma: FormaMascote;

  /** Estado emocional/operacional atual (padrão: "parado") */
  estado?: EstadoMascote;

  /** Tamanho em px (number) ou unidade CSS (ex.: "3rem"). Padrão: 48 */
  tamanho?: number | string;

  /**
   * Cor do corpo aplicada via multiply puro sobre -textura.png (~#D9D9D9),
   * sem nunca tingir -detalhes.png.
   * - Formas simples: string hex (ex.: "#159A93"). Se omitido, usa {forma}.png oficial.
   * - arco-iris: tupla de 4 cores [faixa1, faixa2, faixa3, faixa4] para textura-1..4.png.
   */
  cor?: CorMascote;

  /** Fase determinística de 0 a 1 para dessincronizar listas (omitido = hash de rotulo/forma) */
  seed?: number;

  /** Multiplicador de velocidade das animações (padrão: 1; 0 = congelado) */
  speed?: number;

  /** Congela todas as animações mantendo o frame/estado atual (padrão: false) */
  paused?: boolean;

  /** Habilita hover, tracking suave do cursor e pulo ao clicar (padrão: true) */
  interativo?: boolean;

  /** Callback disparado ao clicar no mascote (além do pulinho interativo) */
  aoClicar?: () => void;

  /** Nome/rótulo opcional do agente para prefixar o aria-label (ex.: "CONTO") */
  rotulo?: string;

  /** Caminho base dos PNGs oficiais (padrão: "/assets/mascotes") */
  basePath?: string;

  /** Classe CSS adicional no container raiz */
  className?: string;
}
```

### Regras internas do componente
1. **Troca automática para `-mini.png`:** quando `tamanho` numérico for `≤ 32` e `cor` não sobrescrever a cor padrão (ou no modo mini dedicado), carregar `{basePath}/{forma}/{forma}-mini.png` (`256×256`), mantendo a pelúcia 3D nítida em `20px–32px`. Quando `cor` customizada for passada em `≤ 32px`, renderizar `-textura.png` + `multiply` + `-detalhes.png` com classe `is-mini`.
2. **Tingimento limpo (`multiply` puro):** como os arquivos `-textura.png` e `arco-iris-textura-1..4.png` em `refinamentos/mascotes/` já vêm calibrados em `~#D9D9D9`, aplica-se `isolation: isolate` no wrapper do corpo e `mix-blend-mode: multiply` mascarado pelo alpha de cada textura — **nunca** tingindo `-detalhes.png`.
3. **Subpixel `< 48px`:** abaixo de `48px`, aplica `is-mini` automaticamente (sem respiração de subpixel e sem pulo ocasional em `parado`).

---

## 11. Fora de Escopo / Descartado Explicitamente

Os itens abaixo foram analisados e estão **explicitamente descartados** da especificação Contbot v2:

- **Biblioteca `bot-avatars` e suas formas:** não instalar nem usar (`clover`, `flower`, `blob`, `ghost`, `cat`, `droid`, `mech`, `alien`, etc.). Usamos apenas as 10 formas proprietárias do Contbot.
- **Pelúcia simulada via canvas/shader:** descartado. Usamos exclusivamente os PNGs 3D aprovados em `refinamentos/mascotes/`.
- **Boca:** descartada. O rosto do Contbot é conduzido apenas pelos olhos 3D (padrão unificado sem boca).
- **Acessórios externos:** descartados (`hat`, `glasses`, `headphones`, `bowTie`). Apenas os detalhes oficiais já presentes em `{forma}-detalhes.png` (como as 5 estrelinhas douradas do `hexagono`) fazem parte do personagem.
- **Anel de giro (`whirl`):** descartado.
- **Giro 3D da cabeça (`yaw` / `pitch` / `roll` / `jumpSpin`):** descartado por ser incompatível com assets PNG 3D pré-renderizados e por quebrar a leitura estável da pelúcia.

---

## 12. Decisões Aprovadas pela Vitória (Todas Opção A — Oficial)

1. **Clique no mascote em `Dormindo` — Aprovada Opção A:** apenas **micro-suspiro sonolento** (`scale 1.04 / 0.96`, sem acordar nem pular).
2. **Pulo ocasional em `Parado` (`jumpEvery: 9000 ms`) — Aprovada Opção A:** ativo apenas em tamanhos **`≥ 48px`** e desligado automaticamente em listas/sidebars `< 48px`.
3. **Animação dos olhos por estado — Aprovada Opção A:** usar `{forma}-detalhes.png` direto em `Parado` e `Precisa de você` (com `scaleY` para piscar e `translate` suave para cursor tracking) e alternar para os renders 3D alinhados `{forma}-detalhes-trabalhando.png` em `Trabalhando` e `{forma}-detalhes-dormindo.png` em `Dormindo`, mantendo 100% da continha/acabamento 3D sem visual vetorial chapado.
4. **Inclinação 2D no pulo de clique — Aprovada Opção A:** manter inclinação 2D suave (`±4°`, e `±2.5°` no `arco-iris`) alternando esquerda/direita a cada clique, sem giro 3D.
