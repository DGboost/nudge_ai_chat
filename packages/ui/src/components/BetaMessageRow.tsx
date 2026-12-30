import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Code2,
  Copy,
  Globe,
  Hand,
  ListTodo,
  RotateCcw,
  Sparkles,
  Terminal,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { EASE_OUT, MESSAGE_POP_UP, SPRING_PRESS, SPRING_SWAP } from "../tokens/motionTokens";
import type {
  AgentChatMessage,
  AgentCodeBlockData,
  AgentModelId,
  AgentTaskPlan,
  AgentToolResultData,
} from "../transport/types";
import { AgentActivityPanel } from "./AgentActivityPanel";
import type { AgentProgressLabels } from "./AgentProgress";
import { AgentCodeBlock } from "./AgentCodeBlock";
import { AgentTodoList } from "./AgentTodoList";
import { AgentToolResult } from "./AgentToolResult";
import { BetaCitations } from "./BetaCitations";
import { StreamingMarkdown } from "./StreamingMarkdown";

function readPrefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return Boolean(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(readPrefersReducedMotion);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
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

const MODEL_LABELS: Record<AgentModelId, string> = {
  balanced: "Balanced",
  fast: "Fast",
  deep: "Deep reasoning",
};

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" });
}

export interface BetaMessageRowProps {
  message: AgentChatMessage;
  animateUserEntrance?: boolean;
  onConsumeUserEntrance?: (messageId: string) => void;
  isLatestAssistant: boolean;
  liveStatusText?: string;
  canRegenerate: boolean;
  onRegenerate?: () => void;
  labels?: Partial<AgentProgressLabels>;
  locale?: string;
  onOpenCodeInWorkArea?: (block: AgentCodeBlockData, index: number) => void;
  onOpenPlanInWorkArea?: (plan: AgentTaskPlan) => void;
  onOpenToolInWorkArea?: (tool: AgentToolResultData, index: number) => void;
}

type WorkingAgentChipState = "active" | "done" | "waiting" | "interrupted" | "error";

interface WorkingAgentChip {
  id: string;
  label: string;
  state: WorkingAgentChipState;
  icon: typeof Sparkles;
}

const CHIP_STATE_SR_LABELS: Record<WorkingAgentChipState, string> = {
  active: "진행 중",
  done: "완료됨",
  waiting: "승인 대기",
  interrupted: "중단됨",
  error: "오류",
};

/**
 * Derives participating agent chips strictly from this message's persisted activity,
 * tools, plan, code blocks, sources, and approval/completion status (Blocking #4).
 * Never reads live composer toggles so past messages remain immutable.
 */
