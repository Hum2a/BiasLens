import { useEffect, useRef } from "react";

/** Panels open away from the button that opens them, so focus goes to the panel heading, then back again on close (PRJ-6016). */
export function usePanelFocus(contentKey: string) {
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    opener.current ??= document.activeElement;
    return () => {
      const back = opener.current;
      // React removes the panel first, so focus falls to the body only if it was inside. If the reader moved on, leave them there.
      if (document.activeElement === document.body && back instanceof HTMLElement && back.isConnected) back.focus();
    };
  }, []);

  useEffect(() => heading.current?.focus(), [contentKey]);
  return heading;
}
