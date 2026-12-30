import type { AgentCodeLanguage } from "../transport/types";

export type SyntaxTokenKind =
  | "plain"
  | "keyword"
  | "string"
  | "number"
  | "comment"
  | "type"
  | "property"
  | "operator";

export interface SyntaxToken {
  kind: SyntaxTokenKind;
  text: string;
}

const TS_KEYWORDS = new Set([
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "default",
  "else",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "from",
  "function",
  "if",
  "import",
  "in",
  "interface",
  "let",
  "new",
  "null",
  "of",
  "readonly",
  "return",
  "switch",
  "throw",
  "true",
  "try",
  "type",
  "typeof",
  "undefined",
  "var",
  "void",
  "while",
]);

const BASH_KEYWORDS = new Set([
  "npm",
  "npx",
  "node",
  "git",
  "curl",
  "cd",
  "echo",
  "export",
  "if",
  "then",
  "fi",
  "for",
  "do",
  "done",
  "run",
  "build",
  "test",
  "OK",
  "WARN",
  "ERROR",
]);

export function normalizeCodeLanguage(raw?: string): AgentCodeLanguage {
  const lower = (raw || "").trim().toLowerCase();
  if (lower === "ts" || lower === "typescript") return "typescript";
  if (lower === "tsx" || lower === "jsx") return "tsx";
  if (lower === "js" || lower === "javascript") return "javascript";
  if (lower === "sh" || lower === "shell" || lower === "bash" || lower === "zsh") return "bash";
  if (lower === "json" || lower === "jsonc") return "json";
  if (lower === "css" || lower === "scss") return "css";
  if (lower === "diff" || lower === "patch") return "diff";
  return "text";
}

/**
 * Lightweight, deterministic single-line syntax tokenizer (zero external runtime dependencies).
 * Produces semantic token classes styled with WCAG AA (>= 4.5:1) colors in light and dark themes.
 */
export function tokenizeCodeLine(line: string, language: AgentCodeLanguage): SyntaxToken[] {
  if (!line) return [];
  if (language === "text") return [{ kind: "plain", text: line }];

  if (language === "diff") {
    if (line.startsWith("+")) return [{ kind: "string", text: line }];
    if (line.startsWith("-")) return [{ kind: "keyword", text: line }];
    if (line.startsWith("@@")) return [{ kind: "type", text: line }];
    return [{ kind: "plain", text: line }];
  }

  const tokens: SyntaxToken[] = [];
  const regex =
    language === "json"
      ? /("(?:\\.|[^"\\])*")\s*:|("(?:\\.|[^"\\])*")|\b(true|false|null)\b|\b(-?\d+(?:\.\d+)?)\b/g
      : language === "bash"
        ? /(#.*$)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(--?[a-zA-Z0-9-]+)|(\$\s)|\b([A-Za-z_][\w-]*)\b|\b(\d+(?:\.\d+)?(?:ms|s|kB|MB|%)?)\b/g
        : /(\/\/.*$)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b([A-Z][A-Za-z0-9_]*)\b|\b([a-z_$][A-Za-z0-9_$]*)\b|\b(\d+(?:\.\d+)?)\b/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: "plain", text: line.slice(lastIndex, match.index) });
    }

    if (language === "json") {
      if (match[1]) {
        tokens.push({ kind: "property", text: match[1] });
        tokens.push({ kind: "operator", text: line.slice(match.index + match[1].length, regex.lastIndex) });
      } else if (match[2]) {
        tokens.push({ kind: "string", text: match[2] });
      } else if (match[3]) {
        tokens.push({ kind: "keyword", text: match[3] });
      } else if (match[4]) {
        tokens.push({ kind: "number", text: match[4] });
      }
    } else if (language === "bash") {
      if (match[1]) {
        tokens.push({ kind: "comment", text: match[1] });
      } else if (match[2]) {
        tokens.push({ kind: "string", text: match[2] });
      } else if (match[3]) {
        tokens.push({ kind: "type", text: match[3] });
      } else if (match[4]) {
        tokens.push({ kind: "operator", text: match[4] });
      } else if (match[5]) {
        const word = match[5];
        tokens.push({
          kind: BASH_KEYWORDS.has(word) ? "keyword" : "plain",
          text: word,
        });
      } else if (match[6]) {
        tokens.push({ kind: "number", text: match[6] });
      }
    } else {
      if (match[1]) {
        tokens.push({ kind: "comment", text: match[1] });
      } else if (match[2]) {
        tokens.push({ kind: "string", text: match[2] });
      } else if (match[3]) {
        tokens.push({ kind: "type", text: match[3] });
      } else if (match[4]) {
        const word = match[4];
        tokens.push({
          kind: TS_KEYWORDS.has(word) ? "keyword" : "plain",
          text: word,
        });
      } else if (match[5]) {
        tokens.push({ kind: "number", text: match[5] });
      }
    }

    lastIndex = regex.lastIndex;
  }

  if (lastIndex < line.length) {
    tokens.push({ kind: "plain", text: line.slice(lastIndex) });
  }

  return tokens;
}
