"use client";

import { type KeyboardEvent, useRef, useState } from "react";

/**
 * One stop of the tab key for a whole grid of buttons; the arrow keys move
 * between them.
 */
export function useGridFocus(columns: number, count: number) {
  const [active, setActive] = useState(0);
  const grid = useRef<HTMLDivElement>(null);

  /** Whether the key was one that moves. */
  const move = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    const column = active % columns;
    const next = {
      ArrowUp: active - columns,
      ArrowDown: active + columns,
      ArrowLeft: column ? active - 1 : -1,
      ArrowRight: column < columns - 1 ? active + 1 : -1,
    }[event.key];
    if (next === undefined) return false;
    event.preventDefault();
    if (next < 0 || next >= count) return true;
    setActive(next);
    grid.current?.querySelectorAll<HTMLButtonElement>("button")[next]?.focus();
    return true;
  };

  return { active, grid, move, setActive };
}
