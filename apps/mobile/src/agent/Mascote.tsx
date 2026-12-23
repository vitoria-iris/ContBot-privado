import { MASCOT_DEFAULT_COLORS, MASCOT_SHAPES, type MascotShape, RAINBOW_ARCS } from "@contobot/tokens/look";
import { Image } from "expo-image";
import { StyleSheet, View } from "react-native";
import { serverUrl } from "@/lib/server";

const HEX = /^#[0-9a-f]{6}$/i;

/** Below this, the form's own small picture (`{forma}-mini.png`) when its color is the default. */
const MINI_BELOW = 32;

/**
 * ContoBot's felt mascot on the phone, the web's `Mascote` (packages/ui) drawn with native views. The pictures come from
 * the server (`/mascotes`, the web app's public folder), so the app carries none of them; expo-image keeps them cached.
 * In the form's default color it is the finished render; in any other color each felt piece is its texture tinted to
 * the color, the texture again over it in `multiply` for the felt's light and fibers, brightened by 1.15 as on the web,
 * and the eyes on top. The rainbow's three arcs keep their colors; its body takes the chosen one.
 */
export function Mascote({ forma, cor, size }: { forma: MascotShape; cor?: string | null; size: number }) {
  const shape: MascotShape = (MASCOT_SHAPES as readonly string[]).includes(forma) ? forma : "nuvem";
  const base = MASCOT_DEFAULT_COLORS[shape];
  const color = cor && HEX.test(cor) ? cor.toLowerCase() : base;
  const dir = `${serverUrl()}/mascotes/${shape}/${shape}`;
  const box = { width: size, height: size };
  if (color === base) {
    return (
      <Image
        source={{ uri: size < MINI_BELOW ? `${dir}-mini.png` : `${dir}.png` }}
        style={box}
        contentFit="contain"
        cachePolicy="memory-disk"
        accessible={false}
      />
    );
  }
  const pieces =
    shape === "arco-iris"
      ? [
          ...RAINBOW_ARCS.map((c, i) => ({ texture: `${dir}-textura-${i + 1}.png`, color: c as string })),
          { texture: `${dir}-textura-4.png`, color },
        ]
      : [{ texture: `${dir}-textura.png`, color }];
  return (
    <View style={[box, styles.stage]} accessible={false}>
      {pieces.map((p) => (
        <View key={p.texture} style={[StyleSheet.absoluteFill, styles.piece]}>
          <Image
            source={{ uri: p.texture }}
            tintColor={p.color}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            cachePolicy="memory-disk"
          />
          <Image
            source={{ uri: p.texture }}
            style={[StyleSheet.absoluteFill, styles.felt]}
            contentFit="contain"
            cachePolicy="memory-disk"
          />
        </View>
      ))}
      <Image
        source={{ uri: `${dir}-detalhes.png` }}
        style={StyleSheet.absoluteFill}
        contentFit="contain"
        cachePolicy="memory-disk"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  stage: { isolation: "isolate" },
  piece: { isolation: "isolate", filter: [{ brightness: 1.15 }] },
  felt: { mixBlendMode: "multiply" },
});
