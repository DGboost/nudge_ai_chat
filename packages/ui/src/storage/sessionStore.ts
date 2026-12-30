import type {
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
  AgentTaskPlan,
  AgentTodoItem,
  AgentTodoStatus,
  AgentToolKind,
  AgentToolResultData,
  AgentToolStatus,
  AiChatHistoryTurn,
  ContextSegment,
} from "../transport/types";

export const DEFAULT_STORAGE_PREFIX = "ai-chat";
const MAX_STORED_SESSIONS = 40;
export const CONTEXT_WINDOW_LIMIT = 128_000;
const BASE_SYSTEM_TOKENS = 1_200;

export interface SessionStorageAdapter {
  load(userId: string | null | undefined): AgentChatSession[];
  save(userId: string | null | undefined, sessions: AgentChatSession[]): void;
}

export interface QuickNotesStorageAdapter {
  /** Indicates whether notes are persisted to browser/remote storage rather than memory-only. */
  readonly isPersistent?: boolean;
  load(userId: string | null | undefined): string;
  save(userId: string | null | undefined, value: string): void;
}

/**
 * Collision-free account scope normalizer shared identically across session storage keys,
 * Work Area Quick Notes keys, and React remount keys.
 * - Anonymous (`null`, `undefined`, empty/whitespace) -> `"anon"`
 * - Any real userId (including literal `"guest"`, `"anon"`, `"__anonymous__"`) -> `"user:<encoded>"`
 */
export function normalizeUserScopeKey(userId: string | null | undefined): string {
  const normalized = typeof userId === "string" ? userId.trim() : "";
  if (!normalized) return "anon";
  return `user:${encodeURIComponent(normalized)}`;
}

export function getBetaChatStorageKey(
  userId: string | null | undefined,
  storagePrefix: string = DEFAULT_STORAGE_PREFIX
): string {
  return `${storagePrefix}.sessions.v3:${normalizeUserScopeKey(userId)}`;
}

export function getLegacyBetaChatStorageKey(
  userId: string | null | undefined,
  storagePrefix: string = DEFAULT_STORAGE_PREFIX
): string | null {
  const normalized = typeof userId === "string" ? userId.trim() : "";
  if (!normalized) return null;
  return `${storagePrefix}.sessions.v1:${normalizeUserScopeKey(normalized)}`;
}

export function getQuickNotesStorageKey(
  userId: string | null | undefined,
  storagePrefix: string = DEFAULT_STORAGE_PREFIX
): string | null {
  const normalized = typeof userId === "string" ? userId.trim() : "";
  if (!normalized) return null;
  return `${storagePrefix}.notes.v2:${normalizeUserScopeKey(normalized)}`;
}

export function createId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function deriveSessionTitle(prompt: string): string {
  const cleaned = prompt.replace(/\s+/g, " ").trim();
  if (!cleaned) return "새 대화";
  return cleaned.length > 36 ? `${cleaned.slice(0, 36)}…` : cleaned;
}

export function createEmptySession(
  model: AgentModelId = "balanced",
  title = "새 대화"
): AgentChatSession {
  const now = new Date().toISOString();
  return {
    id: createId("sess"),
    title,
    model,
    messages: [],
    createdAt: now,
    updatedAt: now,
  };
}

function normalizeModelId(rawModel: unknown, legacyMode?: unknown): AgentModelId {
  if (rawModel === "balanced" || rawModel === "fast" || rawModel === "deep") {
    return rawModel;
  }
  // Legacy v1 sessions/messages carried `mode: "teacher" | "guide" | "helper"` or unknown values.
  if (legacyMode === "teacher" || legacyMode === "guide" || legacyMode === "helper") {
    return "balanced";
  }
  return "balanced";
}

function normalizeIso(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim().length > 0 ? value : fallback;
}

function normalizeCodeLang(value: unknown): AgentCodeLanguage {
  if (
    value === "typescript" ||
    value === "tsx" ||
    value === "javascript" ||
    value === "bash" ||
    value === "json" ||
    value === "css" ||
    value === "diff" ||
    value === "text"
  ) {
    return value;
  }
  return "text";
}

