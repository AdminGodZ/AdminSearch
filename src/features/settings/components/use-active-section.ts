"use client";

import { type MouseEvent, useEffect, useRef, useState } from "react";

/** How long the browser takes to scroll to a section, at most. */
const SCROLL_MS = 1000;
/** Where on the screen a section starts to count as the current one. */
const LINE = 0.3;

/** The section that is being read, and a way to get to another one. */
export function useActiveSection<Id extends string>(ids: readonly Id[]) {
  const [active, setActive] = useState(ids[0]);
  const heldUntilRef = useRef(0);

  useEffect(() => {
    function hold(id: string) {
      const asked = ids.find((known) => known === id);
      if (!asked) return;
      setActive(asked);
      heldUntilRef.current = performance.now() + SCROLL_MS;
    }

    function look() {
      if (performance.now() < heldUntilRef.current) return;
      const { clientHeight, scrollHeight, scrollTop } =
        document.documentElement;
      const range = scrollHeight - clientHeight;
      // Towards the end of the page the line moves down. The last sections
      // never get to the top of the screen, and still have their turn.
      const start = Math.max(0, range - clientHeight * (1 - LINE));
      const end = range > start ? (scrollTop - start) / (range - start) : 0;
      const line = clientHeight * (LINE + (1 - LINE) * Math.max(0, end) ** 2);

      setActive(
        ids.findLast((id) => {
          const section = document.getElementById(id);
          return section && section.getBoundingClientRect().top <= line;
        }) ?? ids[0],
      );
    }

    // The browser goes to the section in the address by itself.
    hold(window.location.hash.slice(1));
    look();
    window.addEventListener("scroll", look, { passive: true });
    window.addEventListener("resize", look);
    return () => {
      window.removeEventListener("scroll", look);
      window.removeEventListener("resize", look);
    };
  }, [ids]);

  function goTo(event: MouseEvent, id: Id) {
    const section = document.getElementById(id);

    if (!section || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    setActive(id);
    heldUntilRef.current = performance.now() + SCROLL_MS;
    section.scrollIntoView();
    // The next press of Tab goes on from there.
    section.focus({ preventScroll: true });
    // The back button leaves the settings, whatever was looked at.
    window.history.replaceState(null, "", `#${id}`);
  }

  return { active, goTo };
}
