/**
 * ContoBot: tokens de cor e tipografia em TypeScript,
 * para o app de celular. Puro (sem React Native), para os testes.
 *
 * - Escuro: o palco da identidade, valor por valor.
 * - Claro: a identidade só define a assinatura em fundo claro (`#F4F6F2` com tinta `#0A0A0A`, §3). O resto do claro
 *   sai das mesmas regras: palco claro, cartões brancos, tinta quase preta, e o verde que vira texto ou borda usa a
 *   variante escura (`verdeEscuro`), que passa AA (≥ 4,5:1) no palco claro. O verde de fundo (botão principal)
 *   é o mesmo nos dois temas: a tinta em cima dele tem contraste de sobra.
 */
export type DbScheme = "dark" | "light";

export interface DbTokens {
  /** Palco: fundo de tudo. */
  palco: string;
  /** Vidro: painéis e janelas. */
  palco2: string;
  /** Sobre vidro: campos e mensagens. */
  palco3: string;
  /** Elevado: item ativo, a mensagem do usuário. */
  palco4: string;
  linha: string;
  linha2: string;
  linha3: string;
  texto: string;
  texto2: string;
  texto3: string;
  verde: string;
  verdeClaro: string;
  verdeFundo: string;
  verdeTinta: string;
  /** Verde a 12%: fundo do item escolhido. */
  verdeSuave: string;
  /** Verde a 35%: borda do campo ativo. */
  verdeLuz: string;
  /** O verde quando vira texto, ícone ou borda fina: no escuro o próprio; no claro a variante escura (AA). */
  verdeTexto: string;
  atencao: string;
  erro: string;
  vidro: string;
  vidroLeve: string;
  vidroBorda: string;
  vidroBrilho: string;
  /** Vidro de peça pequena (gradiente de cima para baixo). */
  vidroCartao: readonly [string, string];
}

/** Cores dos bots (§4). Turquesa e fúcsia ficam livres para os próximos. Bot novo nunca é verde. */
export const CORES_BOTS = {
  verde: "#23875A",
  rosa: "#EC4899",
  ciano: "#22D3EE",
  laranja: "#FB923C",
  violeta: "#A78BFA",
  amarelo: "#FACC15",
  azul: "#60A5FA",
  turquesa: "#2DD4BF",
  fucsia: "#E879F9",
} as const;

/** O petróleo do ContoBot no claro, quando vira texto: `--cb-primaria-forte` (≥ 4,5:1 no palco claro). */
export const VERDE_ESCURO = "#0B6E6D";

/** Os valores são os `--cb-*` de `packages/ui/src/styles/contobot-tokens.css`. */
export const DB_DARK: DbTokens = {
  palco: "#0E1114",
  palco2: "#1A1F24",
  palco3: "#20262D",
  palco4: "#262D35",
  linha: "#2E3640",
  linha2: "#3A434D",
  linha3: "#4A545F",
  texto: "#E6EAEE",
  texto2: "#9BA6B0",
  texto3: "#7D8792",
  verde: "#33ACA2",
  verdeClaro: "#7ADBD1",
  verdeFundo: "#7ADBD1",
  verdeTinta: "#0E1114",
  verdeSuave: "#143634",
  verdeLuz: "rgba(51, 172, 162, 0.35)",
  verdeTexto: "#33ACA2",
  atencao: "#F0B44C",
  erro: "#F0625A",
  vidro: "rgba(26, 31, 36, 0.78)",
  vidroLeve: "rgba(26, 31, 36, 0.58)",
  vidroBorda: "rgba(255, 255, 255, 0.086)",
  vidroBrilho: "rgba(255, 255, 255, 0.06)",
  vidroCartao: ["rgba(255, 255, 255, 0.043)", "rgba(255, 255, 255, 0.016)"],
};

export const DB_LIGHT: DbTokens = {
  palco: "#EEF0F2",
  palco2: "#FFFFFF",
  palco3: "#F6F7F8",
  palco4: "#E6EAEB",
  linha: "#E6EAEB",
  linha2: "#CDD3D6",
  linha3: "#B4BCC0",
  texto: "#0B3B3C",
  texto2: "#596466",
  // 4,5:1 no palco claro: o "discreto" ainda lê (AA para texto pequeno).
  texto3: "#5F6A6C",
  verde: "#0E7C7B",
  verdeClaro: "#0B6E6D",
  verdeFundo: "#0B6E6D",
  verdeTinta: "#FFFFFF",
  verdeSuave: "#E6F4F1",
  verdeLuz: "rgba(14, 124, 123, 0.35)",
  verdeTexto: VERDE_ESCURO,
  atencao: "#9A5B00",
  erro: "#C42B30",
  vidro: "rgba(255, 255, 255, 0.82)",
  vidroLeve: "rgba(255, 255, 255, 0.64)",
  vidroBorda: "rgba(11, 59, 60, 0.08)",
  vidroBrilho: "rgba(255, 255, 255, 0.9)",
  vidroCartao: ["rgba(255, 255, 255, 0.9)", "rgba(255, 255, 255, 0.7)"],
};

export const dbTokens = (scheme: DbScheme): DbTokens => (scheme === "dark" ? DB_DARK : DB_LIGHT);

/**
 * Raios (§6): 8 itens pequenos, 12 botões e campos, 16 linhas e avisos, 22 painéis, 34 janelas. Sem pílulas.
 * Cantos concêntricos: o raio de dentro é o de fora menos a folga (`concentrico`).
 */
export const DB_RAIO = { r1: 8, r2: 12, r3: 16, r4: 22, r5: 34 } as const;

/** Folga mínima entre a borda de um contêiner e o que está dentro: controles 12, cartões e composer 16, painéis 20–24. */
export const DB_FOLGA = { controle: 12, cartao: 16, painel: 20, painelLargo: 24 } as const;

/** O raio de uma peça junto do canto de outra: externo − folga, nunca menos que 4. */
export const concentrico = (externo: number, folga: number) => Math.max(4, externo - folga);

/** Famílias carregadas pelo expo-font (`src/providers/fonts.ts`): um nome por peso, como o React Native pede. */
export const DB_FONTES = {
  titulo800: "Manrope_800ExtraBold",
  titulo700: "Manrope_700Bold",
  titulo500: "Manrope_500Medium",
  texto400: "Inter_400Regular",
  texto500: "Inter_500Medium",
  texto600: "Inter_600SemiBold",
  texto700: "Inter_700Bold",
  codigo400: "JetBrainsMono_400Regular",
  codigo500: "JetBrainsMono_500Medium",
} as const;

/** A família Inter do peso pedido (o React Native não escolhe peso dentro de uma família carregada por arquivo). */
export function interDoPeso(peso: string | number | undefined): string {
  const p = Number(peso ?? 400);
  if (p >= 700) return DB_FONTES.texto700;
  if (p >= 600) return DB_FONTES.texto600;
  if (p >= 500) return DB_FONTES.texto500;
  return DB_FONTES.texto400;
}

/** A família Manrope do peso pedido (títulos e nomes: 800, 700 e 500). */
export function manropeDoPeso(peso: string | number | undefined): string {
  const p = Number(peso ?? 800);
  if (p >= 800) return DB_FONTES.titulo800;
  if (p >= 600) return DB_FONTES.titulo700;
  return DB_FONTES.titulo500;
}