function deriveWorkingAgents(
  message: AgentChatMessage,
  isStreaming: boolean
): WorkingAgentChip[] {
  const steps = message.activitySteps ?? [];
  const tools = message.tools ?? [];
  const hasAnyWork =
    isStreaming ||
    steps.length > 0 ||
    tools.length > 0 ||
    Boolean(message.plan && message.plan.items.length > 0) ||
    Boolean(message.codeBlocks && message.codeBlocks.length > 0) ||
    Boolean(message.sources && message.sources.length > 0) ||
    Boolean(message.awaitingApproval);
  if (!hasAnyWork) return [];

  const chips: WorkingAgentChip[] = [];
  const isError = message.status === "error";
  const isInterrupted = message.status === "interrupted";
  const isComplete = !isStreaming && message.status === "complete";
  const hasApprovalGate =
    Boolean(message.awaitingApproval) ||
    steps.some((s) => s.id === "approval-gate") ||
    Boolean(message.plan?.items.some((item) => item.id === "approval-checkpoint"));

  const unfinishedTerminalState: WorkingAgentChipState = isError
    ? "error"
    : isInterrupted
      ? "interrupted"
      : "active";

  const orchestratorState: WorkingAgentChipState = isStreaming
    ? "active"
    : isComplete
      ? "done"
      : unfinishedTerminalState;

  chips.push({
    id: "orchestrator",
    label: "오케스트레이터",
    state: orchestratorState,
    icon: Sparkles,
  });

  if (hasApprovalGate) {
    chips.push({
      id: "approval",
      label: "승인 확인",
      state: isError ? "error" : isInterrupted ? "interrupted" : "waiting",
      icon: Hand,
    });
  }

  if (message.plan && message.plan.items.length > 0) {
    const planAllDone = message.plan.items.every((i) => i.status === "completed");
    let planState: WorkingAgentChipState;
    if (planAllDone) {
      planState = "done";
    } else if (isError) {
      planState = "error";
    } else if (isInterrupted) {
      planState = "interrupted";
    } else if (hasApprovalGate) {
      planState = "waiting";
    } else if (isStreaming) {
      planState = "active";
    } else {
      planState = "done";
    }
    chips.push({
      id: "planner",
      label: "실행 계획",
      state: planState,
      icon: ListTodo,
    });
  }

  const codeTools = tools.filter(
    (t) => t.tool === "terminal.sim" || t.tool === "metrics.sim" || t.tool === "verify.sim"
  );
  if (codeTools.length > 0) {
    const anyRunning = codeTools.some((t) => t.status === "running");
    const anyError = codeTools.some((t) => t.status === "error");
    const anyCancelled = codeTools.some((t) => t.status === "cancelled");
    const runnerState: WorkingAgentChipState = anyRunning
      ? unfinishedTerminalState
      : anyError
        ? "error"
        : anyCancelled
          ? "interrupted"
          : "done";
    chips.push({
      id: "runner",
      label: "진단 · 실행",
      state: runnerState,
      icon: Terminal,
    });
  }

  const searchTools = tools.filter((t) => t.tool === "web.search.sim" || t.kind === "search");
  const hasSources = Boolean(message.sources && message.sources.length > 0);
  if (searchTools.length > 0 || hasSources) {
    const anySearchRunning = searchTools.some((t) => t.status === "running");
    const anySearchError = searchTools.some((t) => t.status === "error");
    const anySearchCancelled = searchTools.some((t) => t.status === "cancelled");
    const researchState: WorkingAgentChipState = anySearchRunning
      ? unfinishedTerminalState
      : anySearchError
        ? "error"
        : anySearchCancelled
          ? "interrupted"
          : "done";
    chips.push({
      id: "research",
      label: "리서치",
      state: researchState,
      icon: Globe,
    });
  }

  if (message.codeBlocks && message.codeBlocks.length > 0) {
    const anyStreaming = message.codeBlocks.some((c) => c.status === "streaming");
    const anyError = message.codeBlocks.some((c) => c.status === "error");
    const anyInterrupted = message.codeBlocks.some((c) => c.status === "interrupted");
    const coderState: WorkingAgentChipState = anyStreaming
      ? unfinishedTerminalState
      : anyError
        ? "error"
        : anyInterrupted
          ? "interrupted"
          : "done";
    chips.push({
      id: "coder",
      label: "코드 생성",
      state: coderState,
      icon: Code2,
    });
  }

  return chips;
}

/**
 * Editorial agent-chat message row:
 * - Right-aligned high-contrast asymmetric user bubble (beui.dev/components/agents/message geometry).
 * - Borderless left-aligned editorial assistant column with inline 3x3 thinking toggle,
 *   dynamic participating agent pill row, structured artifacts, and quiet action footer.
 */
