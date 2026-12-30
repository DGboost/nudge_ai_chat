import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  CheckSquare,
  Code2,
  Copy,
  FileText,
  Globe,
  ListTodo,
  NotebookPen,
  PanelRightClose,
  Plus,
  Search,
  Sparkles,
  SquareTerminal,
  Table2,
  X,
} from "lucide-react";
import {
  INITIAL_BUDGET_ROWS,
  INITIAL_CHECKLIST_ITEMS,
  MAX_BUDGET_WEEKLY,
  MAX_BUDGET_WEEKS,
  NAMING_GUIDE_TOKENS,
  SUGGESTED_ARTIFACTS,
  WORK_AREA_TOOLS,
  computeBudgetRowTotal,
  computeBudgetSummary,
  formatUsd,
  sanitizeBudgetWeekly,
  sanitizeBudgetWeeks,
} from "./workAreaSamples";
import type {
  BudgetRow,
  BudgetTabState,
  ChatArtifactEntry,
  ChecklistTabState,
  TerminalTabState,
  WorkAreaTab,
  WorkAreaTabKind,
  WorkAreaTabStateMap,
} from "./workAreaTypes";
import type { OpenWorkAreaTabInput } from "../providers/AiChatWorkspaceProvider";

const DEFAULT_TERMINAL_LINES: readonly string[] = [
  "Workspace Terminal (local sandbox)",
  "명령어: help, calc <식>, artifacts, date, clear",
];

function TabKindIcon({ kind }: { kind: WorkAreaTabKind }) {
  switch (kind) {
    case "new-tab":
      return <Globe size={13} aria-hidden="true" />;
    case "budget-sheet":
      return <Table2 size={13} aria-hidden="true" />;
    case "checklist":
    case "chat-plan":
      return <ListTodo size={13} aria-hidden="true" />;
    case "naming-guide":
      return <FileText size={13} aria-hidden="true" />;
    case "tool-terminal":
    case "chat-tool":
      return <SquareTerminal size={13} aria-hidden="true" />;
    case "tool-notes":
      return <NotebookPen size={13} aria-hidden="true" />;
    case "chat-code":
      return <Code2 size={13} aria-hidden="true" />;
    default:
      return <FileText size={13} aria-hidden="true" />;
  }
}

const MAX_CALC_EXPR_LENGTH = 256;
const MAX_CALC_PAREN_DEPTH = 32;

/**
 * Strict recursive-descent arithmetic evaluator (no eval / new Function).
 * Rejects whitespace inside numeric literals (`12 34`, `1. 2`), excessive length/nesting,
 * malformed expressions like `1+`, `(1+2`, `1+*2`, `()`, `1..2`, trailing garbage,
 * division by zero, and non-finite results.
 */
export function safeEvaluateSimpleMath(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_CALC_EXPR_LENGTH) return null;
  if (!/^[0-9+\-*/().\s]+$/.test(trimmed)) return null;
  // Reject whitespace separating digits or decimal points (e.g. `12 34`, `1. 2`, `1 .2`).
  if (/[0-9.]\s+[0-9.]/.test(trimmed)) return null;

  const cleaned = trimmed.replace(/\s+/g, "");
  if (!cleaned) return null;

  let pos = 0;
  let parenDepth = 0;
  let invalid = false;

  const peek = () => cleaned[pos];

  const parseNumber = (): number => {
    const start = pos;
    let digits = 0;
    let dots = 0;
    while (pos < cleaned.length && (cleaned[pos] === "." || (cleaned[pos] >= "0" && cleaned[pos] <= "9"))) {
      if (cleaned[pos] === ".") {
        dots += 1;
        if (dots > 1) {
          invalid = true;
          return NaN;
        }
      } else {
        digits += 1;
      }
      pos += 1;
    }
    if (digits === 0) {
      invalid = true;
      return NaN;
    }
    const parsed = Number(cleaned.slice(start, pos));
    if (!Number.isFinite(parsed)) {
      invalid = true;
      return NaN;
    }
    return parsed;
  };

  const parseFactor = (): number => {
    if (invalid || pos >= cleaned.length) {
      invalid = true;
      return NaN;
    }
    if (peek() === "(") {
      parenDepth += 1;
      if (parenDepth > MAX_CALC_PAREN_DEPTH) {
        invalid = true;
        return NaN;
      }
      pos += 1;
      const val = parseExpr();
      if (peek() !== ")") {
        invalid = true;
        return NaN;
      }
      pos += 1;
      parenDepth -= 1;
      return val;
    }
    if (peek() === "-") {
      pos += 1;
      return -parseFactor();
    }
    if (peek() === "+") {
      pos += 1;
      return parseFactor();
    }
    return parseNumber();
  };

  const parseTerm = (): number => {
    let left = parseFactor();
    while (!invalid && (peek() === "*" || peek() === "/")) {
      const op = cleaned[pos++];
      const right = parseFactor();
      if (invalid) return NaN;
      if (op === "/" && right === 0) {
        invalid = true;
        return NaN;
      }
      left = op === "*" ? left * right : left / right;
      if (!Number.isFinite(left)) {
        invalid = true;
        return NaN;
      }
    }
    return left;
  };

  const parseExpr = (): number => {
    let left = parseTerm();
    while (!invalid && (peek() === "+" || peek() === "-")) {
      const op = cleaned[pos++];
      const right = parseTerm();
      if (invalid) return NaN;
      left = op === "+" ? left + right : left - right;
      if (!Number.isFinite(left)) {
        invalid = true;
        return NaN;
      }
    }
    return left;
  };

  const result = parseExpr();
  if (invalid || pos !== cleaned.length || !Number.isFinite(result)) return null;
  return Number.isInteger(result) ? String(result) : Number(result.toFixed(4)).toString();
}

