import type { CSSProperties, KeyboardEvent, MouseEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cx } from "../cx";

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

export type EstadoMascote = "parado" | "trabalhando" | "precisa" | "dormindo";

export type CorMascote =
  | string
  | readonly [faixa1: string, faixa2: string, faixa3: string, faixa4: string];

export interface ContbotMascotProps {
  /** Forma oficial do mascote (corresponde à subpasta em design/mascotes/) */
  forma: FormaMascote;
  /** Estado emocional/operacional atual (padrão: "parado") */
  estado?: EstadoMascote;
  /** Tamanho em px (number) ou unidade CSS (ex.: "3rem"). Padrão: 48 */
  tamanho?: number | string;
  /**
   * Cor do corpo aplicada via multiply puro sobre -textura.png (~#D9D9D9),
   * sem nunca tingir -detalhes.png.
   * - Formas simples: string hex (ex.: "#159A93"). Se omitido, usa cor oficial da forma.
   * - arco-iris: tupla de 4 cores [faixa1, faixa2, faixa3, faixa4] ou 1 cor (gera degradê de 4 tons).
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

export const CONTBOT_FORMAS: readonly FormaMascote[] = [
  "arco-iris",
  "nuvem",
  "gota",
  "triangulo",
  "hexagono",
  "quadrado",
  "pentagono",
  "circulo",
  "losango",
  "estrela",
] as const;

export const CONTBOT_ESTADOS: readonly EstadoMascote[] = [
  "parado",
  "trabalhando",
  "precisa",
  "dormindo",
] as const;

const FORMA_LABELS: Record<FormaMascote, { nome: string; parado: string }> = {
  "arco-iris": { nome: "Arco-íris", parado: "parado" },
  nuvem: { nome: "Nuvem", parado: "parada" },
  gota: { nome: "Gota", parado: "parada" },
  triangulo: { nome: "Triângulo", parado: "parado" },
  hexagono: { nome: "Hexágono", parado: "parado" },
  quadrado: { nome: "Quadrado", parado: "parado" },
  pentagono: { nome: "Pentágono", parado: "parado" },
  circulo: { nome: "Círculo", parado: "parado" },
  losango: { nome: "Losango", parado: "parado" },
  estrela: { nome: "Estrela", parado: "parada" },
};

const COR_PADRAO: Record<FormaMascote, CorMascote> = {
  "arco-iris": ["#FF5A4F", "#FFB82E", "#19B89B", "#7B78E8"],
  nuvem: "#7A49E6",
  gota: "#F02875",
  triangulo: "#FFB81C",
  hexagono: "#00A896",
  quadrado: "#1E6DE6",
  pentagono: "#3C4A57",
  circulo: "#FF7A3D",
  losango: "#22C55E",
  estrela: "#0EA5E9",
};

/** Tabela oficial de aria-label em português (7 formas × 4 estados) */
export function contbotMascotAriaLabel(
  forma: FormaMascote,
  estado: EstadoMascote = "parado",
  rotulo?: string,
): string {
  const { nome, parado } = FORMA_LABELS[forma];
  const sufixo =
    estado === "parado"
      ? parado
      : estado === "trabalhando"
        ? "trabalhando"
        : estado === "precisa"
          ? "precisa de você"
          : "dormindo";
  const base = `${nome} ${sufixo}`;
  const prefixo = rotulo?.trim();
  return prefixo ? `${prefixo} · ${base}` : base;
}

/** Hash FNV-1a determinístico (SSR-safe) retornando float em [0, 1) */
function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function parseNumericSize(tamanho: number | string): number {
  if (typeof tamanho === "number") return tamanho;
  const parsed = Number.parseFloat(tamanho);
  return Number.isFinite(parsed) ? parsed : 48;
}

/** Gera 4 tons harmônicos quando o arco-íris recebe uma única cor hex */
function expandRainbowColors(cor: CorMascote | undefined): readonly [string, string, string, string] {
  if (Array.isArray(cor) && cor.length === 4) {
    return cor as readonly [string, string, string, string];
  }
  if (typeof cor === "string" && /^#[0-9a-fA-F]{6}$/.test(cor.trim())) {
    const hex = cor.trim();
    const r = Number.parseInt(hex.slice(1, 3), 16);
    const g = Number.parseInt(hex.slice(3, 5), 16);
    const b = Number.parseInt(hex.slice(5, 7), 16);
    const mix = (tr: number, tg: number, tb: number, t: number) => {
      const nr = Math.round(r + (tr - r) * t);
      const ng = Math.round(g + (tg - g) * t);
      const nb = Math.round(b + (tb - b) * t);
      return `#${nr.toString(16).padStart(2, "0")}${ng.toString(16).padStart(2, "0")}${nb.toString(16).padStart(2, "0")}`;
    };
    return [
      mix(255, 255, 255, 0.28),
      hex,
      mix(15, 23, 30, 0.18),
      mix(15, 23, 30, 0.36),
    ];
  }
  return COR_PADRAO["arco-iris"] as readonly [string, string, string, string];
}

function nextPseudoRandom(state: { value: number }): number {
  state.value = (state.value * 1664525 + 1013904223) >>> 0;
  return state.value / 4294967296;
}

const CLICK_COOLDOWN_MS = 180;
const IDLE_JUMP_EVERY_MS = 9000;

export function ContbotMascot({
  forma,
  estado = "parado",
  tamanho = 48,
  cor,
  seed,
  speed = 1,
  paused = false,
  interativo = true,
  aoClicar,
  rotulo,
  basePath = "/assets/mascotes",
  className,
}: ContbotMascotProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const lastClickRef = useRef<number>(0);
  const leanSignRef = useRef<number>(1);
  const hopTimerRef = useRef<number | null>(null);
  const blinkTimerRef = useRef<number | null>(null);
  const idleHopTimerRef = useRef<number | null>(null);

  const [isVisible, setIsVisible] = useState(true);
  const [docHidden, setDocHidden] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [isBlinking, setIsBlinking] = useState(false);
  const [hopKind, setHopKind] = useState<"none" | "idle" | "click" | "sigh">("none");
  const [hopKey, setHopKey] = useState(0);
  const [hopLean, setHopLean] = useState("0deg");
  const [hopHeight, setHopHeight] = useState("14%");
  const [trackOffset, setTrackOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [detailsFallback, setDetailsFallback] = useState(false);

  const numericSize = parseNumericSize(tamanho);
  const isMini = numericSize < 48;
  const isTinyMiniAsset = numericSize <= 32 && !cor && (estado === "parado" || estado === "precisa");
  const safeSpeed = Number.isFinite(speed) ? Math.max(0, speed) : 1;
  const normalizedSeed = useMemo(
    () => (typeof seed === "number" ? clamp01(seed) : hashSeed(rotulo?.trim() || forma)),
    [seed, rotulo, forma],
  );

  const isRunning = isVisible && !docHidden && !paused && safeSpeed > 0 && !reducedMotion;
  const cleanBase = basePath.replace(/\/+$/, "");

  // Resetar fallback de detalhes ao trocar forma ou estado
  useEffect(() => {
    setDetailsFallback(false);
  }, [forma, estado]);

  // Media query prefers-reduced-motion
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = (ev: MediaQueryListEvent) => setReducedMotion(ev.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // Pausa fora da tela (IntersectionObserver)
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setIsVisible(entry.isIntersecting);
      },
      { threshold: 0.05, rootMargin: "32px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Pausa quando a aba fica oculta
  useEffect(() => {
    if (typeof document === "undefined") return;
    const sync = () => setDocHidden(document.hidden);
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);

  // Piscar natural dessincronizado por seed (ativo em parado, trabalhando e precisa)
  useEffect(() => {
    if (blinkTimerRef.current !== null) {
      window.clearTimeout(blinkTimerRef.current);
      blinkTimerRef.current = null;
    }
    if (!isRunning || estado === "dormindo" || isTinyMiniAsset) {
      setIsBlinking(false);
      return;
    }

    const prng = { value: Math.max(1, Math.floor(normalizedSeed * 0x7fffffff)) };
    let cancelled = false;

    const triggerBlink = (isFirst: boolean) => {
      const waitMs = (isFirst ? 1200 + normalizedSeed * 4200 : 3200 + nextPseudoRandom(prng) * 3300) / safeSpeed;
      blinkTimerRef.current = window.setTimeout(() => {
        if (cancelled) return;
        setIsBlinking(true);
        const blinkDuration = 140 / safeSpeed;
        const isDouble = nextPseudoRandom(prng) < 0.15;
        window.setTimeout(() => {
          if (cancelled) return;
          setIsBlinking(false);
          if (isDouble) {
            window.setTimeout(() => {
              if (cancelled) return;
              setIsBlinking(true);
              window.setTimeout(() => {
                if (cancelled) return;
                setIsBlinking(false);
                triggerBlink(false);
              }, blinkDuration);
            }, 90 / safeSpeed);
          } else {
            triggerBlink(false);
          }
        }, blinkDuration);
      }, waitMs);
    };

    triggerBlink(true);
    return () => {
      cancelled = true;
      if (blinkTimerRef.current !== null) window.clearTimeout(blinkTimerRef.current);
    };
  }, [isRunning, estado, isTinyMiniAsset, normalizedSeed, safeSpeed]);

  // Decisão 2A: pulo ocasional em "parado" SOMENTE em >= 48px
  useEffect(() => {
    if (idleHopTimerRef.current !== null) {
      window.clearTimeout(idleHopTimerRef.current);
      idleHopTimerRef.current = null;
    }
    if (!isRunning || estado !== "parado" || isMini) return;

    let cancelled = false;
    const scheduleIdleHop = (isFirst: boolean) => {
      const baseDelay = isFirst ? normalizedSeed * IDLE_JUMP_EVERY_MS + 1500 : IDLE_JUMP_EVERY_MS;
      idleHopTimerRef.current = window.setTimeout(() => {
        if (cancelled) return;
        leanSignRef.current *= -1;
        const maxLean = forma === "arco-iris" ? 2.5 : 3;
        setHopLean(`${leanSignRef.current * maxLean}deg`);
        setHopHeight(forma === "arco-iris" ? "11%" : "14%");
        setHopKind("idle");
        setHopKey((k) => k + 1);
        hopTimerRef.current = window.setTimeout(() => {
          if (!cancelled) setHopKind("none");
        }, 850 / safeSpeed);
        scheduleIdleHop(false);
      }, baseDelay / safeSpeed);
    };

    scheduleIdleHop(true);
    return () => {
      cancelled = true;
      if (idleHopTimerRef.current !== null) window.clearTimeout(idleHopTimerRef.current);
    };
  }, [isRunning, estado, isMini, forma, normalizedSeed, safeSpeed]);

  // Limpeza de timer ao desmontar
  useEffect(() => {
    return () => {
      if (hopTimerRef.current !== null) window.clearTimeout(hopTimerRef.current);
    };
  }, []);

  // Clique interativo (Decisões 1A e 4A)
  const triggerClickReaction = useCallback(() => {
    aoClicar?.();
    if (!interativo || !isRunning) return;

    const now = performance.now();
    if (now - lastClickRef.current < CLICK_COOLDOWN_MS) return;
    lastClickRef.current = now;

    if (hopTimerRef.current !== null) {
      window.clearTimeout(hopTimerRef.current);
      hopTimerRef.current = null;
    }

    // Decisão 1A: em dormindo, micro-suspiro sonolento sem acordar
    if (estado === "dormindo") {
      setHopKind("sigh");
      setHopKey((k) => k + 1);
      hopTimerRef.current = window.setTimeout(() => setHopKind("none"), 600 / safeSpeed);
      return;
    }

    // Decisão 4A: pulo de clique com inclinação 2D (±4°, ±2.5° no arco-iris) alternando lados
    leanSignRef.current *= -1;
    const leanDeg = isMini
      ? numericSize >= 40
        ? 2
        : 0
      : forma === "arco-iris"
        ? 2.5
        : 4;
    const heightPct = isMini ? "10%" : forma === "arco-iris" ? "14%" : "18%";

    setHopLean(`${leanSignRef.current * leanDeg}deg`);
    setHopHeight(heightPct);
    setHopKind("click");
    setHopKey((k) => k + 1);

    hopTimerRef.current = window.setTimeout(() => setHopKind("none"), 870 / safeSpeed);
  }, [aoClicar, interativo, isRunning, estado, isMini, numericSize, forma, safeSpeed]);

  const handleKeyDown = useCallback(
    (ev: KeyboardEvent<HTMLDivElement>) => {
      if (!interativo && !aoClicar) return;
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        triggerClickReaction();
      }
    },
    [interativo, aoClicar, triggerClickReaction],
  );

  // Tracking sutil dos olhos no hover (apenas em parado, >= 48px, interativo e ativo)
  const handleMouseMove = useCallback(
    (ev: MouseEvent<HTMLDivElement>) => {
      if (!interativo || !isRunning || isMini || estado === "dormindo") return;
      const rect = ev.currentTarget.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = ((ev.clientX - rect.left) / rect.width - 0.5) * 2;
      const ny = ((ev.clientY - rect.top) / rect.height - 0.5) * 2;
      setTrackOffset({
        x: Math.max(-3.5, Math.min(3.5, nx * 3.5)),
        y: Math.max(-2, Math.min(2, ny * 2)),
      });
    },
    [interativo, isRunning, isMini, estado],
  );

  const handleMouseLeave = useCallback(() => {
    setTrackOffset({ x: 0, y: 0 });
  }, []);

  // Caminhos dos PNGs oficiais (Decisão 3A)
  const detailsSrc = useMemo(() => {
    if (!detailsFallback && estado === "trabalhando") {
      return `${cleanBase}/${forma}/${forma}-detalhes-trabalhando.png`;
    }
    if (!detailsFallback && estado === "dormindo") {
      return `${cleanBase}/${forma}/${forma}-detalhes-dormindo.png`;
    }
    return `${cleanBase}/${forma}/${forma}-detalhes.png`;
  }, [cleanBase, forma, estado, detailsFallback]);

  const ariaLabel = contbotMascotAriaLabel(forma, estado, rotulo);
  const sizeCss = typeof tamanho === "number" ? `${tamanho}px` : tamanho;
  const alertHeight = forma === "arco-iris" ? "6%" : "8%";

  const rootStyle = {
    "--cb-mascot-size": sizeCss,
    "--cb-mascot-speed": String(safeSpeed || 1),
    "--cb-mascot-seed": String(normalizedSeed),
    "--cb-jump-height": hopHeight,
    "--cb-jump-lean": hopLean,
    "--cb-alert-height": alertHeight,
    "--cb-track-x": `${trackOffset.x.toFixed(2)}%`,
    "--cb-track-y": `${trackOffset.y.toFixed(2)}%`,
  } as CSSProperties;

  const rigClass = cx(
    "cb-mascot__rig",
    hopKind === "idle" && "is-idle-hopping",
    hopKind === "click" && "is-click-hopping",
    hopKind === "sigh" && "is-sleep-sigh",
  );

  const rainbowColors = forma === "arco-iris" ? expandRainbowColors(cor) : null;
  const singleColor =
    forma !== "arco-iris"
      ? typeof cor === "string" && cor.trim()
        ? cor.trim()
        : (COR_PADRAO[forma] as string)
      : null;

  const isClickable = Boolean(aoClicar || interativo);

  return (
    <div
      ref={rootRef}
      role={aoClicar ? "button" : "img"}
      tabIndex={isClickable ? 0 : undefined}
      aria-label={ariaLabel}
      className={cx(
        "cb-mascot",
        `cb-mascot--${forma}`,
        `cb-mascot--${estado}`,
        isMini && "is-mini",
        interativo && "is-interactive",
        (paused || safeSpeed <= 0) && "is-paused",
        !isVisible && "is-offscreen",
        docHidden && "is-doc-hidden",
        className,
      )}
      style={rootStyle}
      onClick={isClickable ? triggerClickReaction : undefined}
      onKeyDown={isClickable ? handleKeyDown : undefined}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
    >
      <div key={hopKey} className={rigClass}>
        <div className="cb-mascot__breath">
          {isTinyMiniAsset ? (
            <img
              className="cb-mascot__img"
              src={`${cleanBase}/${forma}/${forma}-mini.png`}
              alt=""
              aria-hidden="true"
              draggable={false}
            />
          ) : (
            <>
              {/* Camadas 0 e 1: pelúcia 3D neutra + cor via multiply puro */}
              <div className="cb-mascot__body" aria-hidden="true">
                {forma === "arco-iris" && rainbowColors ? (
                  [1, 2, 3, 4].map((idx) => {
                    const src = `${cleanBase}/arco-iris/arco-iris-textura-${idx}.png`;
                    return (
                      <div key={idx} className="cb-mascot__layer">
                        <img className="cb-mascot__img" src={src} alt="" aria-hidden="true" draggable={false} />
                        <div
                          className="cb-mascot__tint"
                          style={{
                            backgroundColor: rainbowColors[idx - 1],
                            WebkitMaskImage: `url("${src}")`,
                            maskImage: `url("${src}")`,
                          }}
                        />
                      </div>
                    );
                  })
                ) : (
                  <div className="cb-mascot__layer">
                    <img
                      className="cb-mascot__img"
                      src={`${cleanBase}/${forma}/${forma}-textura.png`}
                      alt=""
                      aria-hidden="true"
                      draggable={false}
                    />
                    <div
                      className="cb-mascot__tint"
                      style={{
                        backgroundColor: singleColor ?? "#159A93",
                        WebkitMaskImage: `url("${cleanBase}/${forma}/${forma}-textura.png")`,
                        maskImage: `url("${cleanBase}/${forma}/${forma}-textura.png")`,
                      }}
                    />
                  </div>
                )}
              </div>

              {/* Camada 2: detalhes / olhos 3D por estado (nunca tingida) */}
              <div className="cb-mascot__details-wrap" aria-hidden="true">
                <div className={cx("cb-mascot__details-anim", isBlinking && "is-blinking")}>
                  <img
                    className="cb-mascot__img"
                    src={detailsSrc}
                    alt=""
                    aria-hidden="true"
                    draggable={false}
                    onError={() => {
                      if (!detailsFallback) setDetailsFallback(true);
                    }}
                  />
                </div>
              </div>
            </>
          )}
        </div>

        {/* Camada 3: overlays de estado no topo-direito */}
        <div className="cb-mascot__overlay" aria-hidden="true">
          {estado === "trabalhando" && (
            <>
              <svg className="cb-mascot__sparkle" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 2L14.5 9.5L22 12L14.5 14.5L12 22L9.5 14.5L2 12L9.5 9.5L12 2Z" />
              </svg>
              <svg className="cb-mascot__sparkle cb-mascot__sparkle--sm" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 2L14.5 9.5L22 12L14.5 14.5L12 22L9.5 14.5L2 12L9.5 9.5L12 2Z" />
              </svg>
            </>
          )}

          {estado === "precisa" && (
            <span className="cb-mascot__dot-wrap">
              <span className="cb-mascot__dot-halo" />
              <span className="cb-mascot__dot" />
            </span>
          )}

          {estado === "dormindo" && (
            <span className="cb-mascot__zzz">
              <span className="cb-mascot__z cb-mascot__z--1">Z</span>
              <span className="cb-mascot__z cb-mascot__z--2">z</span>
              <span className="cb-mascot__z cb-mascot__z--3">z</span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