function sanitizeActivitySteps(raw: unknown): AgentActivityStep[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const steps: AgentActivityStep[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.label !== "string" || !rec.label.trim()) continue;
    const rawStatus = rec.status;
    const status: ActivityStepStatus =
      rawStatus === "pending" ||
      rawStatus === "active" ||
      rawStatus === "complete" ||
      rawStatus === "interrupted" ||
      rawStatus === "error"
        ? rawStatus
        : "complete";
    steps.push({
      id: typeof rec.id === "string" && rec.id ? rec.id : `step_${i}`,
      label: rec.label,
      detail: typeof rec.detail === "string" ? rec.detail : undefined,
      status,
    });
  }
  return steps.length > 0 ? steps : undefined;
}

function sanitizePlan(raw: unknown): AgentTaskPlan | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const rec = raw as Record<string, unknown>;
  if (!Array.isArray(rec.items)) return undefined;
  const items: AgentTodoItem[] = [];
  for (let i = 0; i < rec.items.length; i += 1) {
    const item = rec.items[i];
    if (!item || typeof item !== "object") continue;
    const itemRec = item as Record<string, unknown>;
    if (typeof itemRec.title !== "string" || !itemRec.title.trim()) continue;
    const rawStatus = itemRec.status;
    const status: AgentTodoStatus =
      rawStatus === "pending" ||
      rawStatus === "in-progress" ||
      rawStatus === "completed" ||
      rawStatus === "cancelled"
        ? rawStatus
        : "pending";
    items.push({
      id: typeof itemRec.id === "string" && itemRec.id ? itemRec.id : `todo_${i}`,
      title: itemRec.title,
      status,
      detail: typeof itemRec.detail === "string" ? itemRec.detail : undefined,
    });
  }
  if (items.length === 0) return undefined;
  return {
    title: typeof rec.title === "string" && rec.title.trim() ? rec.title : "실행 계획",
    items,
  };
}

function sanitizeTools(raw: unknown): AgentToolResultData[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const tools: AgentToolResultData[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.title !== "string" && typeof rec.tool !== "string") continue;
    const rawKind = rec.kind;
    const kind: AgentToolKind =
      rawKind === "terminal" ||
      rawKind === "request" ||
      rawKind === "search" ||
      rawKind === "custom"
        ? rawKind
        : "custom";
    const rawStatus = rec.status;
    const status: AgentToolStatus =
      rawStatus === "running" ||
      rawStatus === "success" ||
      rawStatus === "error" ||
      rawStatus === "cancelled"
        ? rawStatus
        : "success";
    tools.push({
      id: typeof rec.id === "string" && rec.id ? rec.id : `tool_${i}`,
      tool: typeof rec.tool === "string" && rec.tool ? rec.tool : "tool",
      title: typeof rec.title === "string" && rec.title ? rec.title : "도구 실행",
      kind,
      status,
      meta: typeof rec.meta === "string" ? rec.meta : undefined,
      language: rec.language ? normalizeCodeLang(rec.language) : undefined,
      output: typeof rec.output === "string" ? rec.output : "",
    });
  }
  return tools.length > 0 ? tools : undefined;
}

function sanitizeCodeBlocks(raw: unknown): AgentCodeBlockData[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const blocks: AgentCodeBlockData[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.code !== "string") continue;
    const rawStatus = rec.status;
    const status: AgentCodeBlockStatus =
      rawStatus === "streaming" ||
      rawStatus === "complete" ||
      rawStatus === "interrupted" ||
      rawStatus === "error"
        ? rawStatus
        : "complete";
    const highlightLines = Array.isArray(rec.highlightLines)
      ? rec.highlightLines.filter((n): n is number => typeof n === "number" && Number.isFinite(n))
      : undefined;
    blocks.push({
      id: typeof rec.id === "string" && rec.id ? rec.id : `code_${i}`,
      filename: typeof rec.filename === "string" ? rec.filename : undefined,
      language: normalizeCodeLang(rec.language),
      code: rec.code,
      status,
      highlightLines: highlightLines && highlightLines.length > 0 ? highlightLines : undefined,
    });
  }
  return blocks.length > 0 ? blocks : undefined;
}

