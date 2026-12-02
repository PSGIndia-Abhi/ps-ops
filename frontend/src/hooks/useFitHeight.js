import { useEffect } from "react";

// Sizes an element so its bottom always lands at the bottom of the window (minus `gap`), however
// far down the page it starts. Pair with `position: sticky; top: <stickyTop>px`: as the page
// scrolls, the element moves up to `stickyTop` and grows to fill the window.
// Only on screens wider than `minWidth`; below that the inline height is removed.
export default function useFitHeight(ref, { stickyTop = 16, gap = 16, min = 340, minWidth = 1101, deps = [] } = {}) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    let frame = 0;
    const fit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (window.innerWidth < minWidth) {
          el.style.height = "";
          return;
        }
        const top = Math.max(stickyTop, el.getBoundingClientRect().top);
        el.style.height = `${Math.max(min, window.innerHeight - top - gap)}px`;
      });
    };
    fit();
    window.addEventListener("resize", fit);
    window.addEventListener("scroll", fit, { passive: true, capture: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", fit);
      window.removeEventListener("scroll", fit, { capture: true });
      el.style.height = "";
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, stickyTop, gap, min, minWidth, ...deps]);
}
