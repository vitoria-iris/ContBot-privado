import { useEffect, useState } from "react";
import { scrollerOf } from "@/lib/grid-drag";

/**
 * Close to what is on screen, with room to spare: a long conversation keeps only the frames near it. The room is around
 * the list that scrolls: around the window it counts for nothing, since the list cuts its rows first.
 */
export function useNearScreen<T extends HTMLElement>() {
  // Kept as state: the box comes only once the person runs the page, after the first effect.
  const [el, ref] = useState<T | null>(null);
  const [near, setNear] = useState(typeof IntersectionObserver !== "function");
  useEffect(() => {
    if (!el || typeof IntersectionObserver !== "function") return;
    const list = scrollerOf(el, true);
    const seen = new IntersectionObserver(([e]) => setNear(e?.isIntersecting ?? true), {
      // The document's own box is empty (the app is fixed over it): nothing would ever be near it.
      root: list === document.scrollingElement ? null : list,
      rootMargin: "600px 0px",
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, [el]);
  return { ref, near };
}