function createInitialBudgetState(): BudgetTabState {
  return {
    rows: INITIAL_BUDGET_ROWS.map((r) => ({ ...r })),
    selectedCell: { row: 2, col: "A" },
  };
}

interface BudgetSheetViewProps {
  tabId: string;
  state: BudgetTabState | undefined;
  onUpdateState: (tabId: string, updater: React.SetStateAction<BudgetTabState>) => void;
}

function BudgetSheetView({ tabId, state, onUpdateState }: BudgetSheetViewProps) {
  const effectiveState = state ?? createInitialBudgetState();
  const { rows, selectedCell } = effectiveState;

  const summary = useMemo(() => computeBudgetSummary(rows), [rows]);
  const totalRowNumber = rows.length + 2;

  const mutate = (fn: (prev: BudgetTabState) => BudgetTabState) => {
    onUpdateState(tabId, (prev) => fn(prev ?? createInitialBudgetState()));
  };

  const setSelectedCell = (nextCell: { row: number; col: "A" | "B" | "C" | "D" }) => {
    mutate((prev) => ({ ...prev, selectedCell: nextCell }));
  };

  const updateRow = (id: string, patch: Partial<BudgetRow>) => {
    mutate((prev) => ({
      ...prev,
      rows: prev.rows.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    }));
  };

  const addRow = () => {
    mutate((prev) => {
      const nextIndex = prev.rows.length + 1;
      return {
        ...prev,
        rows: [
          ...prev.rows,
          {
            id: `row-${Date.now()}-${nextIndex}`,
            channel: `Channel ${nextIndex}`,
            weekly: 500,
            weeks: 2,
          },
        ],
      };
    });
  };

  const formulaBarText = useMemo(() => {
    const { row, col } = selectedCell;
    if (row === 1) {
      return col === "A" ? "Channel" : col === "B" ? "Weekly" : col === "C" ? "Weeks" : "Total";
    }
    if (row === totalRowNumber) {
      if (col === "A") return "Total";
      if (col === "B") return `=SUM(B2:B${rows.length + 1})`;
      if (col === "C") return "";
      return `=SUM(D2:D${rows.length + 1})`;
    }
    const item = rows[row - 2];
    if (!item) return "";
    if (col === "A") return item.channel;
    if (col === "B") return String(item.weekly);
    if (col === "C") return String(item.weeks);
    return `=B${row}*C${row}`;
  }, [selectedCell, rows, totalRowNumber]);

  return (
    <div className="affect-wa-doc">
      <div className="affect-wa-doc-header">
        <span className="affect-wa-file-badge is-green" aria-hidden="true">
          <Table2 size={14} />
        </span>
        <div className="affect-wa-doc-meta">
          <h3 className="affect-wa-doc-title">launch-budget.csv</h3>
          <p className="affect-wa-doc-sub">sheets.workspace · 실시간 수식 계산</p>
        </div>
        <button
          type="button"
          className="affect-wa-mini-btn"
          onClick={addRow}
          aria-label="예산 행 추가"
        >
          <Plus size={13} aria-hidden="true" />
          <span>행 추가</span>
        </button>
      </div>

      <div className="affect-wa-formula-bar" aria-label="수식 입력줄">
        <span className="affect-wa-cell-ref">
          {selectedCell.col}
          {selectedCell.row}
        </span>
        <span className="affect-wa-fx-mark" aria-hidden="true">
          fx
        </span>
        <span className="affect-wa-formula-value">{formulaBarText}</span>
      </div>

      <div className="affect-wa-sheet-scroll">
        <table className="affect-wa-sheet" aria-label="Launch Budget 시트">
          <colgroup>
            <col style={{ width: "26px" }} />
            <col style={{ width: "30%" }} />
            <col style={{ width: "22%" }} />
            <col style={{ width: "16%" }} />
            <col style={{ width: "32%" }} />
          </colgroup>
          <thead>
            <tr>
              <th className="is-gutter" aria-hidden="true" />
              <th className={selectedCell.col === "A" ? "is-selected-col" : undefined}>A</th>
              <th className={selectedCell.col === "B" ? "is-selected-col" : undefined}>B</th>
              <th className={selectedCell.col === "C" ? "is-selected-col" : undefined}>C</th>
              <th className={selectedCell.col === "D" ? "is-selected-col" : undefined}>D</th>
            </tr>
          </thead>
          <tbody>
            <tr className="is-header-row">
              <td className="is-gutter">1</td>
              <td onClick={() => setSelectedCell({ row: 1, col: "A" })}>Channel</td>
              <td className="is-num" onClick={() => setSelectedCell({ row: 1, col: "B" })}>
                Weekly
              </td>
              <td className="is-num" onClick={() => setSelectedCell({ row: 1, col: "C" })}>
                Weeks
              </td>
              <td className="is-num" onClick={() => setSelectedCell({ row: 1, col: "D" })}>
                Total
              </td>
            </tr>
            {rows.map((item, idx) => {
              const rowNum = idx + 2;
              const rowTotal = computeBudgetRowTotal(item);
              return (
                <tr key={item.id}>
                  <td className="is-gutter">{rowNum}</td>
                  <td
                    className={
                      selectedCell.row === rowNum && selectedCell.col === "A"
                        ? "is-selected-cell"
                        : undefined
                    }
                  >
                    <input
                      type="text"
                      aria-label={`${rowNum}행 항목명`}
                      className="affect-wa-sheet-input"
                      value={item.channel}
                      onFocus={() => setSelectedCell({ row: rowNum, col: "A" })}
                      onChange={(e) => updateRow(item.id, { channel: e.target.value })}
                    />
                  </td>
                  <td
                    className={`is-num${
                      selectedCell.row === rowNum && selectedCell.col === "B"
                        ? " is-selected-cell"
                        : ""
                    }`}
                  >
                    <input
                      type="number"
                      min={0}
                      max={MAX_BUDGET_WEEKLY}
                      step={50}
                      aria-label={`${item.channel} 주간 예산`}
                      className="affect-wa-sheet-input is-num"
                      value={item.weekly}
                      onFocus={() => setSelectedCell({ row: rowNum, col: "B" })}
                      onChange={(e) =>
                        updateRow(item.id, {
                          weekly: sanitizeBudgetWeekly(Number(e.target.value)),
                        })
                      }
                    />
                  </td>
                  <td
                    className={`is-num${
                      selectedCell.row === rowNum && selectedCell.col === "C"
                        ? " is-selected-cell"
                        : ""
                    }`}
                  >
                    <input
                      type="number"
                      min={0}
                      max={MAX_BUDGET_WEEKS}
                      step={1}
                      aria-label={`${item.channel} 주 수`}
                      className="affect-wa-sheet-input is-num"
                      value={item.weeks}
                      onFocus={() => setSelectedCell({ row: rowNum, col: "C" })}
                      onChange={(e) =>
                        updateRow(item.id, {
                          weeks: sanitizeBudgetWeeks(Number(e.target.value)),
                        })
                      }
                    />
                  </td>
                  <td
                    className={`is-num is-formula${
                      selectedCell.row === rowNum && selectedCell.col === "D"
                        ? " is-selected-cell"
                        : ""
                    }`}
                    tabIndex={0}
                    onClick={() => setSelectedCell({ row: rowNum, col: "D" })}
                    onFocus={() => setSelectedCell({ row: rowNum, col: "D" })}
                  >
                    {formatUsd(rowTotal)}
                  </td>
                </tr>
              );
            })}
            <tr className="is-total-row">
              <td className="is-gutter">{totalRowNumber}</td>
              <td onClick={() => setSelectedCell({ row: totalRowNumber, col: "A" })}>
                <strong>Total</strong>
              </td>
              <td
                className="is-num"
                onClick={() => setSelectedCell({ row: totalRowNumber, col: "B" })}
              >
                <strong>{summary.totalWeekly.toLocaleString("en-US")}</strong>
              </td>
              <td className="is-num" />
              <td
                className={`is-num is-grand-total${
                  selectedCell.row === totalRowNumber && selectedCell.col === "D"
                    ? " is-selected-cell"
                    : ""
                }`}
                data-testid="budget-grand-total"
                onClick={() => setSelectedCell({ row: totalRowNumber, col: "D" })}
              >
                <strong>{formatUsd(summary.grandTotal)}</strong>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

function createInitialChecklistState(): ChecklistTabState {
  return {
    items: INITIAL_CHECKLIST_ITEMS.map((item) => ({ ...item })),
    draft: "",
  };
}

interface ChecklistDocViewProps {
  tabId: string;
  state: ChecklistTabState | undefined;
  onUpdateState: (tabId: string, updater: React.SetStateAction<ChecklistTabState>) => void;
}

function ChecklistDocView({ tabId, state, onUpdateState }: ChecklistDocViewProps) {
  const effectiveState = state ?? createInitialChecklistState();
  const { items: effectiveItems, draft } = effectiveState;

  const completedCount = effectiveItems.filter((item) => item.done).length;
  const stats = useMemo(() => {
    const joined = effectiveItems.map((i) => i.text).join(" ");
    const words = joined.trim() ? joined.trim().split(/\s+/).length : 0;
    return { words, chars: joined.length };
  }, [effectiveItems]);

  const mutate = (fn: (prev: ChecklistTabState) => ChecklistTabState) => {
    onUpdateState(tabId, (prev) => fn(prev ?? createInitialChecklistState()));
  };

  const toggleItem = (id: string) => {
    mutate((prev) => ({
      ...prev,
      items: prev.items.map((item) => (item.id === id ? { ...item, done: !item.done } : item)),
    }));
  };

  const setDraft = (nextDraft: string) => {
    mutate((prev) => ({ ...prev, draft: nextDraft }));
  };

  const handleAdd = (event: React.FormEvent) => {
    event.preventDefault();
    const cleaned = draft.trim();
    if (!cleaned) return;
    mutate((prev) => ({
      items: [...prev.items, { id: `chk-${Date.now()}`, text: cleaned, done: false }],
      draft: "",
    }));
  };

  return (
    <div className="affect-wa-doc">
      <div className="affect-wa-doc-header">
        <span className="affect-wa-file-badge is-blue" aria-hidden="true">
          <CheckSquare size={14} />
        </span>
        <div className="affect-wa-doc-meta">
          <h3 className="affect-wa-doc-title">launch-checklist.md</h3>
          <p className="affect-wa-doc-sub">
            linear.workspace · {completedCount}/{effectiveItems.length} 완료
          </p>
        </div>
      </div>

      <div className="affect-wa-doc-body">
        <h4 className="affect-wa-doc-h1">Launch Checklist</h4>
        <p className="affect-wa-doc-lead">
          릴리스 전에 확인해야 할 핵심 항목입니다. 완료한 항목을 체크해 진행 상태를 관리하세요.
        </p>

        <ul className="affect-wa-checklist" aria-label="런칭 체크리스트 항목">
          {effectiveItems.map((item) => (
            <li key={item.id} className={item.done ? "is-done" : undefined}>
              <label className="affect-wa-check-row">
                <input
                  type="checkbox"
                  checked={item.done}
                  onChange={() => toggleItem(item.id)}
                />
                <span>{item.text}</span>
              </label>
            </li>
          ))}
        </ul>

        <form className="affect-wa-add-form" onSubmit={handleAdd}>
          <input
            type="text"
            className="affect-wa-add-input"
            aria-label="새 체크리스트 항목 추가"
            placeholder="항목 추가 후 Enter…"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <button type="submit" className="affect-wa-mini-btn" disabled={!draft.trim()}>
            추가
          </button>
        </form>
      </div>

      <div className="affect-wa-doc-footer">
        <span>
          {completedCount}/{effectiveItems.length} 완료 · {stats.words}단어 · {stats.chars}자
        </span>
      </div>
    </div>
  );
}

function NamingGuideDocView() {
  const [copied, setCopied] = useState(false);

  const snippet = useMemo(
    () =>
      NAMING_GUIDE_TOKENS.map((t) => `${t.token}: ${t.light}; /* dark: ${t.dark} */`).join("\n"),
    []
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="affect-wa-doc">
      <div className="affect-wa-doc-header">
        <span className="affect-wa-file-badge" aria-hidden="true">
          <FileText size={14} />
        </span>
        <div className="affect-wa-doc-meta">
          <h3 className="affect-wa-doc-title">naming-guide.md</h3>
          <p className="affect-wa-doc-sub">docs.workspace · 디자인 토큰 규칙</p>
        </div>
        <button
          type="button"
          className="affect-wa-mini-btn"
          onClick={() => void handleCopy()}
          aria-label={copied ? "토큰 CSS 복사 완료" : "토큰 CSS 복사"}
        >
          {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
          <span>{copied ? "복사됨" : "복사"}</span>
        </button>
      </div>

      <div className="affect-wa-doc-body">
        <h4 className="affect-wa-doc-h1">Design tokens – naming guide</h4>
        <p className="affect-wa-doc-lead">
          역할(surface · ink · border) 중심의 시맨틱 네이밍으로 라이트/다크 모드를 일관되게 유지합니다.
        </p>

        <div className="affect-wa-token-list">
          {NAMING_GUIDE_TOKENS.map((entry) => (
            <div key={entry.token} className="affect-wa-token-row">
              <div className="affect-wa-token-main">
                <code>{entry.token}</code>
                <span>{entry.role}</span>
              </div>
              <div className="affect-wa-token-swatches">
                <span
                  className="affect-wa-swatch"
                  style={{ background: entry.light }}
                  title={`Light: ${entry.light}`}
                />
                <span
                  className="affect-wa-swatch"
                  style={{ background: entry.dark }}
                  title={`Dark: ${entry.dark}`}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="affect-wa-doc-footer">
        <span>{NAMING_GUIDE_TOKENS.length} semantic tokens · WCAG AA ≥ 4.5:1</span>
      </div>
    </div>
  );
}

function createInitialTerminalState(): TerminalTabState {
  return {
    lines: [...DEFAULT_TERMINAL_LINES],
    draft: "",
  };
}

interface TerminalToolViewProps {
  tabId: string;
  state: TerminalTabState | undefined;
  chatArtifacts: ChatArtifactEntry[];
  onUpdateState: (tabId: string, updater: React.SetStateAction<TerminalTabState>) => void;
}

function TerminalToolView({
  tabId,
  state,
  chatArtifacts,
  onUpdateState,
}: TerminalToolViewProps) {
  const effective = state ?? createInitialTerminalState();

  const runCommand = (event: React.FormEvent) => {
    event.preventDefault();
    const raw = effective.draft.trim();
    if (!raw) return;

    if (raw === "clear") {
      onUpdateState(tabId, () => ({ lines: ["Workspace Terminal (cleared)"], draft: "" }));
      return;
    }

    let output = "";
    if (raw === "help") {
      output = "help | calc 1200*6 | artifacts | date | clear";
    } else if (raw === "date") {
      output = new Date().toLocaleString("ko-KR");
    } else if (raw === "artifacts") {
      output =
        chatArtifacts.length > 0
          ? chatArtifacts.map((a, i) => `${i + 1}. ${a.title} (${a.subtitle})`).join("\n")
          : "현재 AI 채팅에서 생성된 아티팩트가 없습니다.";
    } else if (raw === "calc" || raw.startsWith("calc ")) {
      const expr = raw.slice(4).trim();
      const evaluated = safeEvaluateSimpleMath(expr);
      output =
        evaluated !== null
          ? `= ${evaluated}`
          : "오류: 올바른 수식이 아닙니다. 예: calc (1200*6)+800";
    } else {
      output = `알 수 없는 명령어: ${raw} ('help' 입력)`;
    }

    onUpdateState(tabId, (prev) => {
      const base = prev ?? createInitialTerminalState();
      return {
        lines: [...base.lines, `$ ${raw}`, output],
        draft: "",
      };
    });
  };

  return (
    <div className="affect-wa-doc">
      <div className="affect-wa-doc-header">
        <span className="affect-wa-file-badge" aria-hidden="true">
          <SquareTerminal size={14} />
        </span>
        <div className="affect-wa-doc-meta">
          <h3 className="affect-wa-doc-title">Workspace Terminal</h3>
          <p className="affect-wa-doc-sub">로컬 샌드박스</p>
        </div>
      </div>
      <div className="affect-wa-terminal-log" role="log" aria-label="터미널 출력">
        {effective.lines.map((line, i) => (
          <pre key={i} className="affect-wa-terminal-line">
            {line}
          </pre>
        ))}
      </div>
      <form className="affect-wa-terminal-form" onSubmit={runCommand}>
        <span className="affect-wa-terminal-prompt" aria-hidden="true">
          $
        </span>
        <input
          type="text"
          className="affect-wa-terminal-input"
          aria-label="터미널 명령 입력"
          placeholder="help 또는 calc 1200*6"
          value={effective.draft}
          onChange={(e) => {
            const val = e.target.value;
            onUpdateState(tabId, (prev) => ({
              ...(prev ?? createInitialTerminalState()),
              draft: val,
            }));
          }}
        />
      </form>
    </div>
  );
}

interface NotesToolViewProps {
  tabId: string;
  value: string;
  persistedForAccount: boolean;
  onChange: (tabId: string, nextValue: string) => void;
}

function NotesToolView({ tabId, value, persistedForAccount, onChange }: NotesToolViewProps) {
  const wordCount = value.trim() ? value.trim().split(/\s+/).length : 0;

  return (
    <div className="affect-wa-doc">
      <div className="affect-wa-doc-header">
        <span className="affect-wa-file-badge" aria-hidden="true">
          <NotebookPen size={14} />
        </span>
        <div className="affect-wa-doc-meta">
          <h3 className="affect-wa-doc-title">quick-notes.md</h3>
          <p className="affect-wa-doc-sub">
            {persistedForAccount ? "계정별 세션 자동 보관" : "임시 메모리 보관"}
          </p>
        </div>
      </div>
      <div className="affect-wa-notes-wrap">
        <textarea
          className="affect-wa-notes-area"
          aria-label="워크 에어리어 빠른 노트"
          placeholder="대화 중 정리할 메모나 초안을 자유롭게 작성하세요…"
          value={value}
          onChange={(e) => onChange(tabId, e.target.value)}
        />
      </div>
      <div className="affect-wa-doc-footer">
        <span>
          {wordCount}단어 · {value.length}자
        </span>
      </div>
    </div>
  );
}

function ChatArtifactTabView({ tab }: { tab: WorkAreaTab }) {
  const [copied, setCopied] = useState(false);

  const copyText =
    tab.kind === "chat-code"
      ? tab.codeBlock?.code ?? ""
      : tab.kind === "chat-tool"
        ? tab.toolResult?.output ?? ""
        : tab.plan
          ? tab.plan.items
              .map((item) => `- [${item.status === "completed" ? "x" : " "}] ${item.title}`)
              .join("\n")
          : "";

  const handleCopy = async () => {
    if (!copyText) return;
    try {
      await navigator.clipboard.writeText(copyText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="affect-wa-doc">
      <div className="affect-wa-doc-header">
        <span className="affect-wa-file-badge is-blue" aria-hidden="true">
          <TabKindIcon kind={tab.kind} />
        </span>
        <div className="affect-wa-doc-meta">
          <h3 className="affect-wa-doc-title">{tab.title}</h3>
          <p className="affect-wa-doc-sub">{tab.subtitle || "AI 채팅 아티팩트"}</p>
        </div>
        {copyText && (
          <button
            type="button"
            className="affect-wa-mini-btn"
            onClick={() => void handleCopy()}
            aria-label={copied ? "아티팩트 복사 완료" : "아티팩트 복사"}
          >
            {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
            <span>{copied ? "복사됨" : "복사"}</span>
          </button>
        )}
      </div>

      <div className="affect-wa-doc-body">
        {tab.kind === "chat-code" && tab.codeBlock && (
          <pre className="affect-wa-code-pre">
            <code>{tab.codeBlock.code}</code>
          </pre>
        )}

        {tab.kind === "chat-tool" && tab.toolResult && (
          <pre className="affect-wa-code-pre">
            <code>{tab.toolResult.output}</code>
          </pre>
        )}

        {tab.kind === "chat-plan" && tab.plan && (
          <ol className="affect-wa-plan-list">
            {tab.plan.items.map((item) => (
              <li key={item.id} className={`is-${item.status}`}>
                <span className="affect-wa-plan-dot" aria-hidden="true" />
                <span className="affect-wa-plan-title">{item.title}</span>
                {item.detail && <span className="affect-wa-plan-detail">{item.detail}</span>}
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

const MODAL_FOCUSABLE_SELECTOR = [
  'button:not([disabled]):not([tabindex="-1"])',
  'a[href]:not([tabindex="-1"])',
  'input:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  '[tabindex="0"]:not([disabled])',
].join(",");

function isElementVisibleForModalFocus(el: HTMLElement): boolean {
  if (el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true") return false;
  if (el.closest("[inert]")) return false;
  let current: HTMLElement | null = el;
  while (current) {
    const style = window.getComputedStyle(current);
    if (style.display === "none" || style.visibility === "hidden") return false;
    current = current.parentElement;
  }
  return true;
}

export interface WorkAreaPanelProps {
  open: boolean;
  isDesktop: boolean;
  userId: string | null;
  /** Whether Quick Notes are persisted to account storage (false when memory-only adapter is used). */
  notesPersisted?: boolean;
  tabs: WorkAreaTab[];
  activeTabId: string | null;
  chatArtifacts: ChatArtifactEntry[];
  tabStates: WorkAreaTabStateMap;
  onUpdateBudgetState: (tabId: string, updater: React.SetStateAction<BudgetTabState>) => void;
  onUpdateChecklistState: (tabId: string, updater: React.SetStateAction<ChecklistTabState>) => void;
  onUpdateTerminalState: (tabId: string, updater: React.SetStateAction<TerminalTabState>) => void;
  onUpdateNotesState: (tabId: string, nextValue: string) => void;
  onClosePanel: () => void;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => string | null;
  onOpenNewTab: () => void;
  onOpenArtifact: (input: OpenWorkAreaTabInput) => void;
}

export const WorkAreaPanel: React.FC<WorkAreaPanelProps> = ({
  open,
  isDesktop,
  userId,
  notesPersisted,
  tabs,
  activeTabId,
  chatArtifacts,
  tabStates,
  onUpdateBudgetState,
  onUpdateChecklistState,
  onUpdateTerminalState,
  onUpdateNotesState,
  onClosePanel,
  onSelectTab,
  onCloseTab,
  onOpenNewTab,
  onOpenArtifact,
}) => {
  const [query, setQuery] = useState("");
  const panelRef = useRef<HTMLElement>(null);
  const tabRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const activeTab = useMemo(
    () => tabs.find((tab) => tab.id === activeTabId) ?? tabs[0] ?? null,
    [tabs, activeTabId]
  );

  // Scroll active tab smoothly into view whenever active tab changes (N1).
  useEffect(() => {
    if (!open || !activeTab?.id) return;
    tabRefs.current.get(activeTab.id)?.scrollIntoView?.({
      block: "nearest",
      inline: "nearest",
    });
  }, [open, activeTab?.id]);

  // Mobile overlay modal focus entry (B7): focus active tab or first focusable inside Work Area on open.
  useEffect(() => {
    if (!open || isDesktop) return;
    const activeEl = activeTab?.id ? tabRefs.current.get(activeTab.id) : null;
    if (activeEl) {
      activeEl.focus({ preventScroll: true });
      return;
    }
    const first = panelRef.current?.querySelector<HTMLElement>(MODAL_FOCUSABLE_SELECTOR);
    first?.focus({ preventScroll: true });
  }, [open, isDesktop, activeTab?.id]);

  // Close mobile overlay drawer on Escape (B7). Capture phase ensures the top-most
  // right modal ALWAYS intercepts Escape before any background document popover listener.
  useEffect(() => {
    if (!open || isDesktop) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        onClosePanel();
      }
    };
    document.addEventListener("keydown", handleKeyDown, true);
    return () => document.removeEventListener("keydown", handleKeyDown, true);
  }, [open, isDesktop, onClosePanel]);

  const handleCloseTabWithFocus = (tabId: string) => {
    const nextTabId = onCloseTab(tabId);
    if (nextTabId) {
      requestAnimationFrame(() => {
        tabRefs.current.get(nextTabId)?.focus({ preventScroll: true });
      });
    }
  };

  const handleOverlayKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (isDesktop || event.key !== "Tab") return;
    const container = panelRef.current;
    if (!container) return;
    const focusables = Array.from(
      container.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE_SELECTOR)
    ).filter(isElementVisibleForModalFocus);
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey) {
      if (document.activeElement === first || !container.contains(document.activeElement)) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      }
    } else if (document.activeElement === last || !container.contains(document.activeElement)) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  };

  const normalizedQuery = query.trim().toLowerCase();

  const filteredTools = useMemo(() => {
    if (!normalizedQuery) return WORK_AREA_TOOLS;
    return WORK_AREA_TOOLS.filter(
      (tool) =>
        tool.title.toLowerCase().includes(normalizedQuery) ||
        tool.description.toLowerCase().includes(normalizedQuery) ||
        tool.keywords.some((k) => k.toLowerCase().includes(normalizedQuery))
    );
  }, [normalizedQuery]);

  const filteredSuggested = useMemo(() => {
    if (!normalizedQuery) return SUGGESTED_ARTIFACTS;
    return SUGGESTED_ARTIFACTS.filter(
      (item) =>
        item.title.toLowerCase().includes(normalizedQuery) ||
        item.source.toLowerCase().includes(normalizedQuery) ||
        item.keywords.some((k) => k.toLowerCase().includes(normalizedQuery))
    );
  }, [normalizedQuery]);

  const filteredChatArtifacts = useMemo(() => {
    if (!normalizedQuery) return chatArtifacts;
    return chatArtifacts.filter(
      (item) =>
        item.title.toLowerCase().includes(normalizedQuery) ||
        item.subtitle.toLowerCase().includes(normalizedQuery)
    );
  }, [chatArtifacts, normalizedQuery]);

  const handleSearchSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (filteredChatArtifacts.length > 0) {
      const first = filteredChatArtifacts[0];
      onOpenArtifact({
        kind: first.kind,
        title: first.title,
        subtitle: first.subtitle,
        artifactKey: first.key,
        codeBlock: first.codeBlock,
        plan: first.plan,
        toolResult: first.toolResult,
      });
      setQuery("");
      return;
    }
    if (filteredSuggested.length > 0) {
      const first = filteredSuggested[0];
      onOpenArtifact({
        kind: first.tabKind,
        title: first.tabTitle,
        subtitle: first.source,
        artifactKey: first.id,
      });
      setQuery("");
      return;
    }
    if (filteredTools.length > 0) {
      const first = filteredTools[0];
      onOpenArtifact({
        kind: first.tabKind,
        title: first.tabTitle,
        subtitle: first.description,
        artifactKey: first.id,
      });
      setQuery("");
    }
  };

  if (!open) return null;

  return (
    <>
      {!isDesktop && (
        <div
          className="affect-workarea-backdrop"
          aria-hidden="true"
          onClick={onClosePanel}
        />
      )}
      <aside
        ref={panelRef}
        role={!isDesktop ? "dialog" : undefined}
        aria-modal={!isDesktop ? true : undefined}
        className={`affect-workarea${isDesktop ? " is-desktop" : " is-overlay"}`}
        aria-label="워크 에어리어"
        onKeyDown={handleOverlayKeyDown}
      >
        <div className="affect-wa-tabbar">
          <div className="affect-wa-tabs-scroll" role="tablist" aria-label="워크 에어리어 탭">
            {tabs.map((tab, index) => {
              const selected = activeTab?.id === tab.id;
              return (
                <div
                  key={tab.id}
                  ref={(el) => {
                    if (el) tabRefs.current.set(tab.id, el);
                    else tabRefs.current.delete(tab.id);
                  }}
                  role="tab"
                  tabIndex={selected ? 0 : -1}
                  aria-selected={selected}
                  className={`affect-wa-tab${selected ? " is-active" : ""}`}
                  onClick={() => onSelectTab(tab.id)}
                  onKeyDown={(event) => {
                    if (event.key === "Delete") {
                      event.preventDefault();
                      event.stopPropagation();
                      handleCloseTabWithFocus(tab.id);
                      return;
                    }
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onSelectTab(tab.id);
                      return;
                    }
                    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
                      event.preventDefault();
                      const delta = event.key === "ArrowRight" ? 1 : -1;
                      const nextTab = tabs[(index + delta + tabs.length) % tabs.length];
                      if (nextTab) {
                        onSelectTab(nextTab.id);
                        const nextEl = tabRefs.current.get(nextTab.id);
                        nextEl?.focus({ preventScroll: true });
                        nextEl?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
                      }
                    }
                  }}
                >
                  <span className="affect-wa-tab-icon">
                    <TabKindIcon kind={tab.kind} />
                  </span>
                  <span className="affect-wa-tab-title" title={tab.title}>
                    {tab.title}
                  </span>
                  <button
                    type="button"
                    className="affect-wa-tab-close"
                    tabIndex={-1}
                    aria-label={`${tab.title} 탭 닫기`}
                    title="탭 닫기"
                    onClick={(event) => {
                      event.stopPropagation();
                      handleCloseTabWithFocus(tab.id);
                    }}
                  >
                    <X size={11} aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>

          <div className="affect-wa-tabbar-actions">
            <button
              type="button"
              className="affect-wa-icon-btn affect-wa-new-tab-btn"
              aria-label="새 탭 열기"
              title="새 탭 열기"
              onClick={() => {
                setQuery("");
                onOpenNewTab();
              }}
            >
              <Plus size={14} aria-hidden="true" />
            </button>

            <button
              type="button"
              className="affect-wa-icon-btn affect-wa-close-panel-btn"
              aria-label="워크 에어리어 닫기"
              aria-expanded={open}
              title="워크 에어리어 닫기"
              onClick={onClosePanel}
            >
              <PanelRightClose size={15} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="affect-wa-body" role="tabpanel" aria-label={activeTab?.title ?? "워크 에어리어"}>
          {!activeTab || activeTab.kind === "new-tab" ? (
            <div className="affect-wa-newtab">
              <form className="affect-wa-search-box" onSubmit={handleSearchSubmit}>
                <Search size={14} className="affect-wa-search-icon" aria-hidden="true" />
                <input
                  type="text"
                  className="affect-wa-search-input"
                  aria-label="도구 및 아티팩트 검색"
                  placeholder="검색 또는 아티팩트 열기…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {query && (
                  <button
                    type="button"
                    className="affect-wa-search-clear"
                    aria-label="검색어 지우기"
                    onClick={() => setQuery("")}
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                )}
              </form>

              {filteredChatArtifacts.length > 0 && (
                <section className="affect-wa-section" aria-label="AI 채팅 아티팩트">
                  <h4 className="affect-wa-section-label">
                    <Sparkles size={11} aria-hidden="true" />
                    <span>현재 채팅 아티팩트</span>
                  </h4>
                  <div className="affect-wa-card-list">
                    {filteredChatArtifacts.map((item) => (
                      <button
                        key={item.key}
                        type="button"
                        className="affect-wa-list-row"
                        onClick={() => {
                          setQuery("");
                          onOpenArtifact({
                            kind: item.kind,
                            title: item.title,
                            subtitle: item.subtitle,
                            artifactKey: item.key,
                            codeBlock: item.codeBlock,
                            plan: item.plan,
                            toolResult: item.toolResult,
                          });
                        }}
                      >
                        <span className="affect-wa-row-badge is-blue" aria-hidden="true">
                          {item.badge}
                        </span>
                        <span className="affect-wa-row-copy">
                          <span className="affect-wa-row-title">{item.title}</span>
                          <span className="affect-wa-row-sub">{item.subtitle}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {filteredTools.length > 0 && (
                <section className="affect-wa-section" aria-label="Tools">
                  <h4 className="affect-wa-section-label">Tools</h4>
                  <div className="affect-wa-card-list">
                    {filteredTools.map((tool) => (
                      <button
                        key={tool.id}
                        type="button"
                        className="affect-wa-tool-row"
                        onClick={() => {
                          setQuery("");
                          onOpenArtifact({
                            kind: tool.tabKind,
                            title: tool.tabTitle,
                            subtitle: tool.description,
                            artifactKey: tool.id,
                          });
                        }}
                      >
                        <span className="affect-wa-tool-icon" aria-hidden="true">
                          <TabKindIcon kind={tool.tabKind} />
                        </span>
                        <span className="affect-wa-row-copy">
                          <span className="affect-wa-tool-title">{tool.title}</span>
                          <span className="affect-wa-row-sub">{tool.description}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {filteredSuggested.length > 0 && (
                <section className="affect-wa-section" aria-label="Suggested">
                  <h4 className="affect-wa-section-label">Suggested</h4>
                  <div className="affect-wa-card-list">
                    {filteredSuggested.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="affect-wa-list-row"
                        onClick={() => {
                          setQuery("");
                          onOpenArtifact({
                            kind: item.tabKind,
                            title: item.tabTitle,
                            subtitle: item.source,
                            artifactKey: item.id,
                          });
                        }}
                      >
                        <span
                          className={`affect-wa-row-badge is-${item.badgeTone}`}
                          aria-hidden="true"
                        >
                          {item.badge}
                        </span>
                        <span className="affect-wa-row-copy">
                          <span className="affect-wa-row-title">{item.title}</span>
                          <span className="affect-wa-row-sub">{item.source}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {filteredTools.length === 0 &&
                filteredSuggested.length === 0 &&
                filteredChatArtifacts.length === 0 && (
                  <div className="affect-wa-empty">
                    <p>일치하는 도구 또는 아티팩트가 없습니다.</p>
                    <button
                      type="button"
                      className="affect-wa-mini-btn"
                      onClick={() => setQuery("")}
                    >
                      필터 초기화
                    </button>
                  </div>
                )}
            </div>
          ) : activeTab.kind === "budget-sheet" ? (
            <BudgetSheetView
              key={activeTab.id}
              tabId={activeTab.id}
              state={tabStates.budget[activeTab.id]}
              onUpdateState={onUpdateBudgetState}
            />
          ) : activeTab.kind === "checklist" ? (
            <ChecklistDocView
              key={activeTab.id}
              tabId={activeTab.id}
              state={tabStates.checklist[activeTab.id]}
              onUpdateState={onUpdateChecklistState}
            />
          ) : activeTab.kind === "naming-guide" ? (
            <NamingGuideDocView key={activeTab.id} />
          ) : activeTab.kind === "tool-terminal" ? (
            <TerminalToolView
              key={activeTab.id}
              tabId={activeTab.id}
              state={tabStates.terminal[activeTab.id]}
              chatArtifacts={chatArtifacts}
              onUpdateState={onUpdateTerminalState}
            />
          ) : activeTab.kind === "tool-notes" ? (
            <NotesToolView
              key={activeTab.id}
              tabId={activeTab.id}
              value={tabStates.notes[activeTab.id] ?? ""}
              persistedForAccount={notesPersisted ?? Boolean(userId && userId.trim())}
              onChange={onUpdateNotesState}
            />
          ) : (
            <ChatArtifactTabView key={activeTab.id} tab={activeTab} />
          )}
        </div>
      </aside>
    </>
  );
};

export default WorkAreaPanel;
