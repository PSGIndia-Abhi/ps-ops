import { useEffect, useRef, useState } from "react";

// Calls `fn` every `ms` while the browser tab is visible, and once straight away when the tab
// comes back into view. Pauses in a background tab. `fn` may change between renders.
export default function useLivePoll(fn, ms, enabled = true) {
  const fnRef = useRef(fn);
  useEffect(() => {
    fnRef.current = fn;
  }, [fn]);

  useEffect(() => {
    if (!enabled) return undefined;
    let timer = null;
    const tick = () => {
      if (document.visibilityState === "visible") fnRef.current?.();
    };
    const start = () => {
      clearInterval(timer);
      timer = setInterval(tick, ms);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        tick();
        start();
      } else {
        clearInterval(timer);
      }
    };
    start();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [ms, enabled]);
}

// Chat thread scrolling for live updates. Put `ref` on the scrolling thread element and call
// `onMessages(count)` whenever the message count changes:
// - first load, or the reader is already near the bottom -> scroll to the newest message;
// - the reader has scrolled up to read older messages -> show the "New message" pill instead.
export function useChatScroll() {
  const ref = useRef(null);
  const lastCount = useRef(0);
  const atBottom = useRef(true); // where the reader was before the new messages arrived
  const [hasNew, setHasNew] = useState(false);

  const toBottom = (smooth = true) => {
    const el = ref.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
    atBottom.current = true;
    setHasNew(false);
  };
  // Called after render with the new count; `mineLast` = the newest message is the reader's own.
  const onMessages = (count, mineLast = false) => {
    const before = lastCount.current;
    lastCount.current = count;
    if (count <= before) return;
    if (before === 0 || mineLast || atBottom.current) toBottom(before !== 0);
    else setHasNew(true);
  };
  const onScroll = () => {
    const el = ref.current;
    atBottom.current = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 90;
    if (atBottom.current && hasNew) setHasNew(false);
  };
  return { ref, hasNew, toBottom, onMessages, onScroll };
}
