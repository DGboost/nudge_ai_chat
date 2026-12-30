import React from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { AgentCodeBlockStatus, AgentMessageStatus } from "../transport/types";
import { AgentCodeBlock } from "./AgentCodeBlock";

const DATA_IMAGE = /^data:image\/[a-zA-Z+.-]+;base64,[A-Za-z0-9+/=]+$/;
const ENCODED_BACKSLASH = /%5c/i;
const ENCODED_CONTROL_CHAR = /%(?:0[0-9a-f]|1[0-9a-f]|7f)/i;

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Safe URL filter: blocks control characters, backslashes (`/\evil.com`, `\`, `/%5C`),
 * protocol-relative `//`, javascript:/vbscript:/data: links, and credentialed URLs.
 */
export function sanitizeAgentUrl(value: string, key?: string): string {
  const trimmed = (value || "").trim();
  if (!trimmed) return "";
  if (hasControlChars(trimmed) || ENCODED_CONTROL_CHAR.test(trimmed)) return "";
  if (key === "src" && DATA_IMAGE.test(trimmed)) return trimmed;
  if (trimmed.startsWith("/")) {
    if (
      trimmed.startsWith("//") ||
      trimmed.startsWith("/\\") ||
      trimmed.includes("\\") ||
      ENCODED_BACKSLASH.test(trimmed)
    ) {
      return "";
    }
    return trimmed;
  }
  if (trimmed.includes("\\")) return "";
  try {
    const parsed = new URL(trimmed);
    if (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      !parsed.username &&
      !parsed.password
    ) {
      return trimmed;
    }
  } catch {
    return "";
  }
  return "";
}

export interface FencedCodeBlockMeta {
  index: number;
  startLine: number;
  language: string;
  closed: boolean;
}

export interface MarkdownNodePosition {
  start?: { line?: number; column?: number; offset?: number };
  end?: { line?: number; column?: number; offset?: number };
}

export interface InspectedCodeBlockMeta {
  kind: "fenced" | "non-fenced";
  closed: boolean;
}

type ContainerSegment =
  | { kind: "blockquote" }
  | { kind: "list"; indent: number };

/**
 * Consumes an ordered sequence of container segments (`blockquote` and `list` indent)
 * from `line`. Returns the remaining text ONLY when EVERY container segment matches in exact
 * order and depth; returns `null` if the line is shallower or violates container ordering.
 */
function stripExactContainers(line: string, containers: ContainerSegment[]): string | null {
  let rest = line;
  for (const segment of containers) {
    if (segment.kind === "blockquote") {
      const match = /^[ ]{0,3}>[ ]?/.exec(rest);
      if (!match) return null;
      rest = rest.slice(match[0].length);
    } else {
      let consumed = 0;
      let idx = 0;
      while (consumed < segment.indent && idx < rest.length) {
        if (rest[idx] === " ") {
          consumed += 1;
          idx += 1;
        } else if (rest[idx] === "\t") {
          consumed += 4 - (consumed % 4);
          idx += 1;
        } else {
          break;
        }
      }
      if (consumed < segment.indent) return null;
      rest = rest.slice(idx);
    }
  }
  return rest;
}

/**
 * Strips nested blockquote (`>`) and list marker (`-`, `*`, `+`, `1.`, `1)`) prefixes
 * from a line, returning the stripped remainder and the EXACT ordered container segments.
 */
function stripContainerPrefixes(line: string): {
  rest: string;
  containers: ContainerSegment[];
} {
  let rest = line;
  const containers: ContainerSegment[] = [];

  while (true) {
    const bq = /^[ ]{0,3}>[ ]?/.exec(rest);
    if (bq) {
      rest = rest.slice(bq[0].length);
      containers.push({ kind: "blockquote" });
      continue;
    }
    const list = /^([ ]{0,3}(?:[-*+]|\d{1,9}[.)])(?:[ ]{1,4}|\t|$))/.exec(rest);
    if (list) {
      containers.push({ kind: "list", indent: list[1].length });
      rest = rest.slice(list[1].length);
      continue;
    }
    // Continuation indent preceding a nested blockquote or list marker (e.g. `    > ~~~js`).
    const contIndent = /^([ ]{2,})(?=>|(?:[-*+]|\d{1,9}[.)])(?:[ ]|\t|$))/.exec(rest);
    if (contIndent) {
      containers.push({ kind: "list", indent: contIndent[1].length });
      rest = rest.slice(contIndent[1].length);
      continue;
    }
    break;
  }

  return { rest, containers };
}

/**
 * Computes exact ordered container segments from the container prefix preceding a code block
 * (already parsed by remark/CommonMark via `node.position.start.column`).
 */
