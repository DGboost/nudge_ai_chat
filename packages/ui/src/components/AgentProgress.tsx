/*!
 * @license MIT
 * Adapted from @beui/agent-progress (https://beui.dev/r/agent-progress/raw)
 * Third-party license notice: THIRD_PARTY_LICENSES.txt
 *
 * MIT License
 *
 * Copyright (c) 2026 Saurabh Chauhan
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import React, { useEffect, useRef, useState } from "react";

/*!
 * @license MIT — @beui/agent-progress
 * Copyright (c) 2026 Saurabh Chauhan
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 * Source: https://beui.dev/r/agent-progress/raw | Notice: THIRD_PARTY_LICENSES.txt
 */
export const AGENT_PROGRESS_GRID_CELLS = [
  { id: "top-left", delay: 0 },
  { id: "top-center", delay: 0.14 },
  { id: "top-right", delay: 0.28 },
  { id: "middle-left", delay: 0.42 },
  { id: "middle-center", delay: 0.56 },
  { id: "middle-right", delay: 0.7 },
  { id: "bottom-left", delay: 0.84 },
  { id: "bottom-center", delay: 0.98 },
  { id: "bottom-right", delay: 1.12 },
] as const;

// Settled completion stagger fits cleanly inside the 900ms auto-collapse window (480ms + 360ms = 840ms <= 900ms).
export const AGENT_PROGRESS_SETTLE_DELAYS = [
  0, 0.06, 0.12, 0.18, 0.24, 0.3, 0.36, 0.42, 0.48,
] as const;

export interface AgentProgressLabels {
  thinking: string;
  churning: string;
  /** Optional explicit override for active working progress label. */
  working?: string;
  completed: string;
  interrupted: string;
  error: string;
  inProgress: string;
  reasoning: string;
  phraseThinking: string;
  phraseReading: string;
  phraseConnecting: string;
  phraseForming: string;
}

export const DEFAULT_AGENT_PROGRESS_LABELS: AgentProgressLabels = {
  thinking: "생각하는 중…",
  churning: "처리 중",
  completed: "작업 완료",
  interrupted: "작업 중단됨",
  error: "추론 중 오류",
  inProgress: "{label}, 진행 중",
  reasoning: "추론 중",
  phraseThinking: "생각하는 중",
  phraseReading: "맥락 읽는 중",
  phraseConnecting: "세부 내용 연결 중",
  phraseForming: "응답 정리 중",
};

export interface AgentProgressProps {
  /** Verb describing the agent's current activity. */
  label?: string;
  /** Controlled elapsed time in seconds. */
  elapsedSeconds?: number;
  /** Starting time for the internal timer, in seconds. */
  initialSeconds?: number;
  /** Whether the indicator and internal timer are actively running. */
  running?: boolean;
  /** Optional BCP 47 locale tag for Intl unit formatting; omitted keeps deterministic ASCII `0.0s` / `2m 31.6s`. */
  locale?: string;
  /** Override any built-in string. `{label}` fills `inProgress`. */
  labels?: Partial<AgentProgressLabels>;
  /** Classes merged onto the root element. */
  className?: string;
  /** Visual state override for the 3x3 glyph (`working` | `settled` | `done`). */
  glyphState?: "working" | "settled" | "done";
  /** Reduced-motion override (defaults to system prefers-reduced-motion). */
  reducedMotion?: boolean;
  /** When embedded inside a button trigger, suppress nested role="status" to prevent AXTree duplication. */
  embedded?: boolean;
  /** Optional custom leading glyph (e.g. error/interrupted icon) replacing the 3x3 matrix. */
  leadingIcon?: React.ReactNode;
  /** Tone modifier for the label (`working` | `done` | `interrupted` | `error`). */
  tone?: "working" | "done" | "interrupted" | "error";
  /** Hide elapsed timer when unavailable (e.g., restored error/interrupted without duration). */
  showTimer?: boolean;
}

export function useAgentPrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return undefined;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!mq) return undefined;
    setReduced(Boolean(mq.matches));

    const onChange = (event: MediaQueryListEvent) => {
      setReduced(Boolean(event.matches));
    };
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    }
    if (typeof mq.addListener === "function") {
      mq.addListener(onChange);
      return () => mq.removeListener(onChange);
    }
    return undefined;
  }, []);

  return reduced;
}