function sanitizeSources(raw: unknown): AgentCitation[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const sources: AgentCitation[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.title !== "string" || !rec.title.trim()) continue;
    sources.push({
      id: typeof rec.id === "string" && rec.id ? rec.id : `src_${i}`,
      title: rec.title,
      section: typeof rec.section === "string" ? rec.section : undefined,
      domain: typeof rec.domain === "string" ? rec.domain : undefined,
      href: typeof rec.href === "string" ? rec.href : undefined,
      snippet: typeof rec.snippet === "string" ? rec.snippet : undefined,
    });
  }
  return sources.length > 0 ? sources : undefined;
}

/**
 * Terminates all unfinished sub-states (activity steps, todo items, tools, code blocks)
 * on abort, error, or storage restore so no spinner/pulse or misleading "ready/complete" remains.
 */
export function finalizeUnfinishedMessage(
  message: AgentChatMessage,
  terminalStatus: "interrupted" | "error",
  errorMessage?: string,
  durationMs?: number
): AgentChatMessage {
  const nextSteps = message.activitySteps?.map((step): AgentActivityStep =>
    step.status === "active" ? { ...step, status: terminalStatus } : step
  );

  const nextPlan = message.plan
    ? {
        ...message.plan,
        items: message.plan.items.map((item): AgentTodoItem =>
          item.status === "in-progress" ? { ...item, status: "cancelled" } : item
        ),
      }
    : undefined;

  const nextTools = message.tools?.map((tool): AgentToolResultData => {
    if (tool.status !== "running") return tool;
    const nextToolStatus: AgentToolStatus = terminalStatus === "error" ? "error" : "cancelled";
    const nextOutput =
      !tool.output || tool.output === "실행 중…"
        ? terminalStatus === "error"
          ? "도구 실행 중 오류가 발생했습니다."
          : "도구 실행이 중단되었습니다."
        : tool.output;
    return { ...tool, status: nextToolStatus, output: nextOutput };
  });

  const nextCodeBlocks = message.codeBlocks?.map((block): AgentCodeBlockData =>
    block.status === "streaming" ? { ...block, status: terminalStatus } : block
  );

  const normalizedDurationMs =
    typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs >= 0
      ? Math.round(durationMs)
      : typeof message.activityDurationMs === "number" &&
          Number.isFinite(message.activityDurationMs) &&
          message.activityDurationMs >= 0
        ? message.activityDurationMs
        : undefined;

  return {
    ...message,
    status: terminalStatus,
    activityDurationMs: normalizedDurationMs,
    errorMessage: terminalStatus === "error" ? errorMessage ?? message.errorMessage : message.errorMessage,
    activitySteps: nextSteps,
    plan: nextPlan,
    tools: nextTools,
    codeBlocks: nextCodeBlocks,
  };
}

function sanitizeMessage(
  raw: unknown,
  sessionModel: AgentModelId,
  fallbackIso: string
): AgentChatMessage | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  const role = rec.role === "user" || rec.role === "assistant" ? rec.role : null;
  if (!role) return null;
  if (typeof rec.content !== "string") return null;

  const rawStatus = rec.status;
  const parsedStatus: AgentMessageStatus =
    rawStatus === "streaming" ||
    rawStatus === "complete" ||
    rawStatus === "interrupted" ||
    rawStatus === "error"
      ? rawStatus
      : "complete";

  const activitySteps = sanitizeActivitySteps(
    rec.activitySteps ??
      (rec.reasoning && typeof rec.reasoning === "object"
        ? (rec.reasoning as Record<string, unknown>).steps
        : undefined)
  );
  const plan = sanitizePlan(rec.plan);
  const tools = sanitizeTools(rec.tools);
  const codeBlocks = sanitizeCodeBlocks(rec.codeBlocks);
  const sources = sanitizeSources(rec.sources);

  const baseMessage: AgentChatMessage = {
    id: typeof rec.id === "string" && rec.id ? rec.id : createId("msg"),
    role,
    content: rec.content,
    model: normalizeModelId(rec.model ?? sessionModel, rec.mode),
    status: parsedStatus,
    createdAt: normalizeIso(rec.createdAt, fallbackIso),
    activitySteps,
    activityDurationMs:
      typeof rec.activityDurationMs === "number" &&
      Number.isFinite(rec.activityDurationMs) &&
      rec.activityDurationMs >= 0
        ? rec.activityDurationMs
        : undefined,
    plan,
    tools,
    codeBlocks,
    sources,
    awaitingApproval: typeof rec.awaitingApproval === "boolean" ? rec.awaitingApproval : undefined,
    errorMessage: typeof rec.errorMessage === "string" ? rec.errorMessage : undefined,
  };

  // On restore, settle any streaming or dangling active/running sub-states cleanly.
  if (baseMessage.status === "streaming") {
    const hasPartial = Boolean(
      baseMessage.content.trim() ||
        baseMessage.plan ||
        baseMessage.tools?.length ||
        baseMessage.codeBlocks?.length ||
        baseMessage.activitySteps?.some((s) => s.status === "complete")
    );
    return finalizeUnfinishedMessage(
      baseMessage,
      hasPartial ? "interrupted" : "error",
      hasPartial ? undefined : "이전 응답이 중단되었습니다."
    );
  }

  const hasDanglingSubstate = Boolean(
    baseMessage.activitySteps?.some((s) => s.status === "active") ||
      baseMessage.plan?.items.some((i) => i.status === "in-progress") ||
      baseMessage.tools?.some((t) => t.status === "running") ||
      baseMessage.codeBlocks?.some((b) => b.status === "streaming")
  );
  if (hasDanglingSubstate) {
    return finalizeUnfinishedMessage(
      baseMessage,
      baseMessage.status === "error" ? "error" : "interrupted",
      baseMessage.errorMessage
    );
  }

  return baseMessage;
}

