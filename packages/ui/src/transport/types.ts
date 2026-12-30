// Generic AI Agent streaming transport abstraction.
// Designed so a real SSE backend can replace mockAiChatTransport without UI changes.

export type AgentModelId = "balanced" | "fast" | "deep";

export type ActivityStepStatus = "pending" | "active" | "complete" | "interrupted" | "error";

export interface AgentActivityStep {
  id: string;
  label: string;
  detail?: string;
  status: ActivityStepStatus;
}

export type AgentTodoStatus = "pending" | "in-progress" | "completed" | "cancelled";

export interface AgentTodoItem {
  id: string;
  title: string;
  status: AgentTodoStatus;
  detail?: string;
}

export interface AgentTaskPlan {
  title: string;
  items: AgentTodoItem[];
}

export type AgentToolStatus = "running" | "success" | "error" | "cancelled";
export type AgentToolKind = "terminal" | "request" | "search" | "custom";

export interface AgentToolResultData {
  id: string;
  tool: string;
  title: string;
  kind: AgentToolKind;
  status: AgentToolStatus;
  meta?: string;
  language?: AgentCodeLanguage;
  output: string;
}

export type AgentCodeLanguage =
  | "typescript"
  | "tsx"
  | "javascript"
  | "bash"
  | "json"
  | "css"
  | "diff"
  | "text";

export type AgentCodeBlockStatus = "streaming" | "complete" | "interrupted" | "error";

export interface AgentCodeBlockData {
  id: string;
  filename?: string;
  language: AgentCodeLanguage;
  code: string;
  status: AgentCodeBlockStatus;
  highlightLines?: number[];
}

export interface AgentCitation {
  id: string;
  title: string;
  section?: string;
  domain?: string;
  href?: string;
  snippet?: string;
}

export type AgentMessageStatus = "streaming" | "complete" | "interrupted" | "error";

export interface AgentChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  model: AgentModelId;
  status: AgentMessageStatus;
  createdAt: string;
  activitySteps?: AgentActivityStep[];
  activityDurationMs?: number;
  plan?: AgentTaskPlan;
  tools?: AgentToolResultData[];
  codeBlocks?: AgentCodeBlockData[];
  sources?: AgentCitation[];
  /** True when the reply completed intentionally in an approval-waiting state (B5). */
  awaitingApproval?: boolean;
  errorMessage?: string;
}

export interface AgentChatSession {
  id: string;
  title: string;
  model: AgentModelId;
  messages: AgentChatMessage[];
  /** Accumulated model-side compressed context (original messages remain intact). */
  compactedSummary?: string;
  /** ID of the last message already folded into compactedSummary. */
  compactedUpToMessageId?: string;
  compactedTurns?: number;
  compactedAt?: string;
  createdAt: string;
  updatedAt: string;
}

/** Legacy alias preserved for untouched BetaHistoryPopover compatibility. */
export type BetaChatSession = AgentChatSession & { mode?: string };

export interface AiChatHistoryTurn {
  role: "user" | "assistant";
  content: string;
}

export type AiChatStreamEvent =
  | { type: "status"; status: string }
  | { type: "reasoning"; step: AgentActivityStep }
  | { type: "plan"; plan: AgentTaskPlan }
  | { type: "tool"; tool: AgentToolResultData }
  | { type: "code"; block: AgentCodeBlockData }
  | { type: "token"; content: string }
  | { type: "sources"; sources: AgentCitation[] }
  | { type: "done"; durationMs: number; awaitingApproval?: boolean }
  | { type: "error"; message: string; code?: string };

export interface AgentStreamOptions {
  /** Enabled agent tools from composer tray (e.g. "web-search", "code-runner", "doc-builder", "workspace-folder"). */
  enabledTools?: string[];
  /** Enabled connected apps from composer tray (e.g. "docs", "sheets", "github", "messaging"). */
  connectedApps?: string[];
  /** When true, require explicit user approval before running tools or mutating actions. */
  requireApproval?: boolean;
}

export interface AiChatStreamRequest {
  sessionId: string;
  model: AgentModelId;
  prompt: string;
  history: AiChatHistoryTurn[];
  compactedSummary?: string;
  options?: AgentStreamOptions;
  signal: AbortSignal;
  onEvent: (event: AiChatStreamEvent) => void;
}

export interface AiChatTransport {
  readonly id: string;
  readonly isMock: boolean;
  streamReply(request: AiChatStreamRequest): Promise<void>;
}

export interface ContextSegment {
  key: string;
  label: string;
  tokens: number;
}
