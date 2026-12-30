import React, { useMemo, useRef, useState } from "react";
import { Ban, Check, CircleX, Copy, FileCode2, LoaderCircle, PanelRightOpen } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { SPRING_PRESS, SPRING_SWAP } from "../tokens/motionTokens";
import type { AgentCodeBlockStatus, AgentCodeLanguage } from "../transport/types";
import { useIsomorphicLayoutEffect } from "../utils/useIsomorphicLayoutEffect";
import { normalizeCodeLanguage, tokenizeCodeLine } from "./syntaxHighlight";

const CODE_STATUS_LABELS: Record<AgentCodeBlockStatus, string> = {
  streaming: "작성 중",
  complete: "준비됨",
  interrupted: "중단됨",
  error: "오류",
};

export interface AgentCodeBlockProps {
  code: string;
  language?: AgentCodeLanguage | string;
  filename?: string;
  status?: AgentCodeBlockStatus;
  showLineNumbers?: boolean;
  highlightLines?: number[];
  onOpenInWorkArea?: () => void;
}

/**
 * Adapted from beUI's `CodeBlock` (beui.dev/components/agents/code-block).
 * Neutral monochrome code surface with narrow-safe header, line numbers,
 * WCAG AA light & dark syntax highlighting, streaming scroll-follow,
 * terminal status handling (never shows "준비됨" on interrupted/error), and clipboard failure feedback.
 */
export function AgentCodeBlock({
  code,
  language = "typescript",
  filename,
  status = "complete",
  showLineNumbers = true,
  highlightLines = [],
  onOpenInWorkArea,
}: AgentCodeBlockProps) {
  const reduce = useReducedMotion() ?? false;
  const scrollRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  const normalizedLang = normalizeCodeLanguage(language);
  const streaming = status === "streaming";

  const highlightedSet = useMemo(() => new Set(highlightLines), [highlightLines]);

  const lines = useMemo(() => {
    const clean = code.replace(/\n$/, "");
    return clean.split("\n").map((content, idx) => ({
      lineNumber: idx + 1,
      tokens: tokenizeCodeLine(content, normalizedLang),
    }));
  }, [code, normalizedLang]);

  // Follow newly streamed code lines automatically while streaming.
  useIsomorphicLayoutEffect(() => {
    const viewport = scrollRef.current;
    if (!viewport || !streaming) return;
    if (viewport.scrollHeight <= viewport.clientHeight) return;
    if (typeof viewport.scrollTo === "function") {
      viewport.scrollTo({
        top: viewport.scrollHeight,
        behavior: reduce ? "auto" : "smooth",
      });
    } else {
      viewport.scrollTop = viewport.scrollHeight;
    }
  }, [code, streaming, reduce]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopyFailed(false);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
      setCopyFailed(true);
    }
  };

  return (
    <div className="beta-code-block" data-state={status} aria-busy={streaming}>
      <div className="beta-code-header">
        <div className="beta-code-header-left">
          <FileCode2 size={14} className="beta-code-icon" aria-hidden="true" />
          {filename ? (
            <span className="beta-code-filename" title={filename}>
              {filename}
            </span>
          ) : (
            <span className="beta-code-lang">{normalizedLang}</span>
          )}
        </div>

        <div className="beta-code-header-right">
          {filename && <span className="beta-code-lang">{normalizedLang}</span>}

          <span className={`beta-code-status is-${status}`}>
            {status === "streaming" ? (
              <LoaderCircle
                size={12}
                className={reduce ? undefined : "beta-spin"}
                aria-hidden="true"
              />
            ) : status === "complete" ? (
              <Check size={12} aria-hidden="true" />
            ) : status === "error" ? (
              <CircleX size={12} aria-hidden="true" />
            ) : (
              <Ban size={12} aria-hidden="true" />
            )}
            <span>{CODE_STATUS_LABELS[status]}</span>
          </span>

          {onOpenInWorkArea && (
            <button
              type="button"
              className="beta-code-copy-btn beta-open-wa-btn"
              aria-label="워크 에어리어에서 열기"
              title="워크 에어리어에서 열기"
              onClick={onOpenInWorkArea}
            >
              <PanelRightOpen size={13} strokeWidth={1.8} aria-hidden="true" />
            </button>
          )}

          <motion.button
            type="button"
            whileTap={reduce ? undefined : { scale: 0.94 }}
            transition={SPRING_PRESS}
            className="beta-code-copy-btn"
            aria-label={
              copied ? "코드 복사 완료" : copyFailed ? "코드 복사 실패 — 다시 시도" : "코드 복사"
            }
            title={copied ? "복사됨" : copyFailed ? "복사 실패 — 다시 시도" : "코드 복사"}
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
          </motion.button>
        </div>

        {copyFailed && (
          <div role="status" aria-live="polite" className="beta-code-copy-error-row">
            <span className="beta-copy-error-inline">복사 실패</span>
          </div>
        )}
      </div>

      <div
        ref={scrollRef}
        role={streaming ? "log" : undefined}
        aria-live={streaming ? "polite" : undefined}
        className="beta-code-scroll"
      >
        <pre className="beta-code-pre">
          <code>
            {lines.map((line) => (
              <span
                key={line.lineNumber}
                className={`beta-code-row${showLineNumbers ? " has-gutter" : ""}${
                  highlightedSet.has(line.lineNumber) ? " is-highlighted" : ""
                }`}
              >
                {showLineNumbers && (
                  <span className="beta-code-lineno" aria-hidden="true">
                    {line.lineNumber}
                  </span>
                )}
                <span className="beta-code-line">
                  {line.tokens.length > 0
                    ? line.tokens.map((tok, tokIdx) => (
                        <span
                          key={tokIdx}
                          className={tok.kind === "plain" ? undefined : `beta-tok-${tok.kind}`}
                        >
                          {tok.text}
                        </span>
                      ))
                    : "\u200b"}
                </span>
              </span>
            ))}
          </code>
        </pre>
      </div>
    </div>
  );
}