function sanitizeSession(raw: unknown): AgentChatSession | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.id !== "string" || !rec.id.trim()) return null;

  const now = new Date().toISOString();
  const createdAt = normalizeIso(rec.createdAt, now);
  const updatedAt = normalizeIso(rec.updatedAt, createdAt);
  const model = normalizeModelId(rec.model, rec.mode);
  const title = typeof rec.title === "string" && rec.title.trim() ? rec.title : "새 대화";

  const rawMessages = Array.isArray(rec.messages) ? rec.messages : [];
  const cleanedMessages: AgentChatMessage[] = [];
  const rawIdCounts = new Map<string, number>();
  for (const item of rawMessages) {
    const clean = sanitizeMessage(item, model, updatedAt);
    if (!clean) continue;
    cleanedMessages.push(clean);
    rawIdCounts.set(clean.id, (rawIdCounts.get(clean.id) ?? 0) + 1);
  }

  const messages: AgentChatMessage[] = [];
  const seenMessageIds = new Set<string>();
  const usedMessageIds = new Set<string>(rawIdCounts.keys());
  for (const clean of cleanedMessages) {
    if (seenMessageIds.has(clean.id)) {
      let uniqueId = `${clean.id}_dup_${messages.length}`;
      while (usedMessageIds.has(uniqueId)) {
        uniqueId = createId("msg");
      }
      seenMessageIds.add(uniqueId);
      usedMessageIds.add(uniqueId);
      messages.push({ ...clean, id: uniqueId });
    } else {
      seenMessageIds.add(clean.id);
      messages.push(clean);
    }
  }

  const rawSummary =
    typeof rec.compactedSummary === "string" && rec.compactedSummary.trim().length > 0
      ? rec.compactedSummary
      : undefined;

  const rawBoundaryId =
    typeof rec.compactedUpToMessageId === "string" && rec.compactedUpToMessageId.trim().length > 0
      ? rec.compactedUpToMessageId
      : undefined;
  // Allow compaction boundary ONLY when the ID existed uniquely in the original valid messages
  // (never match synthesized `*_dup_*` IDs or duplicated raw IDs).
  const hasValidBoundary = Boolean(
    rawSummary &&
      rawBoundaryId &&
      rawIdCounts.get(rawBoundaryId) === 1
  );
  const compactedSummary = hasValidBoundary ? rawSummary : undefined;
  const compactedUpToMessageId = hasValidBoundary ? rawBoundaryId : undefined;

  return {
    id: rec.id,
    title,
    model,
    messages,
    compactedSummary,
    compactedUpToMessageId,
    compactedTurns:
      hasValidBoundary && typeof rec.compactedTurns === "number" && Number.isFinite(rec.compactedTurns)
        ? rec.compactedTurns
        : undefined,
    compactedAt: hasValidBoundary && typeof rec.compactedAt === "string" ? rec.compactedAt : undefined,
    createdAt,
    updatedAt,
  };
}

