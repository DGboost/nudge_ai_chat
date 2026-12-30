import React, { useId, useState } from "react";
import { ChevronDown, ExternalLink, Globe } from "lucide-react";
import { motion } from "motion/react";
import { EASE_OUT, SPRING_LAYOUT, SPRING_SWAP } from "../tokens/motionTokens";
import type { AgentCitation } from "../transport/types";
import { AgentDisclosure } from "./AgentDisclosure";
import { useAgentPrefersReducedMotion } from "./AgentProgress";
import { sanitizeAgentUrl } from "./StreamingMarkdown";

export interface BetaCitationsProps {
  sources: AgentCitation[];
  defaultOpen?: boolean;
  /** Optional base path prefix for root-relative citation URLs (defaults to ""). */
  basePath?: string;
}

/**
 * Adapted from beUI's `Citations`, `CitationStack`, and `CitationList`
 * (beui.dev/components/agents/citations).
 *
 * Renders inline citation badges + stacked summary trigger + collapsible grounded
 * reference cards with strict URL sanitization (blocks javascript:/data:/unsafe protocols).
 */
const UNSAFE_BASE_PATH_CHARS = /[\\:?#]/;
const ENCODED_UNSAFE_BASE_PATH = /%(?:5c|0[0-9a-f]|1[0-9a-f]|7f)/i;

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function sanitizeBasePath(rawBasePath: string): string | null {
  if (rawBasePath === "") return "";
  if (
    hasControlChars(rawBasePath) ||
    UNSAFE_BASE_PATH_CHARS.test(rawBasePath) ||
    ENCODED_UNSAFE_BASE_PATH.test(rawBasePath)
  ) {
    return null;
  }
  const trimmed = rawBasePath.trim();
  if (trimmed !== rawBasePath) return null;
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("//")) {
    return null;
  }
  return trimmed.replace(/\/+$/, "");
}

export function BetaCitations({ sources, defaultOpen = false, basePath = "" }: BetaCitationsProps) {
  const reduce = useAgentPrefersReducedMotion();
  const contentId = useId();
  const [open, setOpen] = useState(defaultOpen);

  if (sources.length === 0) return null;

  const normalizedBasePath = sanitizeBasePath(basePath);

  const resolveSafeHref = (raw?: string): string => {
    if (!raw) return "";
    const safe = sanitizeAgentUrl(raw);
    if (!safe) return "";
    if (!safe.startsWith("/")) return safe;
    if (normalizedBasePath === null) return "";
    const combined = `${normalizedBasePath}${safe}`;
    return sanitizeAgentUrl(combined);
  };

  return (
    <div className="beta-citations">
      <div className="beta-citations-bar">
        <button
          type="button"
          className="beta-citations-trigger"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setOpen((current) => !current)}
        >
          <span className="beta-citation-stack" aria-hidden="true">
            {sources.slice(0, 3).map((source, index) => (
              <span
                key={source.id}
                className="beta-citation-stack-dot"
                style={{ zIndex: 3 - index }}
              >
                <Globe size={10} />
              </span>
            ))}
          </span>
          <span className="beta-citations-count">참고 출처 {sources.length}건</span>
          <motion.span
            aria-hidden="true"
            className="beta-citations-chevron"
            animate={{ rotate: open ? 180 : 0 }}
            transition={reduce ? { duration: 0 } : SPRING_SWAP}
          >
            <ChevronDown size={13} />
          </motion.span>
        </button>

        {/* Inline citation badges (beUI Citation inline marker pattern) */}
        <div className="beta-citation-inline-list" aria-label="인라인 출처 요약">
          {sources.map((source, index) => {
            const safeHref = resolveSafeHref(source.href);
            const badgeText = source.domain || source.title;
            return safeHref ? (
              <a
                key={source.id}
                href={safeHref}
                target="_blank"
                rel="noopener noreferrer"
                className="beta-citation-pill"
                title={source.title}
              >
                <span className="beta-citation-pill-num">{index + 1}</span>
                <span className="beta-citation-pill-domain">{badgeText}</span>
              </a>
            ) : (
              <span key={source.id} className="beta-citation-pill is-static" title={source.title}>
                <span className="beta-citation-pill-num">{index + 1}</span>
                <span className="beta-citation-pill-domain">{badgeText}</span>
              </span>
            );
          })}
        </div>
      </div>

      <AgentDisclosure id={contentId} open={open}>
        <nav aria-label="답변 참고 출처" className="beta-citation-list">
          {sources.map((source, index) => {
            const safeHref = resolveSafeHref(source.href);
            const inner = (
              <>
                <span className="beta-citation-index" aria-hidden="true">
                  {index + 1}
                </span>
                <span className="beta-citation-body">
                  <span className="beta-citation-title-row">
                    <span className="beta-citation-title">{source.title}</span>
                    {source.section && (
                      <span className="beta-citation-section">· {source.section}</span>
                    )}
                  </span>
                  {source.domain && <span className="beta-citation-domain">{source.domain}</span>}
                  {source.snippet && (
                    <span className="beta-citation-snippet">{source.snippet}</span>
                  )}
                </span>
                {safeHref && (
                  <ExternalLink size={13} className="beta-citation-ext" aria-hidden="true" />
                )}
              </>
            );

            return (
              <motion.div
                key={source.id}
                layout={reduce ? false : "position"}
                initial={reduce ? { opacity: 1 } : { opacity: 0, y: 5 }}
                animate={{ opacity: 1, y: 0 }}
                transition={
                  reduce
                    ? { duration: 0 }
                    : { opacity: { duration: 0.16, ease: EASE_OUT }, y: SPRING_LAYOUT }
                }
              >
                {safeHref ? (
                  <a
                    href={safeHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="beta-citation-row"
                  >
                    {inner}
                  </a>
                ) : (
                  <div className="beta-citation-row is-static">{inner}</div>
                )}
              </motion.div>
            );
          })}
        </nav>
      </AgentDisclosure>
    </div>
  );
}
