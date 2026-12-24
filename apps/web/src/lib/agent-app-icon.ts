import {
  type AgentAppearance,
  MASCOT_BASE,
  MASCOT_DEFAULT_COLORS,
  type MascotShape,
  mascotEyes,
  mascotOf,
} from "@contobot/ui";

/**
 * A workspace's agent as the app icon (ADR 0179): ContoBot draws the agent's felt mascot (design/mascotes) in the form
 * and color saved in its look, on ContoBot's light stage, where the upstream drew its DougBot. The desktop app can't
 * draw: it is sent the Dock's and the windows' pictures.
 */
export interface AgentIcon {
  orgId: string;
  id: string;
  name: string;
  look: AgentAppearance;
}

/** ContoBot's stage: a light paper, a touch of the rainbow's lavender at the foot (the scenes' tile). */
const STAGE = "#EEEDF8";
const STAGE_TOP = "#FFFFFF";
/** The rainbow's arcs, outside in, as `Mascote` paints them. */
const RAINBOW_ARCS = ["#fc6e58", "#fec335", "#47ccb0"] as const;

function canvas(px: number) {
  const c = document.createElement("canvas");
  c.width = c.height = px;
  return c;
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

const mascotFor = (look: AgentAppearance, name: string | undefined) => mascotOf(look, name ?? "");

/**
 * One felt piece in `color`, as `Mascote` paints it in CSS: the color cut to the piece by its texture, the texture over
 * it in `multiply` (the felt's light and fibers), brightened by 1.15 because the textures' felt is a light gray.
 */
function feltPiece(texture: HTMLImageElement, color: string, px: number) {
  const c = canvas(px);
  const g = c.getContext("2d");
  if (!g) return c;
  g.fillStyle = color;
  g.fillRect(0, 0, px, px);
  g.globalCompositeOperation = "destination-in";
  g.drawImage(texture, 0, 0, px, px);
  g.globalCompositeOperation = "multiply";
  g.filter = "brightness(1.15)";
  g.drawImage(texture, 0, 0, px, px);
  g.filter = "none";
  g.globalCompositeOperation = "destination-in";
  g.drawImage(texture, 0, 0, px, px);
  return c;
}

/** The agent's mascot alone, `px` square, transparent around it. */
async function mascotPicture(shape: MascotShape, color: string, px: number) {
  const dir = `${MASCOT_BASE}/${shape}/${shape}`;
  const c = canvas(px);
  const g = c.getContext("2d");
  if (!g) return c;
  if (color === MASCOT_DEFAULT_COLORS[shape]) {
    const img = await loadImage(`${dir}.png`);
    if (img) g.drawImage(img, 0, 0, px, px);
    return c;
  }
  const pieces =
    shape === "arco-iris"
      ? [
          ...RAINBOW_ARCS.map((arc, i) => ({ src: `${dir}-textura-${i + 1}.png`, color: arc })),
          { src: `${dir}-textura-4.png`, color },
        ]
      : [{ src: `${dir}-textura.png`, color }];
  for (const piece of pieces) {
    const texture = await loadImage(piece.src);
    if (texture) g.drawImage(feltPiece(texture, piece.color, px), 0, 0);
  }
  const eyes = await loadImage(`${dir}-olhos-${mascotEyes(color)}.png`);
  if (eyes) g.drawImage(eyes, 0, 0, px, px);
  return c;
}

/** The icon's square scene at `px`: the stage, then the mascot, 80% of the side, centered. */
async function scene(px: number, look: AgentAppearance, name?: string) {
  const c = canvas(px);
  const g = c.getContext("2d");
  if (!g) return c;
  const ground = g.createLinearGradient(0, 0, 0, px);
  ground.addColorStop(0, STAGE_TOP);
  ground.addColorStop(1, STAGE);
  g.fillStyle = ground;
  g.fillRect(0, 0, px, px);
  const side = Math.round(px * 0.8);
  const { shape, color } = mascotFor(look, name);
  g.drawImage(await mascotPicture(shape, color, side), (px - side) / 2, (px - side) / 2, side, side);
  return c;
}

/** The picker's and the row's picture (a square; CSS rounds it like the others). */
export async function agentIconPicture(look: AgentAppearance, px = 160, name?: string) {
  return (await scene(px, look, name)).toDataURL("image/png");
}

/**
 * The tab's icon: the agent's mascot's small picture (`{forma}-mini.png`, its form in the default color; a picture a
 * favicon can load by itself, which an SVG holding another file can't).
 */
export function agentFavicon(look: AgentAppearance, _N: 16 | 32 = 32, name?: string) {
  const { shape } = mascotFor(look, name);
  return `${MASCOT_BASE}/${shape}/${shape}-mini.png`;
}

/** macOS's shape on Apple's grid (as the generator's `macLayers`): a superellipse of 824 at 100, a soft shadow under. */
function squircle(g: CanvasRenderingContext2D, px: number) {
  const u = px / 1024;
  const a = 412 * u;
  const c = 512 * u;
  g.beginPath();
  for (let i = 0; i <= 360; i++) {
    const t = (i / 360) * Math.PI * 2;
    const cos = Math.cos(t);
    const sin = Math.sin(t);
    const x = c + a * Math.sign(cos) * Math.abs(cos) ** (2 / 5);
    const y = c + a * Math.sign(sin) * Math.abs(sin) ** (2 / 5);
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.closePath();
}

const base64Of = (c: HTMLCanvasElement) => c.toDataURL("image/png").slice("data:image/png;base64,".length);

/** The pictures the desktop app keeps for an agent: the Dock's (512, macOS's shape) and the windows' (256, rounded). */
export async function agentDesktopPictures(look: AgentAppearance, name?: string) {
  const art = await scene(1024, look, name);
  const dock = canvas(512);
  const d = dock.getContext("2d");
  if (d) {
    const u = 512 / 1024;
    d.save();
    squircle(d, 512);
    d.shadowColor = "rgba(0, 0, 0, 0.3)";
    d.shadowBlur = 26 * u;
    d.shadowOffsetY = 10 * u;
    d.fillStyle = STAGE;
    d.fill();
    d.restore();
    squircle(d, 512);
    d.clip();
    d.drawImage(art, 100 * u, 100 * u, 824 * u, 824 * u);
  }
  const window = canvas(256);
  const w = window.getContext("2d");
  if (w) {
    w.beginPath();
    w.roundRect(0, 0, 256, 256, 256 * 0.22);
    w.clip();
    w.drawImage(art, 0, 0, 256, 256);
  }
  return { dock: base64Of(dock), window: base64Of(window) };
}

/** Whether two looks draw the same agent (a name or look changed on the server redraws the icon). */
export const sameAgent = (a: AgentIcon, b: AgentIcon) =>
  a.name === b.name &&
  (a.look.color ?? "") === (b.look.color ?? "") &&
  (a.look.eyes ?? "") === (b.look.eyes ?? "") &&
  (a.look.accessory ?? "") === (b.look.accessory ?? "") &&
  (a.look.shape ?? "") === (b.look.shape ?? "") &&
  (a.look.mascot ?? "") === (b.look.mascot ?? "") &&
  (a.look.mascotColor ?? "") === (b.look.mascotColor ?? "");
