// Core components
export { AiChat, type AiChatProps, type AiChatTheme, type AiChatViewportMetrics } from "./components/AiChat";
export { AiChatRoot, type AiChatRootProps } from "./components/AiChatRoot";
export { AiChatShell, type AiChatShellProps } from "./components/AiChatShell";
export {
  AiChatWorkspaceProvider,
  useAiChatWorkspace,
  getQuickNotesStorageKey,
  type AiChatWorkspaceContextValue,
  type AiChatWorkspaceProviderProps,
  type OpenWorkAreaTabInput,
  type ShellNavigationAction,
} from "./providers/AiChatWorkspaceProvider";

// Sub-components
export { SidebarRecentChats, type SidebarRecentChatsProps } from "./components/SidebarRecentChats";
export {
  WorkAreaPanel,
  safeEvaluateSimpleMath,
  type WorkAreaPanelProps,
} from "./components/WorkAreaPanel";
export {
  AgentProgress,
  AGENT_PROGRESS_GRID_CELLS,
  AGENT_PROGRESS_SETTLE_DELAYS,
  DEFAULT_AGENT_PROGRESS_LABELS,
  formatAgentProgressElapsed,
  useAgentPrefersReducedMotion,
  type AgentProgressLabels,
  type AgentProgressProps,
} from "./components/AgentProgress";
export {
  AgentActivityPanel,
  type AgentActivityPanelProps,
} from "./components/AgentActivityPanel";
export {
  BetaMessageScroller as MessageScroller,
  type BetaMessageScrollerProps as MessageScrollerProps,
} from "./components/BetaMessageScroller";
export {
  BetaPromptComposer as PromptComposer,
  BETA_CHAT_MAX_LENGTH as CHAT_MAX_LENGTH,
  composePromptWithChips,
  type AgentContextChip,
  type AgentModelOption,
  type BetaPromptComposerProps as PromptComposerProps,
} from "./components/BetaPromptComposer";
export {
  BetaMessageRow as MessageRow,
  type BetaMessageRowProps as MessageRowProps,
} from "./components/BetaMessageRow";
export {
  BetaWelcomeHero as WelcomeHero,
  BetaWelcomeSuggestions as WelcomeSuggestions,
  BetaWelcomeScreen as WelcomeScreen,
  BETA_STARTER_SUGGESTIONS as STARTER_SUGGESTIONS,
  type BetaSuggestionItem as SuggestionItem,
  type BetaWelcomeHeroProps as WelcomeHeroProps,
  type BetaWelcomeSuggestionsProps as WelcomeSuggestionsProps,
  type BetaWelcomeScreenProps as WelcomeScreenProps,
} from "./components/BetaWelcomeScreen";
export { BetaCitations as Citations, type BetaCitationsProps as CitationsProps } from "./components/BetaCitations";
export {
  BetaHistoryPopover as HistoryPopover,
  type BetaHistoryPopoverProps as HistoryPopoverProps,
} from "./components/BetaHistoryPopover";
export { AgentCodeBlock, type AgentCodeBlockProps } from "./components/AgentCodeBlock";
export { AgentDisclosure, type AgentDisclosureProps } from "./components/AgentDisclosure";
export { AgentTodoList, type AgentTodoListProps } from "./components/AgentTodoList";
export { AgentToolResult, type AgentToolResultProps } from "./components/AgentToolResult";
export {
  StreamingMarkdown,
  analyzeMarkdownCodeFences,
  inspectMarkdownCodeBlockAtPosition,
  resolveFencedCodeBlockStatus,
  sanitizeAgentUrl,
  type StreamingMarkdownProps,
} from "./components/StreamingMarkdown";

// Work Area types & helpers
export type {
  BudgetRow,
  BudgetTabState,
  ChatArtifactEntry,
  ChecklistItem,
  ChecklistTabState,
  SuggestedArtifactItem,
  TerminalTabState,
  WorkAreaTab,
  WorkAreaTabKind,
  WorkAreaTabStateMap,
  WorkAreaToolItem,
} from "./components/workAreaTypes";
export {
  computeBudgetRowTotal,
  computeBudgetSummary,
  formatUsd,
  INITIAL_BUDGET_ROWS,
  INITIAL_CHECKLIST_ITEMS,
  NAMING_GUIDE_TOKENS,
  sanitizeBudgetWeekly,
  sanitizeBudgetWeeks,
  SUGGESTED_ARTIFACTS,
  WORK_AREA_TOOLS,
} from "./components/workAreaSamples";

// Transport adapters & types
export {
  createHttpSseTransport,
  validateStreamEvent,
  type HttpSseTransportOptions,
  type HttpSseUnauthorizedContext,
} from "./transport/httpSseTransport";
export {
  createMockAiChatTransport,
  mockAiChatTransport,
  type MockTransportConfig,
} from "./transport/mockTransport";
export type {
  ActivityStepStatus,
  AgentActivityStep,
  AgentChatMessage,
  AgentChatSession,
  AgentCitation,
  AgentCodeBlockData,
  AgentCodeBlockStatus,
  AgentCodeLanguage,
  AgentMessageStatus,
  AgentModelId,
  AgentStreamOptions,
  AgentTaskPlan,
  AgentTodoItem,
  AgentTodoStatus,
  AgentToolKind,
  AgentToolResultData,
  AgentToolStatus,
  AiChatHistoryTurn,
  AiChatStreamEvent,
  AiChatStreamRequest,
  AiChatTransport,
  BetaChatSession,
  ContextSegment,
} from "./transport/types";

// Session & Quick Notes storage adapters & helpers
export {
  CONTEXT_WINDOW_LIMIT,
  DEFAULT_STORAGE_PREFIX,
  buildModelHistory,
  compactSessionContext,
  computeContextSegments,
  createEmptySession,
  createId,
  createLocalStorageSessionAdapter,
  createMemoryQuickNotesAdapter,
  createMemorySessionAdapter,
  createSessionStorageQuickNotesAdapter,
  deriveSessionTitle,
  estimateTextTokens,
  finalizeUnfinishedMessage,
  getBetaChatStorageKey,
  getLegacyBetaChatStorageKey,
  loadBetaSessions,
  normalizeUserScopeKey,
  resolveCompactionForRegenerate,
  saveBetaSessions,
  sortSessionsByUpdatedAtDesc,
  type QuickNotesStorageAdapter,
  type SessionStorageAdapter,
} from "./storage/sessionStore";
