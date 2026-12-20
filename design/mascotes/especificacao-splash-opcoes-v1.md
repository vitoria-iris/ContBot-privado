# Especificação Técnica · Animação de Abertura (Splash · 3 Opções ContoBot)

**Versão:** 1.0  
**Autor:** Contbot · Animador  
**Direção de Arte:** Contbot · Diretor de Arte (`direcao-splash-3-opcoes.md`)  
**Referência:** `referencia-splash-mascotes.mov` (`00:04–00:07`)  
**Assets utilizados:** os 10 mascotes oficiais em pelúcia 3D (`arco-iris`, `nuvem`, `gota`, `triangulo`, `hexagono`, `quadrado`, `pentagono`, `circulo`, `losango`, `estrela`) em `/data/OpenBot/Shared/Contbot/Design/refinamentos/mascotes/`

---

## 1. Comparativo Objetivo das 3 Opções

| Critério | Opção 1 · Chuva com Física & Empilhamento | Opção 2 · Entrada Ágil & Quique Elástico | Opção 3 · Moldura da Marca ContoBot |
| :--- | :--- | :--- | :--- |
| **Conceito visual** | Fiel à referência (`00:05–00:06`): 15 peças (todos os 10 mascotes garantidos) caem em cascata orgânica, colidem entre si com física 2D real e se empilham na base antes do piso liberar revelando o app. | Pensada para uso diário recorrente: cascata curta e coreografada dos 10 mascotes com 1 quique elástico macio + squash/stretch nítido, seguida de recolhimento ágil em direção à barra lateral revelando o app. | Editorial / boas-vindas: os 10 mascotes caem ao redor de um escudo invisível central onde surge a marca **ContoBot**, com o **`arco-iris`** (CONTO) pousando em destaque no topo/centro da moldura antes do reveal. |
| **Duração total** | **`~3,0 s`** (`2,1 s` queda/empilhamento + `0,45 s` respiro + `0,45 s` saída/reveal) | **`~1,75 s`** (`0,95 s` cascata + quique + `0,35 s` recolhimento à sidebar + `0,45 s` fade) | **`~3,2 s`** (`1,75 s` queda ao redor da marca + `0,85 s` destaque `arco-iris`/ContoBot + `0,60 s` escala/fade) |
| **Gravidade (`g`)** | `2450 px/s²` (queda macia de pelúcia) | `3200 px/s²` (ritmo vivo e responsivo) | `2150 px/s²` (movimento suave e editorial) |
| **Restituição (quique)** | `0,42` no chão · `0,36` entre corpos (assenta rápido sem tremer) | `0,54` no chão (1 quique elástico limpo) · `0,32` entre corpos | `0,38` no chão e escudo central · `0,30` entre corpos |
| **Squash / Stretch** | Impacto até `scaleX 1.15 / scaleY 0.86`; no ar `scaleX 0.94 / scaleY 1.07` (conserva volume) | Impacto nítido `scaleX 1.18 / scaleY 0.84`; retorno elástico rápido | Impacto suave `scaleX 1.12 / scaleY 0.89`; pouso aconchegante no `arco-iris` |
| **Colisão 2D** | Solver circular iterativo (4 subpassos/frame) com separação posicional, impulso normal, atrito lateral e torque 2D leve (`±0,35 rad`) — zero atravessamento | Separação posicional rápida + leve repulsão lateral para leitura limpa das 10 silhuetas | Solver iterativo + **escudo elíptico invisível** ao redor do logotipo `ContoBot` + plataforma dedicada para o `arco-iris` |
| **`prefers-reduced-motion`** | Composição estática breve dos mascotes assentados na base (`650 ms`) + fade limpo (`220 ms`) para o app | Grade horizontal limpa dos mascotes (`450 ms`) + fade limpo (`180 ms`) para o app | Marca **ContoBot** + `arco-iris` em destaque estático (`750 ms`) + fade limpo (`220 ms`) para o app |
| **Contexto ideal de uso** | Primeira abertura do dia, lançamento ou splash principal mais lúdica e memorável | Uso diário frequente (reabertura de janela/app sem cansar quem usa o ContoBot o dia todo) | Onboarding, tela de boas-vindas, login inicial ou apresentações institucionais |

---

## 2. Diretriz de Performance, Temas e Acessibilidade

- **Paleta oficial (zero creme):**
  - **Tema Claro:** fundo `#FFFFFF`, barra lateral `#F6F7F8`, texto principal `#0B3B3C`, ação `#0E7C7B`, borda `#E6EAEB`.
  - **Tema Escuro:** fundo `#1A1F24`, barra lateral `#14191E`, texto principal `#F4F6F7`, ação `#159A93`, borda `#2A333B`.
- **Motor leve em Canvas 2D + JS puro:** zero dependências externas, timestep fixo limitado (`dt ≤ 1/30 s`) para evitar saltos em abas lentas, e pausa automática quando `document.hidden === true`.
- **Acessibilidade:** detecta automaticamente `window.matchMedia('(prefers-reduced-motion: reduce)')` e oferece toggle manual nas prévias para validação rápida.

---

## 3. Recomendação Técnica e Visual

- **Para o produto no dia a dia:** combinar **Opção 3** (primeira abertura / onboarding / login) com **Opção 2** (aberturas diárias recorrentes, `~1,75 s`, nunca cansando o usuário).
- **Se houver apenas 1 splash única no app:** escolher a **Opção 1** caso a prioridade seja impacto lúdico fiel à `referencia-splash-mascotes.mov`, ou a **Opção 2** caso a prioridade seja velocidade percebida de abertura.

---

## 4. Entregáveis desta Fase

- `/data/OpenBot/Shared/Contbot/Design/animacoes/especificacao-splash-opcoes-v1.md` — esta especificação.
- `/data/OpenBot/Shared/Contbot/Design/animacoes/previa-splash-3-opcoes.html` — prévia interativa padrão autocontida (10 mascotes `-mini.png` `256×256` embutidos).
- `/data/OpenBot/Shared/Contbot/Design/animacoes/previa-splash-3-opcoes-leve.html` — prévia interativa ultra-leve (`< 350 KB`, 10 mascotes `160×160` WebP embutidos, pronta para `html_render` no chat).
- `/data/OpenBot/Shared/Contbot/Design/animacoes/previa-splash-validacao.png` — tira visual de validação no navegador real com as 3 opções em ação (claro e escuro).