export function sortSessionsByUpdatedAtDesc(sessions: AgentChatSession[]): AgentChatSession[] {
  return [...sessions].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

function parseSessionsJson(raw: string): AgentChatSession[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cleaned: AgentChatSession[] = [];
    const usedSessionIds = new Set<string>();
    for (const entry of parsed) {
      const clean = sanitizeSession(entry);
      if (clean) {
        cleaned.push(clean);
        usedSessionIds.add(clean.id);
      }
    }
    const seenSessionIds = new Set<string>();
    const sessions: AgentChatSession[] = [];
    for (const session of cleaned) {
      if (seenSessionIds.has(session.id)) {
        let uniqueId = `${session.id}_dup_${sessions.length}`;
        while (usedSessionIds.has(uniqueId)) {
          uniqueId = createId("chat");
        }
        seenSessionIds.add(uniqueId);
        usedSessionIds.add(uniqueId);
        sessions.push({ ...session, id: uniqueId });
      } else {
        seenSessionIds.add(session.id);
        sessions.push(session);
      }
    }
    return sortSessionsByUpdatedAtDesc(sessions);
  } catch {
    return [];
  }
}

export function loadBetaSessions(
  userId: string | null | undefined,
  storagePrefix: string = DEFAULT_STORAGE_PREFIX
): AgentChatSession[] {
  try {
    const v3Key = getBetaChatStorageKey(userId, storagePrefix);
    const rawV3 = window.localStorage.getItem(v3Key);
    // Strictly read only the collision-free v3 scoped namespace; never auto-restore
    // legacy v1/v2 keys whose owner boundaries cannot be verified safely.
    if (rawV3 === null) {
      return [];
    }
    return parseSessionsJson(rawV3);
  } catch {
    return [];
  }
}

export function saveBetaSessions(
  userId: string | null | undefined,
  sessions: AgentChatSession[],
  storagePrefix: string = DEFAULT_STORAGE_PREFIX
): void {
  try {
    const trimmed = sortSessionsByUpdatedAtDesc(sessions).slice(0, MAX_STORED_SESSIONS);
    window.localStorage.setItem(
      getBetaChatStorageKey(userId, storagePrefix),
      JSON.stringify(trimmed)
    );
  } catch {
    // Ignore storage quota or private-mode restrictions so chat stays functional.
  }
}

export function createLocalStorageSessionAdapter(
  storagePrefix: string = DEFAULT_STORAGE_PREFIX
): SessionStorageAdapter {
  return {
    load: (userId) => loadBetaSessions(userId, storagePrefix),
    save: (userId, sessions) => saveBetaSessions(userId, sessions, storagePrefix),
  };
}

export function createMemorySessionAdapter(
  initialSessions: Record<string, AgentChatSession[]> = {}
): SessionStorageAdapter {
  const store = new Map<string, string>();
  for (const [key, list] of Object.entries(initialSessions)) {
    const trimmed = sortSessionsByUpdatedAtDesc(list).slice(0, MAX_STORED_SESSIONS);
    store.set(normalizeUserScopeKey(key), JSON.stringify(trimmed));
  }
  return {
    load(userId) {
      const raw = store.get(normalizeUserScopeKey(userId));
      if (raw === undefined) return [];
      return parseSessionsJson(raw);
    },
    save(userId, sessions) {
      const trimmed = sortSessionsByUpdatedAtDesc(sessions).slice(0, MAX_STORED_SESSIONS);
      store.set(normalizeUserScopeKey(userId), JSON.stringify(trimmed));
    },
  };
}

export function createSessionStorageQuickNotesAdapter(
  storagePrefix: string = DEFAULT_STORAGE_PREFIX
): QuickNotesStorageAdapter {
  return {
    isPersistent: true,
    load(userId) {
      const key = getQuickNotesStorageKey(userId, storagePrefix);
      if (!key) return "";
      try {
        return window.sessionStorage.getItem(key) ?? "";
      } catch {
        return "";
      }
    },
    save(userId, value) {
      const key = getQuickNotesStorageKey(userId, storagePrefix);
      if (!key) return;
      try {
        window.sessionStorage.setItem(key, value);
      } catch {
        /* ignore storage quota / restricted mode */
      }
    },
  };
}

