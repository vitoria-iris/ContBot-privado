import { mascotOf } from "@dougbot/tokens/look";
import type { StickerLook, StickerMood } from "@dougbot/ui/agent/stickers";
import { createContext, memo, useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { useReducedMotion } from "@/ui/theme";
import { frameClock } from "./clock";
import { useLivePaused } from "./live";
import type { AgentLookInput } from "./looks";
import { Mascote } from "./Mascote";
import type { StickerStage } from "./sticker-stage";

/** The stage of the list the stickers are in (none: they stand still). */
export const StickerStageContext = createContext<StickerStage | null>(null);

const noStage = () => () => undefined;

/** Whether the sticker that goes by `id` on its list's stage may play now. */
export function useStickerLive(id: string | undefined): boolean {
  const stage = useContext(StickerStageContext);
  return useSyncExternalStore(stage?.subscribe ?? noStage, () => Boolean(stage && id && stage.isLive(id)));
}

/** A sticker's look: the stored look plus, when the caller knows it, who the agent is (for its ContBot mascot). */
export type StickerWho = StickerLook &
  Partial<Pick<AgentLookInput, "name" | "handle" | "role" | "id" | "builtin" | "mascot" | "mascotColor" | "shape">>;

/** Each mood's loop length in ms (starts and ends at rest so stopping never jumps). */
const MOODS: Record<StickerMood, { ms: number }> = {
  wave: { ms: 800 },
  celebrate: { ms: 700 },
  love: { ms: 900 },
  deal: { ms: 1000 },
  thinking: { ms: 2200 },
  wow: { ms: 900 },
  dizzy: { ms: 1400 },
};

function StickerCanvasView({
  look,
  mood,
  size,
  seed,
  live,
  playFor,
  from,
}: {
  look: StickerWho;
  mood: StickerMood;
  size: number;
  /** Keeps stickers side by side out of step: the agent's id. */
  seed: string;
  live: boolean;
  /** Plays once, for this many seconds from when it shows, then stands still; without it, it loops. */
  playFor?: number;
  /** When that one play started on the frame clock, if before it showed here (it then goes on, not again). */
  from?: number;
}) {
  const reduced = useReducedMotion();
  const paused = useLivePaused();
  const [shownAt] = useState(() => frameClock.time());
  const start = from ?? shownAt;
  const m = MOODS[mood] ?? MOODS.wave;

  const hasAgent = Boolean(look.name || look.handle || look.mascot || look.mascotColor || look.builtin);
  const appearance =
    look.mascot || look.mascotColor ? { mascot: look.mascot, mascotColor: look.mascotColor } : undefined;
  const mascot = mascotOf(appearance, look.handle || look.name || seed, !hasAgent || look.builtin === "right_hand");

  // How many loops are left of a play-once (none once it is over); `undefined` loops for as long as it is live.
  const loops = useMemo(() => {
    if (playFor === undefined) return undefined;
    const left = start + playFor - frameClock.time();
    return left <= 0 ? 0 : Math.max(1, Math.round((left * 1000) / m.ms));
  }, [playFor, start, m.ms]);
  const moving = live && !reduced && !paused && loops !== 0;

  const p = useSharedValue(0);
  useEffect(() => {
    if (!moving) {
      cancelAnimation(p);
      p.value = 0;
      return;
    }
    // Out of step with its neighbors: the seed picks where in the loop it starts (a play-once starts at rest).
    let h = 0;
    for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
    p.value = loops === undefined ? (h % 100) / 100 : 0;
    p.value = withRepeat(withTiming(1, { duration: m.ms, easing: Easing.linear }), loops ?? -1, false);
    return () => cancelAnimation(p);
  }, [moving, loops, m.ms, seed, p]);

  const motion = useAnimatedStyle(() => {
    const a = Math.sin(p.value * 2 * Math.PI);
    const up = Math.abs(Math.sin(p.value * Math.PI));
    switch (mood) {
      case "wave":
        return { transform: [{ rotate: `${a * 9}deg` }] };
      case "celebrate":
        return { transform: [{ translateY: -up * size * 0.08 }, { scale: 1 + up * 0.04 }] };
      case "love":
        return { transform: [{ scale: 1 + up * 0.07 }] };
      case "deal":
        return { transform: [{ translateY: up * size * 0.03 }, { rotate: `${a * 3}deg` }] };
      case "thinking":
        return { transform: [{ rotate: `${a * 5}deg` }, { translateX: a * size * 0.02 }] };
      case "wow":
        return { transform: [{ scale: 1 + up * 0.1 }] };
      default:
        return { transform: [{ rotate: `${a * 12}deg` }, { translateX: a * size * 0.03 }] };
    }
  });

  return (
    <View style={{ width: size, height: size }} pointerEvents="none">
      <Animated.View style={[{ width: size, height: size, transformOrigin: "50% 90%" }, motion]}>
        <Mascote forma={mascot.shape} cor={mascot.color} size={size} />
      </Animated.View>
    </View>
  );
}

/**
 * An agent's sticker: ContBot's felt mascot (matching web's `AgentSticker`, ADR 0091) saying the mood with a small
 * motion on the UI thread. While `live` it loops, out of step with its neighbors by its seed; with reduced motion, on
 * a screen that isn't showing or with the app in the background it stands still.
 */
export const StickerCanvas = memo(
  StickerCanvasView,
  (a, b) =>
    a.mood === b.mood &&
    a.size === b.size &&
    a.seed === b.seed &&
    a.live === b.live &&
    a.playFor === b.playFor &&
    a.from === b.from &&
    a.look.color === b.look.color &&
    a.look.eyes === b.look.eyes &&
    a.look.accessory === b.look.accessory &&
    a.look.name === b.look.name &&
    a.look.handle === b.look.handle &&
    a.look.builtin === b.look.builtin &&
    a.look.mascot === b.look.mascot &&
    a.look.mascotColor === b.look.mascotColor &&
    a.look.shape === b.look.shape,
);
