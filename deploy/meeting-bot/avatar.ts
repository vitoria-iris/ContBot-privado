import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Where the ContoBot icon PNG may be: `MEETING_LOGO_PNG`, beside this file, or the web app's in a checkout. */
export function dougBotLogoPngCandidates(): string[] {
  return [
    process.env.MEETING_LOGO_PNG ?? "",
    join(import.meta.dir, "assets", "contobot-logo.png"),
    join(import.meta.dir, "..", "..", "apps", "web", "public", "mascotes", "arco-iris", "arco-iris.png"),
  ].filter(Boolean);
}

/** The first official logo PNG that exists, or null. */
export function findDougBotLogoPng(candidates: readonly string[] = dougBotLogoPngCandidates()): string | null {
  return candidates.find((p) => existsSync(p)) ?? null;
}

/**
 * Generates a static 1 FPS Y4M (640x360) virtual camera asset displaying the
 * ContoBot mark on a dark stage for `--use-file-for-fake-video-capture` (docs/adr/doug-0126-meeting-bot.md).
 *
 * The plush rainbow (`assets/contobot-logo.png`, `apps/web/public/mascotes/arco-iris/arco-iris.png` at 512 px) is
 * composited by `ffmpeg` onto a `#0a0a0a` 640x360 frame by its own transparency (docs/adr/doug-0127-meetings-hub.md).
 * When the PNG is missing, or `ffmpeg` can't read it, a procedural PPM badge (the ContoBot rainbow on a white
 * squircle) is drawn instead, so minimal containers still get a camera (~10-20 MB/h at 1 FPS).
 */

const WIDTH = 640;
const HEIGHT = 360;

const STAGE = [10, 10, 10] as const;
/** The rainbow's arches from the outside in, white between them, as in the app's icon. */
const ARCHES: readonly (readonly [radius: number, color: readonly number[]])[] = [
  [58, [245, 129, 111]],
  [47, [255, 255, 255]],
  [44, [245, 192, 74]],
  [34, [255, 255, 255]],
  [31, [79, 191, 168]],
  [22, [255, 255, 255]],
  [19, [143, 143, 224]],
];

function inRoundedRect(x: number, y: number, cx: number, cy: number, halfW: number, halfH: number, r: number) {
  const dx = Math.max(Math.abs(x - cx) - (halfW - r), 0);
  const dy = Math.max(Math.abs(y - cy) - (halfH - r), 0);
  return dx * dx + dy * dy <= r * r;
}

/** Draws a crisp 640x360 PPM buffer with the ContoBot badge centered on the dark canvas. */
export function renderDougBotCameraPpm(): Uint8Array {
  const header = Buffer.from(`P6\n${WIDTH} ${HEIGHT}\n255\n`, "ascii");
  const pixels = new Uint8Array(WIDTH * HEIGHT * 3);

  const cx = WIDTH / 2;
  const cy = HEIGHT / 2;

  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      let color: readonly number[] = STAGE;
      if (inRoundedRect(x, y, cx, cy, 72, 72, 34)) {
        color = [255, 255, 255];
        // The rainbow: each arch over the next, a half circle on straight legs, and two eyes on the last.
        for (const [radius, paint] of ARCHES) {
          const dx = Math.abs(x - cx);
          const dy = y - (cy + 4);
          if (dy <= 32 && (dy < 0 ? Math.hypot(dx, dy) : dx) <= radius) color = paint;
        }
        if (Math.hypot((Math.abs(x - cx) - 8) / 3.5, (y - (cy + 12)) / 5) <= 1) color = [16, 36, 36];
      }
      const [r = 0, g = 0, b = 0] = color;

      const idx = (y * WIDTH + x) * 3;
      pixels[idx] = r;
      pixels[idx + 1] = g;
      pixels[idx + 2] = b;
    }
  }

  const out = new Uint8Array(header.length + pixels.length);
  out.set(header, 0);
  out.set(pixels, header.length);
  return out;
}

async function ffmpeg(args: string[]): Promise<boolean> {
  try {
    const proc = Bun.spawn(["ffmpeg", "-y", "-loglevel", "error", ...args], { stdout: "ignore", stderr: "pipe" });
    return (await proc.exited) === 0;
  } catch {
    return false;
  }
}

/** The plush is scaled to this square: its transparent margins leave it about 320x230, centered on the stage. */
const LOGO_SIZE = 400;

/** `ffmpeg` arguments compositing the logo PNG onto the dark 640x360 stage as one 1 FPS Y4M frame. */
export function logoCompositeArgs(logoPng: string, targetPath: string): string[] {
  return [
    "-f",
    "lavfi",
    "-i",
    `color=c=0x0a0a0a:s=${WIDTH}x${HEIGHT}:r=1`,
    "-i",
    logoPng,
    "-filter_complex",
    `[1:v]scale=${LOGO_SIZE}:${LOGO_SIZE}:flags=lanczos,format=rgba[logo];[0:v][logo]overlay=(W-w)/2:(H-h)/2:format=auto,format=yuv420p`,
    "-frames:v",
    "1",
    "-r",
    "1",
    "-f",
    "yuv4mpegpipe",
    targetPath,
  ];
}

/**
 * Ensures a 1 FPS static `.y4m` virtual camera file exists at `targetPath`: the official logo PNG when there is one,
 * else the procedural badge. Returns null if `ffmpeg` is absent.
 */
export async function ensureDougBotLogoY4m(
  targetPath: string,
  options: { logoPng?: string | null } = {},
): Promise<string | null> {
  if (existsSync(targetPath)) return targetPath;
  mkdirSync(dirname(targetPath), { recursive: true });

  const logoPng = options.logoPng === undefined ? findDougBotLogoPng() : options.logoPng;
  if (
    logoPng &&
    existsSync(logoPng) &&
    (await ffmpeg(logoCompositeArgs(logoPng, targetPath))) &&
    existsSync(targetPath)
  ) {
    return targetPath;
  }

  const ppmPath = join(dirname(targetPath), "contobot-logo.ppm");
  writeFileSync(ppmPath, renderDougBotCameraPpm());
  const ok = await ffmpeg(["-i", ppmPath, "-vf", "format=yuv420p", "-r", "1", "-f", "yuv4mpegpipe", targetPath]);
  return ok && existsSync(targetPath) ? targetPath : null;
}