export function formatAgentProgressElapsed(totalSeconds: number, locale?: string): string {
  const safeSeconds = Math.max(0, Number.isFinite(totalSeconds) ? totalSeconds : 0);
  const tenths = Math.round(safeSeconds * 10);
  const minutes = Math.floor(tenths / 600);
  const remainder = (tenths % 600) / 10;

  // Without a locale keep deterministic ASCII output so Node SSR and client hydration match identically.
  if (!locale) {
    const seconds = remainder.toFixed(1);
    return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
  }

  const seconds = new Intl.NumberFormat(locale, {
    style: "unit",
    unit: "second",
    unitDisplay: "narrow",
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(remainder);
  if (minutes === 0) return seconds;
  const minuteText = new Intl.NumberFormat(locale, {
    style: "unit",
    unit: "minute",
    unitDisplay: "narrow",
  }).format(minutes);
  return `${minuteText} ${seconds}`;
}

export function AgentProgress({
  label: labelProp,
  elapsedSeconds,
  initialSeconds = 0,
  running = true,
  locale,
  labels,
  className,
  glyphState,
  reducedMotion,
  embedded = false,
  leadingIcon,
  tone,
  showTimer = true,
}: AgentProgressProps) {
  const systemReduced = useAgentPrefersReducedMotion();
  const reduce = reducedMotion ?? systemReduced;
  const resolvedLabels: AgentProgressLabels = labels
    ? { ...DEFAULT_AGENT_PROGRESS_LABELS, ...labels }
    : DEFAULT_AGENT_PROGRESS_LABELS;
  const label =
    labelProp ??
    (running
      ? (labels?.working ?? labels?.thinking ?? resolvedLabels.churning)
      : tone === "error"
        ? resolvedLabels.error
        : tone === "interrupted"
          ? resolvedLabels.interrupted
          : resolvedLabels.completed);
  const [internalSeconds, setInternalSeconds] = useState<number>(initialSeconds);
  const matrixRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (elapsedSeconds !== undefined || !running) return undefined;

    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const startedAt = now - initialSeconds * 1000;
    const timer = window.setInterval(() => {
      const current = typeof performance !== "undefined" ? performance.now() : Date.now();
      setInternalSeconds(Math.max(0, (current - startedAt) / 1000));
    }, 100);

    return () => window.clearInterval(timer);
  }, [elapsedSeconds, initialSeconds, running]);

  const elapsed = elapsedSeconds ?? internalSeconds;
  const resolvedGlyphState = glyphState ?? (running ? "working" : "done");
  const resolvedTone = tone ?? (running ? "working" : "done");
  const formattedTimer = formatAgentProgressElapsed(elapsed, locale);
  const statusAriaLabel = running
    ? resolvedLabels.inProgress.replace("{label}", label)
    : showTimer
      ? `${label} ${formattedTimer}`
      : label;

  // Standard WAAPI drives the 3x3 cells with the exact @beui/agent-progress timing curve:
  // whole-cycle cubic-bezier(0.77, 0, 0.175, 1) easing across 3 linear keyframes, 1550ms,
  // 0..1120ms stagger, fill: "both", zero SSR hydration mismatch, and StrictMode-safe cancel.
  // Synchronously checks matchMedia on mount so initial prefers-reduced-motion: reduce starts
  // opacity-only from the very first animate() call without any transient scale keyframes.
  useEffect(() => {
    const matrixEl = matrixRef.current;
    if (!matrixEl || resolvedGlyphState !== "working" || leadingIcon) {
      matrixEl?.removeAttribute("data-waapi");
      return undefined;
    }

    const cellEls = Array.from(
      matrixEl.querySelectorAll<HTMLElement>(".beta-activity-matrix-cell")
    );
    if (cellEls.length === 0 || typeof cellEls[0].animate !== "function") {
      matrixEl.removeAttribute("data-waapi");
      return undefined;
    }

    const liveSystemReduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      Boolean(window.matchMedia("(prefers-reduced-motion: reduce)")?.matches);
    const effectiveReduce = reducedMotion !== undefined ? reducedMotion : reduce || liveSystemReduced;

    matrixEl.setAttribute("data-waapi", "true");
    const keyframes: Keyframe[] = effectiveReduce
      ? [{ opacity: 0.35 }, { opacity: 0.8 }, { opacity: 0.35 }]
      : [
          { opacity: 0.28, transform: "scale(0.72)" },
          { opacity: 1, transform: "scale(1)" },
          { opacity: 0.28, transform: "scale(0.72)" },
        ];

    const animations: Animation[] = [];
    cellEls.forEach((cell, idx) => {
      const delaySec = AGENT_PROGRESS_GRID_CELLS[idx]?.delay ?? 0;
      const anim = cell.animate(keyframes, {
        duration: 1550,
        delay: delaySec * 1000,
        easing: "cubic-bezier(0.77, 0, 0.175, 1)",
        iterations: Infinity,
        fill: "both",
      });
      animations.push(anim);
    });

    return () => {
      animations.forEach((anim) => anim.cancel());
      matrixEl.removeAttribute("data-waapi");
    };
  }, [resolvedGlyphState, reduce, reducedMotion, leadingIcon]);

  return (
    <span
      role={embedded ? undefined : "status"}
      aria-label={embedded ? undefined : statusAriaLabel}
      className={`beta-agent-progress is-${resolvedTone}${reduce ? " is-reduced" : ""}${className ? ` ${className}` : ""}`}
      data-running={running ? "true" : "false"}
    >
      {leadingIcon ? (
        leadingIcon
      ) : (
        <span
          ref={matrixRef}
          aria-hidden="true"
          className={`beta-activity-matrix is-${resolvedGlyphState}${reduce ? " is-reduced" : ""}`}
        >
          {AGENT_PROGRESS_GRID_CELLS.map(({ id, delay }, idx) => {
            const cellDelay =
              resolvedGlyphState === "working"
                ? `${delay}s`
                : resolvedGlyphState === "settled"
                  ? `${AGENT_PROGRESS_SETTLE_DELAYS[idx]}s`
                  : undefined;
            return (
              <span
                key={id}
                className="beta-activity-matrix-cell"
                style={
                  cellDelay !== undefined
                    ? ({
                        animationDelay: cellDelay,
                        "--beta-cell-delay": cellDelay,
                      } as React.CSSProperties)
                    : undefined
                }
              />
            );
          })}
        </span>
      )}
      <span className={`beta-activity-label is-${resolvedTone}`}>{label}</span>
      {showTimer && (
        <>
          {" "}
          <span aria-hidden={running ? true : undefined} className="beta-activity-timer">
            {formattedTimer}
          </span>
        </>
      )}
    </span>
  );
}
