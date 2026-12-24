import { type ReactNode, useEffect } from "react";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { useLivePaused } from "@/agent/live";
import { LOOP_TIMING, useAppInFront, useLightMotion } from "@/ui/motion/light";

/** A working agent's mascot rises and settles: light motion (a transform on the UI thread), still otherwise. */
export function MascotBob({ working, size, children }: { working: boolean; size: number; children: ReactNode }) {
  const light = useLightMotion();
  const inFront = useAppInFront();
  const paused = useLivePaused();
  const moving = working && light && inFront && !paused;
  const p = useSharedValue(0);
  useEffect(() => {
    if (!moving) return;
    p.value = withRepeat(
      withTiming(1, { ...LOOP_TIMING, duration: 700, easing: Easing.inOut(Easing.quad) }),
      -1,
      true,
      undefined,
      ReduceMotion.Never,
    );
    return () => {
      cancelAnimation(p);
      p.value = 0;
    };
  }, [moving, p]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: -p.value * size * 0.06 }] }));
  return <Animated.View style={style}>{children}</Animated.View>;
}
