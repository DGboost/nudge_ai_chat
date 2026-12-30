/**
 * MIT License — @beui/agent-progress (Copyright (c) 2026 Saurabh Chauhan)
 * Source: https://beui.dev/r/agent-progress/raw | License notice: THIRD_PARTY_LICENSES.txt
 * Integrates the 1:1 `@beui/agent-progress` activity glyph, action verb, and live
 * tabular-nums timer with the collapsible step timeline and lifecycle states.
 */
import React, { useEffect, useId, useRef, useState } from "react";
import { Ban, CircleX } from "lucide-react";
import type { AgentActivityStep } from "../transport/types";
import {
  AgentProgress,
  DEFAULT_AGENT_PROGRESS_LABELS,
  type AgentProgressLabels,
  useAgentPrefersReducedMotion,
} from "./AgentProgress";

const AUTO_COLLAPSE_DELAY_MS = 900;

function resolveWorkingVerb(steps: AgentActivityStep[], statusLabel?: string): string {
  const activeStep = [...steps].reverse().find((step) => step.status === "active");
  const stepId = (activeStep?.id ?? "").toLowerCase();

  if (stepId.includes("approval")) return "승인 확인 중";
  if (stepId === "intent") return "요청 분석 중";
  if (stepId === "search" || stepId === "research") return "자료 탐색 중";
  if (stepId === "exec" || stepId === "tool") return "진단 실행 중";
  if (stepId === "plan") return "계획 수립 중";
  if (stepId === "draft" || stepId === "code") return "코드 작성 중";
  if (stepId === "review" || stepId === "verify" || stepId === "verify-deep" || stepId === "context") {
    return "내용 검증 중";
  }
  if (stepId === "compose" || stepId === "synthesize") return "답변 정리 중";

  const textSource = `${activeStep?.label ?? ""} ${statusLabel ?? ""}`.toLowerCase();
  if (/(승인|approval)/.test(textSource)) return "승인 확인 중";
  if (/(검색|탐색|출처|문서 대조|조사|search|research)/.test(textSource)) return "자료 탐색 중";
  if (/(시뮬레이션|도구|진단|번들|프로파일|실행|exec|tool)/.test(textSource)) return "진단 실행 중";
  if (/(계획|마일스톤|분해|체크리스트|plan)/.test(textSource)) return "계획 수립 중";
  if (/(코드|구현|typescript|code|draft)/.test(textSource)) return "코드 작성 중";
  if (/(검증|리뷰|검토|review|verify)/.test(textSource)) return "내용 검증 중";
  if (/(요약|정리|리포트|작성|compose|synthesize)/.test(textSource)) return "답변 정리 중";
  if (/(파악|분석|확인|인사|intent)/.test(textSource)) return "요청 분석 중";
  return "생각하는 중";
}

function TerminalCheckIcon({ animate }: { animate: boolean }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      className={`beta-activity-terminal-check${animate ? " is-animated" : ""}`}
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="6.5" className="beta-activity-terminal-check-circle" />
      <path
        d="M5.4 8.25L7.15 10L10.7 6.35"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="beta-activity-terminal-check-mark"
      />
    </svg>
  );
}

function ActivityChevronIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      className="beta-activity-chevron-svg"
      aria-hidden="true"
    >
      <path
        d="M4.5 6.25L8 9.75L11.5 6.25"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export interface AgentActivityPanelProps {
  steps: AgentActivityStep[];
  status: "working" | "complete" | "interrupted" | "error";
  statusLabel?: string;
  durationMs?: number;
  labels?: Partial<AgentProgressLabels>;
  locale?: string;
}

/**
 * Collapsible Agent Progress indicator & activity step timeline aligned 1:1 with
 * `@beui/agent-progress` (MIT License):
 * - While working: 20x20 3x3 monochrome sequential grid glyph (`0..1.12s`, `1.55s`
 *   `cubic-bezier(0.77, 0, 0.175, 1)`), calm action verb mapped from active phase,
 *   and live 100ms monospace `tabular-nums` timer (`0.0s` / `2m 31.6s`).
 * - Under `prefers-reduced-motion: reduce`: switches glyph to opacity-only breathing
 *   (`0.35 -> 0.8 -> 0.35`, zero scale/transform), retires completion settle immediately,
 *   and collapses any pending auto-collapse cleanly without ever replaying animations.
 * - On `working -> complete`: settles glyph cleanly and auto-collapses after 900ms unless
 *   manually toggled. On initial mount with `complete` (session restore / switch): renders
 *   static & collapsed with 0 animations replayed.
 * - On `interrupted` / `error`: immediately halts all progress animations and renders
 *   explicit terminal status with 0 lingering animations.
 */
