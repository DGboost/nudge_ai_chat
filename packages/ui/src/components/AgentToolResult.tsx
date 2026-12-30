import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Ban,
  Braces,
  Check,
  ChevronDown,
  CircleCheck,
  CircleX,
  Copy,
  LoaderCircle,
  PanelRightOpen,
  Search,
  SquareTerminal,
  Wrench,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { SPRING_PRESS, SPRING_SWAP } from "../tokens/motionTokens";
import type { AgentToolKind, AgentToolResultData, AgentToolStatus } from "../transport/types";
import { AgentDisclosure } from "./AgentDisclosure";
import { tokenizeCodeLine } from "./syntaxHighlight";

const STATUS_LABELS: Record<AgentToolStatus, string> = {
  running: "실행 중",
  success: "완료",
  error: "오류",
  cancelled: "취소됨",
};

function ToolKindIcon({ kind }: { kind: AgentToolKind }) {
  if (kind === "terminal") return <SquareTerminal size={15} />;
  if (kind === "request") return <Braces size={15} />;
  if (kind === "search") return <Search size={15} />;
  return <Wrench size={15} />;
}

function ToolStatusIcon({ status, reduce }: { status: AgentToolStatus; reduce: boolean }) {
  if (status === "running") {
    return <LoaderCircle size={12} className={reduce ? undefined : "beta-spin"} />;
  }
  if (status === "success") return <CircleCheck size={12} />;
  if (status === "error") return <CircleX size={12} />;
  return <Ban size={12} />;
}

export interface AgentToolResultProps {
  tool: AgentToolResultData;
  defaultOpen?: boolean;
  /** Auto-collapses when transitioning from running -> success (manual toggle always works). Default: true */
  collapseOnComplete?: boolean;
  onOpenInWorkArea?: () => void;
}

/**
 * Adapted from beUI's `ToolResult` (beui.dev/components/agents/tool-result).
 * Lightweight execution disclosure with status badge, auto-collapse on completion,
 * collapsible monospace output, safe horizontal scroll, and clipboard failure feedback.
 */
export function AgentToolResult({
  tool,
  defaultOpen,
  collapseOnComplete = true,
  onOpenInWorkArea,
}: AgentToolResultProps) {
  const reduce = useReducedMotion() ?? false;
  const contentId = useId();
  const initialOpen =
    defaultOpen !== undefined ? defaultOpen : tool.status === "running" || tool.status === "error";
  const [open, setOpen] = useState(initialOpen);
  const prevStatusRef = useRef<AgentToolStatus>(tool.status);
  const copyTimerRef = useRef<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  // Auto-open while running; auto-collapse on running -> success (stay open on error).
  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = tool.status;
    if (prev !== "running" && tool.status === "running") {
      setOpen(true);
    } else if (prev === "running" && tool.status === "success" && collapseOnComplete) {
      setOpen(false);
    } else if (tool.status === "error") {
      setOpen(true);
    }
  }, [tool.status, collapseOnComplete]);

  const language = tool.language ?? (tool.kind === "request" ? "json" : "bash");
  const tokenizedLines = useMemo(
    () => tool.output.split("\n").map((line) => tokenizeCodeLine(line, language)),
    [tool.output, language]
  );

  const handleCopy = async () => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    try {
      await navigator.clipboard.writeText(tool.output);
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
    <div
      className={`beta-tool-result${open ? " is-open" : ""}`}
      data-state={tool.status}
      aria-busy={tool.status === "running"}
    >
      <button
        type="button"
        className="beta-tool-trigger"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="beta-tool-kind-icon" aria-hidden="true">
          <ToolKindIcon kind={tool.kind} />
        </span>

        <span className="beta-tool-copy">
          <span className="beta-tool-name">{tool.tool}</span>
          <span className="beta-tool-title">{tool.title}</span>
          {tool.meta && <span className="beta-tool-meta">{tool.meta}</span>}
        </span>

        <span className={`beta-tool-status is-${tool.status}`}>
          <ToolStatusIcon status={tool.status} reduce={reduce} />
          <span>{STATUS_LABELS[tool.status]}</span>
        </span>

        <motion.span
          aria-hidden="true"
          className="beta-tool-chevron"
          animate={{ rotate: open ? 180 : 0 }}
          transition={reduce ? { duration: 0 } : SPRING_SWAP}
        >
          <ChevronDown size={14} />
        </motion.span>
      </button>

      <AgentDisclosure id={contentId} open={open}>
        <div className="beta-tool-panel">
          <div className="beta-tool-output-scroll">
            <pre className="beta-tool-pre">
              <code>
                {tokenizedLines.map((tokens, lineIdx) => (
                  <span key={lineIdx} className="beta-tool-line">
                    {tokens.length > 0
                      ? tokens.map((tok, tokIdx) => (
                          <span
                            key={tokIdx}
                            className={tok.kind === "plain" ? undefined : `beta-tok-${tok.kind}`}
                          >
                            {tok.text}
                          </span>
                        ))
                      : "\u200b"}
                  </span>
                ))}
              </code>
            </pre>
          </div>

          <div className="beta-tool-panel-footer">
            {copyFailed && (
              <span role="status" className="beta-copy-error-inline">
                복사 실패
              </span>
            )}
            {onOpenInWorkArea && (
              <button
                type="button"
                className="beta-tool-copy-btn"
                aria-label="도구 결과를 워크 에어리어에서 열기"
                title="워크 에어리어에서 열기"
                onClick={onOpenInWorkArea}
              >
                <PanelRightOpen size={13} strokeWidth={1.8} aria-hidden="true" />
                <span>워크 에어리어</span>
              </button>
            )}
            <motion.button
              type="button"
              whileTap={reduce ? undefined : { scale: 0.94 }}
              transition={SPRING_PRESS}
              className="beta-tool-copy-btn"
              aria-label={
                copied ? "도구 출력 복사 완료" : copyFailed ? "도구 출력 복사 실패" : "도구 출력 복사"
              }
              title={copied ? "복사됨" : copyFailed ? "복사 실패" : "복사"}
              onClick={() => void handleCopy()}
            >
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span
                  key={copied ? "copied" : "copy"}
                  initial={reduce ? { opacity: 1 } : { opacity: 0, scale: 0.75 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.75 }}
                  transition={reduce ? { duration: 0 } : SPRING_SWAP}
                  className="beta-action-icon"
                >
                  {copied ? (
                    <Check size={13} strokeWidth={2.2} />
                  ) : (
                    <Copy size={13} strokeWidth={1.8} />
                  )}
                </motion.span>
              </AnimatePresence>
              <span>{copied ? "복사됨" : "출력 복사"}</span>
            </motion.button>
          </div>
        </div>
      </AgentDisclosure>
    </div>
  );
}