export function createMemoryQuickNotesAdapter(
  initialNotes: Record<string, string> = {}
): QuickNotesStorageAdapter {
  const store = new Map<string, string>();
  for (const [key, value] of Object.entries(initialNotes)) {
    store.set(normalizeUserScopeKey(key), value);
  }
  return {
    isPersistent: false,
    load(userId) {
      return store.get(normalizeUserScopeKey(userId)) ?? "";
    },
    save(userId, value) {
      store.set(normalizeUserScopeKey(userId), value);
    },
  };
}

/**
 * Consistent 1x token estimator applied identically across draft input,
 * user turns, assistant replies, compacted summaries, and structured artifacts.
 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  let score = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    score += code >= 0x3000 ? 1.5 : 0.35;
  }
  return Math.max(1, Math.round(score));
}

function getCompactionBoundaryIndex(session: AgentChatSession | null): number {
  if (!session || !session.compactedUpToMessageId) return -1;
  return session.messages.findIndex((msg) => msg.id === session.compactedUpToMessageId);
}

export interface ActiveModelContextPayload {
  systemTokens: number;
  compactedSummary?: string;
  summaryTurnText?: string;
  activeTurns: AiChatHistoryTurn[];
  currentInputText: string;
}

/**
 * Single source of truth for the exact payload passed to the next model request:
 * (1) base system prompt, (2) accumulated compacted summary, (3) post-boundary user
 * messages and completed (`status === "complete"`) assistant replies, and (4) current
 * serialized draft input (including attached context chip prefixes).
 * Both `buildModelHistory` and `computeContextSegments` derive exclusively from this helper.
 */
export function resolveActiveModelContext(
  session: AgentChatSession | null,
  options?: {
    upToIndexExclusive?: number;
    draftPrompt?: string;
  }
): ActiveModelContextPayload {
  const currentInputText = options?.draftPrompt?.trim() ? options.draftPrompt : "";

  if (!session) {
    return {
      systemTokens: BASE_SYSTEM_TOKENS,
      activeTurns: [],
      currentInputText,
    };
  }

  const limitIdx =
    typeof options?.upToIndexExclusive === "number"
      ? Math.max(0, Math.min(options.upToIndexExclusive, session.messages.length))
      : session.messages.length;

  const boundaryIdx = getCompactionBoundaryIndex(session);
  const useSummary = Boolean(
    session.compactedSummary && boundaryIdx >= 0 && boundaryIdx < limitIdx
  );

  const startIdx = useSummary ? boundaryIdx + 1 : 0;
  const activeMessages = session.messages.slice(startIdx, limitIdx);
  const activeTurns: AiChatHistoryTurn[] = [];

  for (const msg of activeMessages) {
    if (!msg.content.trim()) continue;
    if (msg.role === "user" || msg.status === "complete") {
      activeTurns.push({ role: msg.role, content: msg.content });
    }
  }

  const compactedSummary = useSummary ? session.compactedSummary : undefined;
  const summaryTurnText = compactedSummary ? `[이전 대화 요약]\n${compactedSummary}` : undefined;

  return {
    systemTokens: BASE_SYSTEM_TOKENS,
    compactedSummary,
    summaryTurnText,
    activeTurns,
    currentInputText,
  };
}

/**
 * Builds the exact model request history (accumulated compactedSummary + active messages
 * strictly after the compaction boundary) for both `send` and `regenerate`.
 */
export function buildModelHistory(
  session: AgentChatSession | null,
  upToIndexExclusive?: number
): { history: AiChatHistoryTurn[]; compactedSummary?: string } {
  const payload = resolveActiveModelContext(session, { upToIndexExclusive });
  const history: AiChatHistoryTurn[] = [];
  if (payload.summaryTurnText) {
    history.push({ role: "assistant", content: payload.summaryTurnText });
  }
  history.push(...payload.activeTurns);

  return {
    history,
    compactedSummary: payload.compactedSummary,
  };
}