function computeContainerContextFromPrefix(prefix: string): ContainerSegment[] {
  let rest = prefix;
  const containers: ContainerSegment[] = [];

  while (rest.length > 0) {
    const bq = /^[ ]{0,3}>[ ]?/.exec(rest);
    if (bq) {
      rest = rest.slice(bq[0].length);
      containers.push({ kind: "blockquote" });
      continue;
    }
    const list = /^([ ]*(?:[-*+]|\d{1,9}[.)])(?:[ ]+|\t|$))/.exec(rest);
    if (list) {
      containers.push({ kind: "list", indent: list[1].length });
      rest = rest.slice(list[1].length);
      continue;
    }
    const spaces = /^([ ]+)/.exec(rest);
    if (spaces) {
      containers.push({ kind: "list", indent: spaces[1].length });
      rest = rest.slice(spaces[1].length);
      continue;
    }
    break;
  }

  return containers;
}

function parseOpeningFence(
  text: string
): { char: "`" | "~"; len: number; language: string } | null {
  const openMatch = /^[ ]{0,3}(`{3,}|~{3,})([^\n]*)$/.exec(text);
  if (!openMatch) return null;
  const marker = openMatch[1];
  const fenceChar = marker[0] as "`" | "~";
  const info = openMatch[2].trim();
  // CommonMark: backtick fence info strings cannot contain backticks.
  if (fenceChar === "`" && info.includes("`")) return null;
  const langMatch = /^([a-zA-Z0-9_+-]+)/.exec(info);
  return {
    char: fenceChar,
    len: marker.length,
    language: langMatch ? langMatch[1] : "text",
  };
}

function isMatchingClosingFence(
  line: string,
  fenceChar: "`" | "~",
  fenceLen: number,
  containers: ContainerSegment[]
): boolean {
  const rest = stripExactContainers(line, containers);
  if (rest === null) return false;
  const closeRegex = new RegExp(`^[ ]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
  return closeRegex.test(rest);
}

/**
 * Inspects a rendered code block directly against the raw markdown `content` using the
 * AST `node.position` supplied by `react-markdown` (supports top-level, blockquote `>`,
 * list `-`/`*`/`+`/`1.`, and ordered composite containers like `10. > ~~~js`).
 */
export function inspectMarkdownCodeBlockAtPosition(
  markdown: string,
  position?: MarkdownNodePosition | null
): InspectedCodeBlockMeta | null {
  const startLine = position?.start?.line;
  if (typeof startLine !== "number" || startLine < 1) return null;

  const normalized = markdown.replace(/\r\n?/g, "\n");
  const allLines = normalized.split("\n");
  const startIdx = startLine - 1;
  if (startIdx >= allLines.length) return null;

  const openingLineFull = allLines[startIdx];
  const startCol = position?.start?.column;

  let openingText: string;
  let containers: ContainerSegment[];
  if (typeof startCol === "number" && startCol >= 1 && startCol <= openingLineFull.length + 1) {
    const prefix = openingLineFull.slice(0, startCol - 1);
    openingText = openingLineFull.slice(startCol - 1);
    containers = computeContainerContextFromPrefix(prefix);
  } else {
    const stripped = stripContainerPrefixes(openingLineFull);
    openingText = stripped.rest;
    containers = stripped.containers;
  }

  const openingFence = parseOpeningFence(openingText);
  if (!openingFence) {
    // Confirmed non-fenced code block (e.g., 4-space indented code block).
    return { kind: "non-fenced", closed: true };
  }

  // Extract raw block lines from AST position (offset preferred; line/column fallback).
  let sliceLines: string[];
  const startOffset = position?.start?.offset;
  const endOffset = position?.end?.offset;
  if (
    typeof startOffset === "number" &&
    typeof endOffset === "number" &&
    startOffset >= 0 &&
    endOffset >= startOffset &&
    endOffset <= markdown.length
  ) {
    sliceLines = markdown.slice(startOffset, endOffset).replace(/\r\n?/g, "\n").split("\n");
  } else {
    const rawEndLine = position?.end?.line;
    const endCol = position?.end?.column;
    const endIdx =
      typeof rawEndLine === "number" && rawEndLine >= startLine
        ? Math.min(allLines.length - 1, rawEndLine - 1)
        : allLines.length - 1;
    // end.column === 1 on a later line marks a trailing newline before the next block/marker.
    if (typeof endCol === "number" && endCol === 1 && endIdx > startIdx) {
      sliceLines = [...allLines.slice(startIdx, endIdx), ""];
    } else {
      sliceLines = allLines.slice(startIdx, endIdx + 1);
    }
  }

  // Need at least an opening line and a subsequent closing fence line.
  if (sliceLines.length < 2) {
    return { kind: "fenced", closed: false };
  }

  const lastLine = sliceLines[sliceLines.length - 1];
  const closed = isMatchingClosingFence(
    lastLine,
    openingFence.char,
    openingFence.len,
    containers
  );
  return { kind: "fenced", closed };
}

/**
 * Parses backtick/tilde fenced code blocks (including composite blockquote/list containers)
 * per CommonMark rules and reports whether each fenced block has a matching closing fence.
 */
export function analyzeMarkdownCodeFences(markdown: string): FencedCodeBlockMeta[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: FencedCodeBlockMeta[] = [];
  let openFence: {
    char: "`" | "~";
    len: number;
    language: string;
    startLine: number;
    containers: ContainerSegment[];
  } | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!openFence) {
      const { rest, containers } = stripContainerPrefixes(line);
      const parsed = parseOpeningFence(rest);
      if (parsed) {
        openFence = {
          char: parsed.char,
          len: parsed.len,
          language: parsed.language,
          startLine: i + 1,
          containers,
        };
      }
    } else if (
      isMatchingClosingFence(line, openFence.char, openFence.len, openFence.containers)
    ) {
      blocks.push({
        index: blocks.length,
        startLine: openFence.startLine,
        language: openFence.language,
        closed: true,
      });
      openFence = null;
    } else if (
      openFence.containers.length > 0 &&
      line.trim().length > 0 &&
      stripExactContainers(line, openFence.containers) === null
    ) {
      // A non-blank line at a shallower container depth exits the container without closing the fence.
      blocks.push({
        index: blocks.length,
        startLine: openFence.startLine,
        language: openFence.language,
        closed: false,
      });
      openFence = null;
      const { rest, containers } = stripContainerPrefixes(line);
      const parsed = parseOpeningFence(rest);
      if (parsed) {
        openFence = {
          char: parsed.char,
          len: parsed.len,
          language: parsed.language,
          startLine: i + 1,
          containers,
        };
      }
    }
  }

  if (openFence) {
    blocks.push({
      index: blocks.length,
      startLine: openFence.startLine,
      language: openFence.language,
      closed: false,
    });
  }

  return blocks;
}

