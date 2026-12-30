import { useEffect, useLayoutEffect } from "react";

/**
 * SSR-safe drop-in replacement for `useLayoutEffect` that falls back to `useEffect`
 * in non-DOM environments (Node `renderToString` / `renderToStaticMarkup`).
 */
export const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;