/**
 * Computes estimated ContextMeter segments 1:1 from `resolveActiveModelContext`
 * (system + accumulated summary + post-boundary active turns + serialized current input),
 * excluding unsent tool outputs, plans, citations, reasoning traces, and unfinished replies.
 */
export function computeContextSegments(
  session: AgentChatSession | null,
  draftInput = ""
): ContextSegment[] {
  const payload = resolveActiveModelContext(session, { draftPrompt: draftInput });
  const summaryTokens = payload.summaryTurnText
    ? estimateTextTokens(payload.summaryTurnText)
    : 0;
  const activeConversationTokens = payload.activeTurns.reduce(
    (sum, turn) => sum + estimateTextTokens(turn.content),
    0
  );
  const currentInputTokens = payload.currentInputText
    ? estimateTextTokens(payload.currentInputText)
    : 0;

  return [
    { key: "system", label: "시스템", tokens: payload.systemTokens },
    { key: "summary", label: "누적 요약", tokens: summaryTokens },
    { key: "active", label: "활성 대화", tokens: activeConversationTokens },
    { key: "input", label: "현재 입력", tokens: currentInputTokens },
  ];
}

function summarizeSnippet(text: string, maxChars: number): string {
  const clean = text
    .replace(/^#+\s*/gm, "")
    .replace(/```[\s\S]*?```/g, " [코드] ")
    .replace(/[*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "";
  return clean.length > maxChars ? `${clean.slice(0, maxChars).trimEnd()}…` : clean;
}

function buildDeltaSummary(messagesToCompact: AgentChatMessage[]): {
  lines: string[];
  turnCount: number;
  lastCompactedId?: string;
} {
  const lines: string[] = [];
  let turnCount = 0;
  let lastCompactedId: string | undefined;

  for (let i = 0; i < messagesToCompact.length; i += 1) {
    const current = messagesToCompact[i];
    if (current.role === "user") {
      const q = summarizeSnippet(current.content, 52);
      const nextMsg = messagesToCompact[i + 1];
      if (nextMsg && nextMsg.role === "assistant") {
        // Strictly exclude interrupted / error / streaming assistant replies from summary.
        if (nextMsg.status === "complete") {
          const a = summarizeSnippet(nextMsg.content, 76);
          if (q || a) {
            lines.push(`- 질문: ${q} / 핵심 답변: ${a || "(구조화 응답)"}`);
            turnCount += 1;
            lastCompactedId = nextMsg.id;
          }
        } else if (q) {
          lines.push(`- 질문: ${q}`);
          turnCount += 1;
          lastCompactedId = nextMsg.id;
        }
        i += 1;
      } else if (q) {
        lines.push(`- 질문: ${q}`);
        turnCount += 1;
        lastCompactedId = current.id;
      }
    } else if (current.role === "assistant" && current.status === "complete") {
      const a = summarizeSnippet(current.content, 76);
      if (a) {
        lines.push(`- 핵심 답변: ${a}`);
        turnCount += 1;
        lastCompactedId = current.id;
      }
    }
  }

  return { lines, turnCount, lastCompactedId };
}

/**
 * Recomputes compaction state when regenerating the assistant reply for `userIndex`.
 * - Never creates a compaction boundary when no `compactedSummary` exists.
 * - Preserves existing compaction untouched when the boundary is strictly before `userIndex`.
 * - When the regenerated turn was already inside the compacted span (`boundaryIdx >= userIndex`),
 *   recomputes `compactedSummary`, `compactedUpToMessageId`, and `compactedTurns` purely from
 *   messages strictly before `userIndex` (or clears all fields if none precede it).
 */
export function resolveCompactionForRegenerate(
  session: AgentChatSession,
  userIndex: number
): Pick<
  AgentChatSession,
  "compactedSummary" | "compactedUpToMessageId" | "compactedTurns" | "compactedAt"
> {
  if (!session.compactedSummary || !session.compactedUpToMessageId) {
    return {
      compactedSummary: undefined,
      compactedUpToMessageId: undefined,
      compactedTurns: undefined,
      compactedAt: undefined,
    };
  }

  const boundaryIdx = getCompactionBoundaryIndex(session);
  if (boundaryIdx < 0) {
    return {
      compactedSummary: undefined,
      compactedUpToMessageId: undefined,
      compactedTurns: undefined,
      compactedAt: undefined,
    };
  }

  if (boundaryIdx < userIndex) {
    return {
      compactedSummary: session.compactedSummary,
      compactedUpToMessageId: session.compactedUpToMessageId,
      compactedTurns: session.compactedTurns,
      compactedAt: session.compactedAt,
    };
  }

  const prefixMessages = session.messages.slice(0, Math.max(0, userIndex));
  const { lines, turnCount, lastCompactedId } = buildDeltaSummary(prefixMessages);
  if (lines.length === 0 || !lastCompactedId) {
    return {
      compactedSummary: undefined,
      compactedUpToMessageId: undefined,
      compactedTurns: undefined,
      compactedAt: undefined,
    };
  }

  return {
    compactedSummary: lines.join("\n"),
    compactedUpToMessageId: lastCompactedId,
    compactedTurns: Math.max(1, turnCount),
    compactedAt: session.compactedAt ?? new Date().toISOString(),
  };
}

/**
 * Returns true if the session has at least one post-boundary message eligible for compaction
 * (user prompt or completed assistant reply).
 */
export function hasCompactableActiveTurns(session: AgentChatSession | null): boolean {
  if (!session || session.messages.length === 0) return false;
  const boundaryIdx = getCompactionBoundaryIndex(session);
  const activeMessages =
    boundaryIdx >= 0 ? session.messages.slice(boundaryIdx + 1) : session.messages;
  return activeMessages.some(
    (msg) =>
      Boolean(msg.content.trim()) && (msg.role === "user" || msg.status === "complete")
  );
}

/**
 * Non-destructive model context compaction:
 * - Preserves ALL displayed & stored `session.messages` verbatim (zero truncation/deletion).
 * - Summarizes user questions and completed assistant answers only (excludes interrupted/error/streaming).
 * - Accumulates onto existing `compactedSummary` across repeated Compact actions.
 * - Advances `compactedUpToMessageId` so next requests & ContextMeter count only
 *   accumulated summary + post-boundary active messages.
 */
export function compactSessionContext(session: AgentChatSession): {
  session: AgentChatSession;
  savedTokens: number;
} {
  if (session.messages.length === 0) {
    return { session, savedTokens: 0 };
  }

  // Never compact while a message is actively streaming.
  if (session.messages.some((m) => m.status === "streaming")) {
    return { session, savedTokens: 0 };
  }

  const beforeTokens = computeContextSegments(session).reduce((sum, s) => sum + s.tokens, 0);
  const boundaryIdx = getCompactionBoundaryIndex(session);
  const activeMessages = boundaryIdx >= 0 ? session.messages.slice(boundaryIdx + 1) : session.messages;

  if (activeMessages.length === 0) {
    return { session, savedTokens: 0 };
  }

  // When > 2 active messages exist, compact everything before the most recent turn (keep latest 2 active).
  // When 1-2 active messages remain, compact that remaining active turn too so repeated Compact accumulates.
  const sliceCount = activeMessages.length > 2 ? activeMessages.length - 2 : activeMessages.length;
  const toCompact = activeMessages.slice(0, sliceCount);
  if (toCompact.length === 0) {
    return { session, savedTokens: 0 };
  }

  const { lines, turnCount, lastCompactedId } = buildDeltaSummary(toCompact);
  if (lines.length === 0 || !lastCompactedId) {
    return { session, savedTokens: 0 };
  }

  const existingSummary = session.compactedSummary?.trim() ?? "";
  const accumulatedSummary = existingSummary
    ? `${existingSummary}\n${lines.join("\n")}`
    : lines.join("\n");

  const nextSession: AgentChatSession = {
    ...session,
    // Keep original messages 100% intact.
    messages: session.messages,
    compactedSummary: accumulatedSummary,
    compactedUpToMessageId: lastCompactedId,
    compactedTurns: (session.compactedTurns ?? 0) + Math.max(1, turnCount),
    compactedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const afterTokens = computeContextSegments(nextSession).reduce((sum, s) => sum + s.tokens, 0);
  const savedTokens = Math.max(0, beforeTokens - afterTokens);

  return {
    session: nextSession,
    savedTokens,
  };
}