/**
 * Resolves the `AgentCodeBlock` status for a Markdown fenced block given the parent
 * message status and whether the fence was properly closed.
 * Never returns `"complete"` ("준비됨") for an unclosed block on interrupted/error/streaming.
 */
export function resolveFencedCodeBlockStatus(
  messageStatus: AgentMessageStatus,
  closed: boolean
): AgentCodeBlockStatus {
  if (closed) return "complete";
  if (messageStatus === "streaming") return "streaming";
  if (messageStatus === "error") return "error";
  if (messageStatus === "interrupted") return "interrupted";
  return "complete";
}

function extractText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractText).join("");
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return "";
}

export interface StreamingMarkdownProps {
  content: string;
  status?: AgentMessageStatus;
  isStreaming?: boolean;
}

/**
 * Adapted from beUI's `StreamingResponse` (beui.dev/components/agents/streaming-response).
 * Renders markdown + GFM tables and routes fenced code blocks through `AgentCodeBlock`,
 * preserving accurate streaming / interrupted / error badges for top-level and nested fences.
 */
export function StreamingMarkdown({
  content,
  status,
  isStreaming = false,
}: StreamingMarkdownProps) {
  const resolvedStatus: AgentMessageStatus = status ?? (isStreaming ? "streaming" : "complete");
  const streaming = resolvedStatus === "streaming";
  const fences = analyzeMarkdownCodeFences(content);
  let fenceCursor = 0;

  return (
    <div className="beta-markdown-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        urlTransform={(url, key) => sanitizeAgentUrl(url, key)}
        components={{
          a: ({ href, children }) =>
            href ? (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="beta-md-link"
              >
                {children}
              </a>
            ) : (
              <span>{children}</span>
            ),
          table: ({ children }) => (
            <div className="beta-table-scroll">
              <table>{children}</table>
            </div>
          ),
          pre: ({ node, children }) => {
            const child = React.Children.toArray(children)[0];
            let language = "text";
            let rawCode = extractText(children);

            if (React.isValidElement<{ className?: string; children?: React.ReactNode }>(child)) {
              const cls = child.props.className || "";
              const match = /language-([a-zA-Z0-9_+-]+)/.exec(cls);
              if (match) language = match[1];
              rawCode = extractText(child.props.children);
            }

            let blockStatus: AgentCodeBlockStatus;
            if (resolvedStatus === "complete") {
              blockStatus = "complete";
            } else {
              const codeChildNode =
                node && Array.isArray(node.children) && node.children[0] && "position" in node.children[0]
                  ? (node.children[0] as { position?: MarkdownNodePosition })
                  : undefined;
              const nodePos = (node?.position ?? codeChildNode?.position) as
                | MarkdownNodePosition
                | undefined;

              const inspected = inspectMarkdownCodeBlockAtPosition(content, nodePos);
              if (inspected) {
                blockStatus =
                  inspected.kind === "non-fenced"
                    ? "complete"
                    : resolveFencedCodeBlockStatus(resolvedStatus, inspected.closed);
              } else {
                const fallbackFence = fences[fenceCursor];
                fenceCursor += 1;
                if (fallbackFence) {
                  blockStatus = resolveFencedCodeBlockStatus(resolvedStatus, fallbackFence.closed);
                } else {
                  // Safe fallback when neither AST position nor fence metadata is available:
                  // never optimistically report "complete" ("준비됨") on interrupted/error/streaming.
                  blockStatus = resolveFencedCodeBlockStatus(resolvedStatus, false);
                }
              }
            }

            return (
              <AgentCodeBlock
                code={rawCode}
                language={language}
                status={blockStatus}
              />
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
      {streaming && <span className="beta-stream-caret" aria-hidden="true" />}
    </div>
  );
}
