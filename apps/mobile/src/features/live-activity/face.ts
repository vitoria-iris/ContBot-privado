import { BlendMode, ImageFormat, type SkImage, Skia } from "@shopify/react-native-skia";
import { type MascotWho, mascotArt, mascotFor } from "@/agent/mascot";
import { agentLook } from "@/features/shared/logic";
import { serverUrl } from "@/lib/server";
import { FACE_LOOKS, faceFile, liveColor } from "./logic";
import { liveActivities } from "./native";

/** The face's size in pixels: the lock screen draws it at 44 points, at 3x. */
const FACE_PX = 132;

/** An agent of the app's lists as the lock screen draws it: its saved mascot, the right hand as the rainbow. */
export function liveAgentOf(agent: {
  id: string;
  name: string;
  handle: string;
  builtin?: string | null;
  appearance?: unknown;
}): MascotWho {
  const { mascot, mascotColor } = agentLook(agent);
  return {
    id: agent.id,
    name: agent.name,
    handle: agent.handle,
    builtin: agent.builtin ?? null,
    ...(mascot ? { mascot } : {}),
    ...(mascotColor ? { mascotColor } : {}),
  };
}

async function load(path: string): Promise<SkImage | null> {
  const data = await Skia.Data.fromURI(`${serverUrl()}${path}`);
  return Skia.Image.MakeImageFromEncoded(data);
}

/** The agent's mascot as a PNG (base64), layered as `Mascote` draws it; null: no face. */
export async function liveFace(agent: MascotWho): Promise<string | null> {
  try {
    const { shape, color } = mascotFor(agent);
    const art = mascotArt(shape, color);
    const surface = Skia.Surface.Make(FACE_PX, FACE_PX);
    if (!surface) return null;
    const canvas = surface.getCanvas();
    const to = Skia.XYWHRect(0, 0, FACE_PX, FACE_PX);
    const draw = (image: SkImage, paint = Skia.Paint()) =>
      canvas.drawImageRect(image, Skia.XYWHRect(0, 0, image.width(), image.height()), to, paint);
    if (art.plain) {
      const image = await load(art.plain);
      if (!image) return null;
      draw(image);
    } else {
      // Each felt piece: its color cut by the texture, the texture again in `multiply`, brightened by 1.15.
      const bright = Skia.Paint();
      bright.setColorFilter(
        Skia.ColorFilter.MakeMatrix([1.15, 0, 0, 0, 0, 0, 1.15, 0, 0, 0, 0, 0, 1.15, 0, 0, 0, 0, 0, 1, 0]),
      );
      for (const piece of art.pieces) {
        const texture = await load(piece.texture);
        if (!texture) return null;
        const tint = Skia.Paint();
        tint.setColorFilter(Skia.ColorFilter.MakeBlend(Skia.Color(piece.color), BlendMode.SrcIn));
        const felt = Skia.Paint();
        felt.setBlendMode(BlendMode.Multiply);
        canvas.saveLayer(bright);
        draw(texture, tint);
        draw(texture, felt);
        canvas.restore();
      }
      const eyes = art.details ? await load(art.details) : null;
      if (!eyes) return null;
      draw(eyes);
    }
    surface.flush();
    return surface.makeImageSnapshot().encodeToBase64(ImageFormat.PNG, 100) || null;
  } catch {
    return null;
  }
}

/** The agent's own color, as the widget reads it. */
export const liveAgentColor = (agent: MascotWho) => liveColor(mascotFor(agent).color);

/** Agents whose faces this launch already drew (with their look): a changed look draws them again. */
const drawn = new Map<string, string>();

/**
 * Leaves an agent's face in the app group for the widget, under every name the activity may ask for (each look and
 * theme: the mascot is one picture). Drawn once a launch, and again when its look changed.
 */
export async function leaveFaces(agentId: string, agent: MascotWho | null): Promise<void> {
  if (!agent) return;
  const key = JSON.stringify([mascotFor(agent), serverUrl()]);
  if (drawn.get(agentId) === key) return;
  const png = await liveFace(agent);
  // Not drawn (offline): tried again on the next update.
  if (!png) return;
  drawn.set(agentId, key);
  for (const look of FACE_LOOKS) {
    for (const dark of [true, false]) {
      const file = faceFile(agentId, look, dark);
      if (file) liveActivities.saveFace(file, png);
    }
  }
}
