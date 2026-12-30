import React, { type CSSProperties, type ReactNode, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { EASE_OUT } from "../tokens/motionTokens";
import { useIsomorphicLayoutEffect } from "../utils/useIsomorphicLayoutEffect";

export interface AgentDisclosureProps {
  id?: string;
  open: boolean;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}

/**
 * Adapted from beUI's `AgentDisclosure` (components/agents/agent-disclosure.tsx).
 * - Immediately sets `inert` on close so keyboard Tab focus can never reach hidden controls.
 * - Collapses height smoothly to `0` while clipping via `overflow: hidden` (no blank box flash),
 *   then hides and unmounts children once the exit transition finishes (or immediately under
 *   `prefers-reduced-motion: reduce`).
 */
export function AgentDisclosure({ id, open, className, style, children }: AgentDisclosureProps) {
  const reduce = useReducedMotion() ?? false;
  const containerRef = useRef<HTMLDivElement>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const [collapsed, setCollapsed] = useState(!open);

  if (open && collapsed) {
    setCollapsed(false);
  } else if (!open && reduce && !collapsed) {
    setCollapsed(true);
  }

  useIsomorphicLayoutEffect(() => {
    const el = containerRef.current as (HTMLDivElement & { inert?: boolean }) | null;
    if (!el) return;
    if (!open) {
      el.inert = true;
      el.setAttribute("inert", "");
    } else {
      el.inert = false;
      el.removeAttribute("inert");
    }
  }, [open]);

  const isFullyClosed = !open && collapsed;

  return (
    <motion.div
      ref={containerRef}
      id={id}
      hidden={isFullyClosed}
      aria-hidden={!open}
      initial={false}
      animate={
        reduce
          ? { opacity: open ? 1 : 0, height: open ? "auto" : 0 }
          : {
              opacity: open ? 1 : 0,
              height: open ? "auto" : 0,
            }
      }
      transition={{
        duration: reduce ? 0 : open ? 0.2 : 0.14,
        ease: EASE_OUT,
      }}
      onAnimationComplete={() => {
        if (!openRef.current) setCollapsed(true);
      }}
      className={className ? `beta-disclosure ${className}` : "beta-disclosure"}
      style={{
        ...style,
        overflow: "hidden",
        pointerEvents: open ? undefined : "none",
        transformOrigin: "top",
      }}
    >
      {!isFullyClosed ? children : null}
    </motion.div>
  );
}