export function BetaMessageRow({
  message,
  animateUserEntrance = false,
  onConsumeUserEntrance,
  isLatestAssistant,
  liveStatusText,
  canRegenerate,
  onRegenerate,
  labels,
  locale,
  onOpenCodeInWorkArea,
  onOpenPlanInWorkArea,
  onOpenToolInWorkArea,
}: BetaMessageRowProps) {
  const reduce = usePrefersReducedMotion();
  const animateUserEntranceOnMountRef = useRef(animateUserEntrance);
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

  const isUser = message.role === "user";

  useEffect(() => {
    if (isUser && animateUserEntrance) {
      onConsumeUserEntrance?.(message.id);
    }
  }, [isUser, animateUserEntrance, onConsumeUserEntrance, message.id]);
  const isStreaming = message.status === "streaming";
  const timeText = formatTime(message.createdAt);

  const workingAgents = useMemo(
    () => (isUser ? [] : deriveWorkingAgents(message, isStreaming)),
    [isUser, message, isStreaming]
  );

  const agentsRowLabel = useMemo(() => {
    if (isStreaming) return "작업 중인 에이전트";
    if (message.status === "error") return "오류가 발생한 에이전트 작업";
    if (message.status === "interrupted") return "중단된 에이전트 작업";
    if (
      message.awaitingApproval ||
      workingAgents.some((chip) => chip.state === "waiting")
    ) {
      return "승인 대기 중인 에이전트";
    }
    return "참여한 에이전트";
  }, [isStreaming, message.status, message.awaitingApproval, workingAgents]);

  const handleCopy = async () => {
    if (!message.content) return;
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    try {
      await navigator.clipboard.writeText(message.content);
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

  const motionProps = reduce
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.1 } }
    : {
        initial: { opacity: 0, y: 8, scale: 0.97 },
        animate: { opacity: 1, y: 0, scale: 1 },
        transition: MESSAGE_POP_UP,
      };

  const shouldAnimateUserEntrance = !reduce && animateUserEntranceOnMountRef.current;
  const userBubbleMotionProps = shouldAnimateUserEntrance
    ? {
        initial: { opacity: 0, y: 6, scale: 0.96 },
        animate: { opacity: 1, y: 0, scale: 1 },
        transition: MESSAGE_POP_UP,
      }
    : {
        initial: false as const,
        animate: { opacity: 1, y: 0, scale: 1 },
        transition: { duration: 0 },
      };

  if (isUser) {
    return (
      <article
        data-slot="message"
        data-from="user"
        data-message-id={message.id}
        aria-label="내 질문"
        className="beta-message-row is-user"
      >
        <div className="beta-user-bubble-wrap">
          <motion.div
            {...userBubbleMotionProps}
            data-slot="user-bubble"
            data-entrance-motion={shouldAnimateUserEntrance ? "animated" : "static"}
            className="beta-user-bubble"
          >
            <span className="beta-user-text">{message.content}</span>
          </motion.div>
        </div>
      </article>
    );
  }

  const activityStatus = isStreaming
    ? "working"
    : message.status === "error"
      ? "error"
      : message.status === "interrupted"
        ? "interrupted"
        : "complete";

  const showActions = !isStreaming && (Boolean(message.content) || Boolean(onRegenerate));
  const modelLabel = MODEL_LABELS[message.model] ?? "Balanced";
  // Show participating agents block for multi-role/structured turns, live streaming, or interrupted/error states;
  // omit single-chip boilerplate on trivial completed replies (e.g. "hi") for cleaner AffectUI hierarchy.
  const showWorkingAgents =
    workingAgents.length >= 2 ||
    (workingAgents.length > 0 &&
      (isStreaming || message.status === "error" || message.status === "interrupted"));
  const hasAnswerBlock =
    Boolean(message.content) ||
    message.status === "interrupted" ||
    message.status === "error" ||
    showActions;

  const hasPersistedActivityDuration =
    typeof message.activityDurationMs === "number" &&
    Number.isFinite(message.activityDurationMs) &&
    message.activityDurationMs >= 0;
  const showActivityPanel =
    isStreaming ||
    Boolean(message.activitySteps && message.activitySteps.length > 0) ||
    hasPersistedActivityDuration;

  return (
    <motion.article
      {...motionProps}
      data-slot="message"
      data-from="assistant"
      data-state={message.status}
      data-message-id={message.id}
      aria-label="AI 답변"
      aria-busy={isStreaming}
      style={{ transformOrigin: "0% 100%" }}
      className="beta-message-row is-assistant"
    >
      <div className="beta-assistant-column">
        {showActivityPanel && (
          <AgentActivityPanel
            steps={message.activitySteps ?? []}
            status={activityStatus}
            statusLabel={liveStatusText}
            durationMs={message.activityDurationMs}
            labels={labels}
            locale={locale}
          />
        )}

        {showWorkingAgents && (
          <section className="beta-agents-working" aria-label={agentsRowLabel}>
            <span className="beta-agents-working-label">{agentsRowLabel}</span>
            <ul className="beta-agents-working-pills">
              {workingAgents.map((chip) => {
                const ChipIcon = chip.icon;
                const stateSrLabel = CHIP_STATE_SR_LABELS[chip.state];
                return (
                  <li
                    key={chip.id}
                    data-agent-id={chip.id}
                    data-agent-state={chip.state}
                    className={`beta-agent-pill is-${chip.state}${isLatestAssistant && chip.state === "active" ? " is-live" : ""}`}
                  >
                    <ChipIcon size={12} aria-hidden="true" />
                    <span>{chip.label}</span>
                    <span className="beta-sr-only"> ({stateSrLabel})</span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {message.plan && message.plan.items.length > 0 && (
          <AgentTodoList
            plan={message.plan}
            defaultOpen
            onOpenInWorkArea={
              onOpenPlanInWorkArea ? () => onOpenPlanInWorkArea(message.plan!) : undefined
            }
          />
        )}

        {message.tools && message.tools.length > 0 && (
          <div className="beta-tool-stack">
            {message.tools.map((tool, toolIdx) => (
              <AgentToolResult
                key={`${tool.id}-${toolIdx}`}
                tool={tool}
                collapseOnComplete
                onOpenInWorkArea={
                  onOpenToolInWorkArea ? () => onOpenToolInWorkArea(tool, toolIdx) : undefined
                }
              />
            ))}
          </div>
        )}

        {message.codeBlocks && message.codeBlocks.length > 0 && (
          <div className="beta-code-stack">
            {message.codeBlocks.map((block, blockIdx) => (
              <AgentCodeBlock
                key={`${block.id}-${blockIdx}`}
                code={block.code}
                language={block.language}
                filename={block.filename}
                status={block.status}
                highlightLines={block.highlightLines}
                onOpenInWorkArea={
                  onOpenCodeInWorkArea ? () => onOpenCodeInWorkArea(block, blockIdx) : undefined
                }
              />
            ))}
          </div>
        )}

        {hasAnswerBlock && (
          <section className="beta-answer-card" data-state={message.status} aria-label="AI 답변 본문">
            <div className="beta-streaming-surface" data-state={message.status}>
              {message.content ? (
                <StreamingMarkdown
                  content={message.content}
                  status={message.status}
                  isStreaming={isStreaming}
                />
              ) : null}

              {message.status === "interrupted" && (
                <p className="beta-message-notice">
                  응답 생성을 중단했습니다.{message.content ? " (일부 생성된 답변)" : ""}
                </p>
              )}

              {message.status === "error" && (
                <p role="alert" className="beta-message-notice is-error">
                  {message.errorMessage || "답변을 생성하지 못했습니다. 다시 시도해 주세요."}
                </p>
              )}
            </div>

            <AnimatePresence initial={false}>
              {showActions && (
                <motion.div
                  initial={reduce ? { opacity: 0 } : { opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: reduce ? 0.08 : 0.18, ease: EASE_OUT }}
                  className="beta-response-footer"
                >
                  <div className="beta-response-actions" role="group" aria-label="답변 동작">
                    {message.content && (
                      <motion.button
                        type="button"
                        whileTap={reduce ? undefined : { scale: 0.94 }}
                        transition={SPRING_PRESS}
                        className="beta-action-btn"
                        onClick={() => void handleCopy()}
                        aria-label={copied ? "답변 복사 완료" : "답변 복사"}
                        title={copied ? "복사됨" : "복사"}
                      >
                        <AnimatePresence mode="popLayout" initial={false}>
                          <motion.span
                            key={copied ? "copied" : "copy"}
                            initial={
                              reduce ? { opacity: 1 } : { opacity: 0, scale: 0.75, filter: "blur(2px)" }
                            }
                            animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
                            exit={
                              reduce ? { opacity: 0 } : { opacity: 0, scale: 0.75, filter: "blur(2px)" }
                            }
                            transition={reduce ? { duration: 0 } : SPRING_SWAP}
                            className="beta-action-icon"
                          >
                            {copied ? (
                              <Check size={14} strokeWidth={2.2} />
                            ) : (
                              <Copy size={14} strokeWidth={1.8} />
                            )}
                          </motion.span>
                        </AnimatePresence>
                      </motion.button>
                    )}

                    {canRegenerate && onRegenerate && (
                      <motion.button
                        type="button"
                        whileTap={reduce ? undefined : { scale: 0.94 }}
                        transition={SPRING_PRESS}
                        className="beta-action-btn"
                        onClick={onRegenerate}
                        aria-label="답변 다시 생성"
                        title="답변 다시 생성"
                      >
                        <RotateCcw size={14} strokeWidth={1.8} />
                      </motion.button>
                    )}
                  </div>

                  <div className="beta-message-meta">
                    {timeText && <span>{timeText}</span>}
                    <span>{modelLabel}</span>
                    {copyFailed && <span className="beta-meta-error">복사 실패</span>}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </section>
        )}

        {!isStreaming && message.sources && message.sources.length > 0 && (
          <BetaCitations sources={message.sources} defaultOpen />
        )}
      </div>
    </motion.article>
  );
}
