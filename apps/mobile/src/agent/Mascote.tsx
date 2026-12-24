import type { MascotShape } from "@contobot/tokens/look";
import { Image } from "expo-image";
import { StyleSheet, View } from "react-native";
import { serverUrl } from "@/lib/server";
import { mascotArt } from "./mascot";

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
  const art = mascotArt(forma, cor);
  const server = serverUrl();
  const box = { width: size, height: size };
  if (art.plain) {
    return (
      <Image
        source={{ uri: `${server}${size < MINI_BELOW ? art.mini : art.plain}` }}
        style={box}
        contentFit="contain"
        cachePolicy="memory-disk"
        accessible={false}
      />
    );
  }
  return (
    <View style={[box, styles.stage]} accessible={false}>
      {art.pieces.map((p) => (
        <View key={p.texture} style={[StyleSheet.absoluteFill, styles.piece]}>
          <Image
            source={{ uri: `${server}${p.texture}` }}
            tintColor={p.color}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            cachePolicy="memory-disk"
          />
          <Image
            source={{ uri: `${server}${p.texture}` }}
            style={[StyleSheet.absoluteFill, styles.felt]}
            contentFit="contain"
            cachePolicy="memory-disk"
          />
        </View>
      ))}
      <Image
        source={{ uri: `${server}${art.details}` }}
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
