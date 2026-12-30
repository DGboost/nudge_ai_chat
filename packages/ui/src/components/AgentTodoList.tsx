import React, { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, Copy, ListTodo, PanelRightOpen } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { EASE_OUT, SPRING_PRESS, SPRING_SWAP } from "../tokens/motionTokens";
import type { AgentTaskPlan, AgentTodoStatus } from "../transport/types";
import { AgentDisclosure } from "./AgentDisclosure";

function TodoHeaderIcon({ complete }: { complete: boolean }) {
  const reduce = useReducedMotion() ?? false;
  return (
    <span className="beta-todo-head-icon" aria-hidden="true">
      <AnimatePresence initial={false} mode="popLayout">
        {complete ? (
          <motion.svg
            key="done"
            viewBox="0 0 24 24"
            width={16}
            height={16}
            initial={reduce ? { opacity: 1 } : { opacity: 0, scale: 0.75 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={reduce ? { duration: 0 } : SPRING_SWAP}
            className="beta-todo-complete-svg"
          >
            <circle cx="12" cy="12" r="9" fill="currentColor" />
            <path
              d="M7.8 12.2 10.6 15 16.5 9"
              fill="none"
              stroke="var(--beui-bg)"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </motion.svg>
        ) : (
          <motion.span
            key="list"
            initial={reduce ? { opacity: 1 } : { opacity: 0, scale: 0.85 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={reduce ? { duration: 0 } : SPRING_SWAP}
            className="beta-todo-list-icon"
          >
            <ListTodo size={14} />
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}

function TodoStatusMark({ status, stepNumber }: { status: AgentTodoStatus; stepNumber: number }) {
  const reduce = useReducedMotion() ?? false;
  if (status === "pending") {
    return (
      <span className="beta-todo-step-num" aria-hidden="true">
        {stepNumber}
      </span>
    );
  }
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width={18}
      height={18}
      className={`beta-todo-status-svg is-${status}`}
    >
      <circle
        cx="12"
        cy="12"
        r="9"
        fill="currentColor"
        fillOpacity={status === "completed" ? 0.12 : 0}
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        opacity={status === "in-progress" ? 0.25 : 1}
      />
      {status === "in-progress" && (
        <motion.circle
          cx="12"
          cy="12"
          r="9"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray="36 22"
          animate={reduce ? undefined : { rotate: 360 }}
          transition={reduce ? { duration: 0 } : { duration: 1.1, repeat: Infinity, ease: "linear" }}
          style={{ transformOrigin: "12px 12px" }}
        />
      )}
      {status === "completed" && (
        <path
          d="M8 12.2 10.7 15 16.2 9.2"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {status === "cancelled" && (
        <path
          d="M9 9 15 15M15 9 9 15"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

const STATUS_SR_LABEL: Record<AgentTodoStatus, string> = {
  pending: "대기",
  "in-progress": "진행 중",
  completed: "완료",
  cancelled: "취소됨",
};

export interface AgentTodoListProps {
  plan: AgentTaskPlan;
  defaultOpen?: boolean;
  onOpenInWorkArea?: () => void;
}

/**
 * AffectUI Agent Plan card (inspired by affectui.com/components/agent-plan & screens/agent-run).
 * Elevated neutral plan card with eyebrow step count, bold title, numbered step markers,
 * detail badges, and actionable footer bar (copy markdown checklist + open in Work Area).
 */
export function AgentTodoList({ plan, defaultOpen = true, onOpenInWorkArea }: AgentTodoListProps) {
  const reduce = useReducedMotion() ?? false;
  const contentId = useId();
  const [open, setOpen] = useState(defaultOpen);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  if (!plan.items.length) return null;

  const completedCount = plan.items.filter((item) => item.status === "completed").length;
  const totalCount = plan.items.length;
  const allComplete = completedCount === totalCount;
  const hasApprovalItem = plan.items.some((item) => item.id === "approval-checkpoint");
  const hasInProgress = plan.items.some((item) => item.status === "in-progress");
  const hasCancelled = plan.items.some((item) => item.status === "cancelled");

  const footerStatusText = allComplete
    ? `모든 단계 완료 · ${completedCount}/${totalCount}`
    : hasCancelled
      ? `중단됨 · ${completedCount}/${totalCount}`
      : hasApprovalItem
        ? `승인 대기 중 · ${completedCount}/${totalCount}`
        : hasInProgress
          ? `진행 중 · ${completedCount}/${totalCount}`
          : `대기 중 · ${completedCount}/${totalCount}`;

  const footerToneClass = allComplete
    ? "is-complete"
    : hasCancelled
      ? "is-cancelled"
      : hasApprovalItem
        ? "is-waiting"
        : hasInProgress
          ? "is-running"
          : "";

  const handleCopyPlan = async () => {
    const markdown = plan.items
      .map((item) => `- [${item.status === "completed" ? "x" : " "}] ${item.title}`)
      .join("\n");
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    try {
      await navigator.clipboard.writeText(markdown);
      setCopyFailed(false);
      setCopied(true);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopied(false);
      }, 1500);
    } catch {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      setCopied(false);
      setCopyFailed(true);
    }
  };

  return (
    <section
      className="beta-todo-card"
      aria-label={plan.title || "작업 계획"}
      data-complete={allComplete ? "true" : "false"}
    >
      <div className="beta-todo-head-row">
        <button
          type="button"
          className="beta-todo-trigger"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setOpen((current) => !current)}
        >
          <span className="beta-todo-header-copy">
            <span className="beta-todo-eyebrow">
              <TodoHeaderIcon complete={allComplete} />
              <span>실행 계획 · {totalCount}단계</span>
            </span>
            <span className="beta-todo-title">{plan.title || "작업 계획"}</span>
          </span>

          <span className={`beta-todo-count${allComplete ? " is-complete" : ""}`}>
            <span className="beta-sr-only">
              총 {totalCount}개 중 {completedCount}개 완료
            </span>
            <span aria-hidden="true">
              {completedCount}/{totalCount}
            </span>
          </span>

          <motion.span
            aria-hidden="true"
            className="beta-todo-chevron"
            animate={{ rotate: open ? 180 : 0 }}
            transition={reduce ? { duration: 0 } : SPRING_SWAP}
          >
            <ChevronDown size={14} />
          </motion.span>
        </button>

        {onOpenInWorkArea && (
          <button
            type="button"
            className="beta-open-wa-inline-btn"
            aria-label="계획을 워크 에어리어에서 열기"
            title="워크 에어리어에서 열기"
            onClick={onOpenInWorkArea}
          >
            <PanelRightOpen size={13} aria-hidden="true" />
          </button>
        )}
      </div>

      <AgentDisclosure id={contentId} open={open}>
        <ol className="beta-todo-list" aria-live="polite">
          {plan.items.map((item, idx) => (
            <motion.li
              key={item.id}
              initial={reduce ? { opacity: 1 } : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={reduce ? { duration: 0 } : { duration: 0.16, ease: EASE_OUT }}
              className={`beta-todo-item is-${item.status}`}
            >
              <TodoStatusMark status={item.status} stepNumber={idx + 1} />
              <span className="beta-sr-only">{STATUS_SR_LABEL[item.status]}</span>
              <span className="beta-todo-item-body">
                <span className="beta-todo-item-title">{item.title}</span>
                {item.detail && <span className="beta-todo-item-detail">{item.detail}</span>}
              </span>
            </motion.li>
          ))}
        </ol>

        <div className="beta-todo-footer">
          <span className={`beta-todo-footer-status ${footerToneClass}`}>
            <span className="beta-todo-status-dot" aria-hidden="true" />
            <span>{footerStatusText}</span>
          </span>

          <div className="beta-todo-footer-actions">
            {copyFailed && (
              <span role="status" className="beta-copy-error-inline">
                복사 실패
              </span>
            )}
            <motion.button
              type="button"
              whileTap={reduce ? undefined : { scale: 0.96 }}
              transition={SPRING_PRESS}
              className="beta-todo-footer-btn"
              aria-label={copied ? "계획 복사 완료" : "계획 복사"}
              onClick={() => void handleCopyPlan()}
            >
              {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
              <span>{copied ? "복사됨" : "계획 복사"}</span>
            </motion.button>
          </div>
        </div>
      </AgentDisclosure>
    </section>
  );
}
