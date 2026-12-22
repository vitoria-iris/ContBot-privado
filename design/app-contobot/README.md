# Design do app ContoBot (referência para IAs)

Esta pasta guarda as telas **reais** do app ContoBot (desktop, 1440×779) como camadas editáveis, com nomes e conteúdos genéricos (sem dados de clientes). Serve para outras IAs lerem a estrutura das telas e gerarem vídeos, mockups ou novas telas.

## Arquivos

- `contobot-app.pen`: arquivo de design (formato .pen, abre no Open Pencil ou Pen.dev). Páginas: *ContoBot – Marca*, *ContoBot – Design System*, *ContoBot – Telas* (16 telas) e *ContoBot – Claro e escuro* (Início, Conversa e Ajustes · Geral, em claro e escuro). As imagens vêm de `../mascotes`, `../shaders` e `../marca`: mantenha essas pastas ao lado.
- `telas.md`: lista legível de cada tela com todos os textos, posição (x, y) e tamanho de fonte.
- `telas.json`: o mesmo em formato de máquina (textos, ícones lucide, posições, cores `$cb-*`, tema) e as 70 variáveis de cor/raio (claro e escuro).

## As 16 telas

1 Início · 2 Conversa com um agente · 3 Revisão · 4 Gestão · 5 Tarefas · 6 WhatsApp · 7 Marketplace · 8 Calendário · 9 Painéis · 10 Reuniões · 11 Ajustes · Geral · 12 Pessoas e agentes · 13 Governança · 14 Apps conectados · 15 IA e plano · 16 Sua conta.

## Layout do app

- Janela 1440×779, fundo cinza (`cb-trilho`), com painéis flutuantes de cantos ~24 e sombra suave.
- Trilho de ícones à esquerda (~52 px); painel lateral (x 52–352); painel principal (x 362–1429). Na conversa, o principal vai de 362 a 1099 e há um painel direito de 1109 a 1425.
- Barra da janela: semáforos do macOS e pílula de navegação.

## Marca e tokens (claro / escuro)

- Fundo `#ffffff/#1a1f24`; superfície `#f6f7f8/#14181c`; trilho `#eef0f2/#0e1114`; elevado `#ffffff/#20262d`; linha `#e6eaeb/#2e3640`.
- Texto `#1f2b2d/#c9d0d6`; texto suave `#596466/#9ba6b0`; ícone `#a3aaac/#606972`.
- Primária `#0e7c7b/#33aca2`; primária suave `#e6f4f1/#143634`; erro `#e8483e/#f0625a`.
- Fontes: Plus Jakarta Sans (títulos) e Inter (texto). Raios: 6, 10, 14 e pílula 999. Ícones: lucide.
- Mascotes em `../mascotes/<forma>/<forma>-mini.png` (círculo, nuvem, hexágono, triângulo, gota, pentágono, quadrado, losango, estrela, arco-íris).

## Como usar em outra IA

Aponte a IA para `design/app-contobot/telas.md` (conteúdo) e `telas.json` (estrutura), e para `contobot-app.pen` quando precisar das camadas. Para vídeo: cada tela é um quadro de 1440×779; use os tokens acima e a ordem das telas como roteiro.
