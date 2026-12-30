import type {
  AgentCodeBlockData,
  AgentTaskPlan,
  AgentToolResultData,
} from "../transport/types";

export type WorkAreaTabKind =
  | "new-tab"
  | "checklist"
  | "naming-guide"
  | "budget-sheet"
  | "tool-terminal"
  | "tool-notes"
  | "chat-code"
  | "chat-plan"
  | "chat-tool";

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface BudgetRow {
  id: string;
  channel: string;
  weekly: number;
  weeks: number;
}

export interface WorkAreaTab {
  id: string;
  kind: WorkAreaTabKind;
  title: string;
  subtitle?: string;
  /** Optional artifact key used to avoid opening duplicate tabs for the same item. */
  artifactKey?: string;
  /** Payload for chat-originated code block artifacts. */
  codeBlock?: AgentCodeBlockData;
  /** Payload for chat-originated task plan artifacts. */
  plan?: AgentTaskPlan;
  /** Payload for chat-originated tool output artifacts. */
  toolResult?: AgentToolResultData;
}

export interface SuggestedArtifactItem {
  id: string;
  badge: string;
  badgeTone: "neutral" | "blue" | "green" | "amber";
  title: string;
  source: string;
  tabKind: "checklist" | "naming-guide" | "budget-sheet";
  tabTitle: string;
  keywords: string[];
}

export interface WorkAreaToolItem {
  id: string;
  title: string;
  description: string;
  tabKind: "tool-terminal" | "tool-notes" | "checklist";
  tabTitle: string;
  keywords: string[];
}

export interface BudgetTabState {
  rows: BudgetRow[];
  selectedCell: { row: number; col: "A" | "B" | "C" | "D" };
}

export interface ChecklistTabState {
  items: ChecklistItem[];
  draft: string;
}

export interface TerminalTabState {
  lines: string[];
  draft: string;
}

export interface WorkAreaTabStateMap {
  budget: Record<string, BudgetTabState>;
  checklist: Record<string, ChecklistTabState>;
  terminal: Record<string, TerminalTabState>;
  notes: Record<string, string>;
}

export interface ChatArtifactEntry {
  key: string;
  kind: "chat-code" | "chat-plan" | "chat-tool";
  title: string;
  subtitle: string;
  badge: string;
  codeBlock?: AgentCodeBlockData;
  plan?: AgentTaskPlan;
  toolResult?: AgentToolResultData;
}