export function AgentActivityPanel({
  steps,
  status,
  statusLabel,
  durationMs,
  labels,
  locale,
}: AgentActivityPanelProps) {
  const reduce = useAgentPrefersReducedMotion();
  const contentId = useId();
  const isWorking = status === "working";
  const [open, setOpen] = useState(isWorking);
  const [settleRetired, setSettleRetired] = useState(!isWorking);
  const [liveSeconds, setLiveSeconds] = useState(0);

  // Synchronous render-time latches prevent a 1-frame class drop on working -> complete
  // and guarantee settle never replays after being consumed, restored, or reduced-motion cancelled.
  const everWorkedRef = useRef(isWorking);
  const settleConsumedRef = useRef(!isWorking);
  const prevStatusRef = useRef(status);
  const userToggledRef = useRef(false);
  const pendingAutoCollapseRef = useRef(false);
  const autoCollapseTimerRef = useRef<number | null>(null);
  const disclosureRef = useRef<HTMLDivElement>(null);

  if (isWorking) {
    everWorkedRef.current = true;
    settleConsumedRef.current = false;
  }

  // Sync open, pending auto-collapse, and settle consumption across status & motion changes.
  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = status;

    if (autoCollapseTimerRef.current !== null) {
      window.clearTimeout(autoCollapseTimerRef.current);
      autoCollapseTimerRef.current = null;
    }

    if (status === "working") {
      if (prev !== "working") {
        userToggledRef.current = false;
        pendingAutoCollapseRef.current = false;
        settleConsumedRef.current = false;
        setSettleRetired(false);
        setOpen(true);
      }
      return undefined;
    }

    const canSettleComplete =
      status === "complete" && everWorkedRef.current && !settleConsumedRef.current && !settleRetired;

    if (canSettleComplete) {
      if (reduce) {
        settleConsumedRef.current = true;
        pendingAutoCollapseRef.current = false;
        setSettleRetired(true);
        if (!userToggledRef.current) {
          setOpen(false);
        }
        return undefined;
      }

      pendingAutoCollapseRef.current = !userToggledRef.current;
      autoCollapseTimerRef.current = window.setTimeout(() => {
        autoCollapseTimerRef.current = null;
        settleConsumedRef.current = true;
        setSettleRetired(true);
        if (pendingAutoCollapseRef.current && !userToggledRef.current) {
          pendingAutoCollapseRef.current = false;
          setOpen(false);
        }
      }, AUTO_COLLAPSE_DELAY_MS);
    } else if (status === "complete" && reduce) {
      if (!settleConsumedRef.current) {
        settleConsumedRef.current = true;
        setSettleRetired(true);
      }
      if (pendingAutoCollapseRef.current && !userToggledRef.current) {
        pendingAutoCollapseRef.current = false;
        setOpen(false);
      }
    } else if (status !== "complete") {
      pendingAutoCollapseRef.current = false;
      settleConsumedRef.current = true;
      setSettleRetired(true);
    }

    return () => {
      if (autoCollapseTimerRef.current !== null) {
        window.clearTimeout(autoCollapseTimerRef.current);
        autoCollapseTimerRef.current = null;
      }
    };
  }, [status, reduce, settleRetired]);

  // Live 100ms elapsed timer strictly while working (matches @beui/agent-progress).
  useEffect(() => {
    if (!isWorking) return undefined;
    const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    setLiveSeconds(0);
    const timer = window.setInterval(() => {
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      setLiveSeconds(Math.max(0, (now - startedAt) / 1000));
    }, 100);
    return () => window.clearInterval(timer);
  }, [isWorking]);

  // Apply native `inert` when collapsed so keyboard Tab focus never enters hidden steps.
  useEffect(() => {
    const el = disclosureRef.current as (HTMLDivElement & { inert?: boolean }) | null;
    if (!el) return;
    if (!open) {
      el.inert = true;
      el.setAttribute("inert", "");
    } else {
      el.inert = false;
      el.removeAttribute("inert");
    }
  }, [open]);

  const hasPersistedDuration =
    typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs >= 0;

  if (steps.length === 0 && !isWorking && !hasPersistedDuration) {
    return null;
  }

  const startedSteps = steps.filter((step) => step.status !== "pending");
  const visibleSteps = startedSteps.length > 0 || isWorking ? startedSteps : steps;

  const isStaticSummaryOnly = !isWorking && steps.length === 0 && hasPersistedDuration;

  const resolvedElapsedSeconds = isWorking
    ? liveSeconds
    : hasPersistedDuration
      ? durationMs / 1000
      : liveSeconds;

  const showTimer = isWorking || hasPersistedDuration;

  const workingVerb = resolveWorkingVerb(steps, statusLabel);
  const displayLabel = isWorking
    ? (labels?.working ?? labels?.thinking ?? workingVerb)
    : status === "error"
      ? (labels?.error ?? DEFAULT_AGENT_PROGRESS_LABELS.error)
      : status === "interrupted"
        ? (labels?.interrupted ?? DEFAULT_AGENT_PROGRESS_LABELS.interrupted)
        : (labels?.completed ?? DEFAULT_AGENT_PROGRESS_LABELS.completed);

  const terminalLabel =
    status === "complete" ? "준비됨" : status === "interrupted" ? "중단됨" : "오류";

  const handleToggle = () => {
    userToggledRef.current = true;
    pendingAutoCollapseRef.current = false;
    setOpen((current) => !current);
  };

  // Synchronous animation flags:
  // - `isSettling` is true immediately on frame 0 of working -> complete until retired or reduced.
  // - `animateSteps` stays continuously true from working through completion without any 1-frame drop.
  const canAnimate = !reduce && everWorkedRef.current && !settleConsumedRef.current && !settleRetired;
  const isSettling = status === "complete" && canAnimate;
  const animateSteps = canAnimate;

  const glyphState: "working" | "settled" | "done" = isWorking
    ? "working"
    : isSettling
      ? "settled"
      : "done";

  const tone: "working" | "done" | "interrupted" | "error" = isWorking
    ? "working"
    : status === "error"
      ? "error"
      : status === "interrupted"
        ? "interrupted"
        : "done";

  const leadingIcon =
    status === "error" ? (
      <span className="beta-activity-done-icon is-error" aria-hidden="true">
        <CircleX size={16} strokeWidth={2} />
      </span>
    ) : status === "interrupted" ? (
      <span className="beta-activity-done-icon is-interrupted" aria-hidden="true">
        <Ban size={16} strokeWidth={2} />
      </span>
    ) : undefined;

  if (isStaticSummaryOnly) {
    return (
      <section
        className={`beta-activity is-static-summary${reduce ? " is-reduced" : ""}`}
        data-status={status}
        aria-label="에이전트 진행 상태"
        aria-busy={false}
      >
        <div className="beta-activity-static-header">
          <AgentProgress
            embedded
            label={displayLabel}
            elapsedSeconds={resolvedElapsedSeconds}
            running={false}
            glyphState="done"
            leadingIcon={leadingIcon}
            tone={tone}
            showTimer
            labels={labels}
            locale={locale}
          />
        </div>
      </section>
    );
  }

  return (
    <section
      className={`beta-activity${open ? " is-open" : ""}${reduce ? " is-reduced" : ""}`}
      data-status={status}
      aria-label="에이전트 진행 상태"
      aria-busy={isWorking}
    >
      <button
        type="button"
        className="beta-activity-trigger"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={handleToggle}
      >
        <AgentProgress
          embedded
          label={displayLabel}
          elapsedSeconds={resolvedElapsedSeconds}
          running={isWorking}
          glyphState={glyphState}
          leadingIcon={leadingIcon}
          tone={tone}
          showTimer={showTimer}
          labels={labels}
          locale={locale}
        />

        <span aria-hidden="true" className="beta-activity-chevron">
          <ActivityChevronIcon />
        </span>
      </button>

      <div
        ref={disclosureRef}
        id={contentId}
        aria-hidden={!open}
        className={`beta-activity-disclosure${open ? " is-open" : ""}`}
      >
        <div className="beta-activity-disclosure-inner">
          <ol className="beta-activity-steps" aria-label="에이전트 작업 단계" aria-live="polite">
            {visibleSteps.map((step) => {
              const isStepActive = isWorking && step.status === "active";
              return (
                <li
                  key={step.id}
                  className={`beta-activity-step is-${step.status}${animateSteps ? " is-animated" : ""}`}
                >
                  <span className="beta-activity-step-gutter" aria-hidden="true">
                    <span
                      className={`beta-activity-dot${isStepActive ? " beta-activity-pixel beta-activity-pulse-dot" : ""}`}
                    />
                  </span>
                  <span className="beta-activity-step-body">
                    <span className="beta-activity-step-label">{step.label}</span>
                  </span>
                </li>
              );
            })}

            {!isWorking && (
              <li
                key={`terminal-${status}`}
                className={`beta-activity-step is-terminal is-${status}${isSettling ? " is-animated" : ""}`}
              >
                <span className="beta-activity-step-gutter" aria-hidden="true">
                  {status === "complete" ? (
                    <TerminalCheckIcon animate={isSettling} />
                  ) : status === "interrupted" ? (
                    <Ban
                      size={15}
                      strokeWidth={2}
                      className="beta-activity-terminal-icon is-interrupted"
                    />
                  ) : (
                    <CircleX
                      size={15}
                      strokeWidth={2}
                      className="beta-activity-terminal-icon is-error"
                    />
                  )}
                </span>
                <span className="beta-activity-step-body">
                  <span className="beta-activity-step-label is-terminal">{terminalLabel}</span>
                </span>
              </li>
            )}
          </ol>
        </div>
      </div>
    </section>
  );
}
