"use client";

import { useEffect } from "react";

/** Shows something in the browser tab for as long as it is there. */
export function usePageTitle(title: string | undefined) {
  useEffect(() => {
    if (!title) return;
    const before = document.title;
    document.title = title;
    return () => {
      document.title = before;
    };
  }, [title]);
}
