import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, MoreHorizontal, Pencil, SquarePen, Trash2, X } from "lucide-react";
import { mockAiChatTransport } from "../transport/mockTransport";
import { useIsomorphicLayoutEffect } from "../utils/useIsomorphicLayoutEffect";
import {
  buildModelHistory,
  createEmptySession,
  createId,
  createLocalStorageSessionAdapter,
  DEFAULT_STORAGE_PREFIX,
  deriveSessionTitle,
  finalizeUnfinishedMessage,
  normalizeUserScopeKey,
  resolveCompactionForRegenerate,
  type SessionStorageAdapter,
  sortSessionsByUpdatedAtDesc,
} from "../storage/sessionStore";
import type {
  AgentActivityStep,
  AgentChatMessage,
  AgentChatSession,
  AgentCodeBlockData,
  AgentModelId,
  AgentStreamOptions,
  AgentToolResultData,
  AiChatHistoryTurn,
  AiChatStreamEvent,
  AiChatTransport,
} from "../transport/types";
import type { AgentProgressLabels } from "./AgentProgress";
import { BetaMessageRow } from "./BetaMessageRow";
import { BetaMessageScroller } from "./BetaMessageScroller";
import { BetaPromptComposer } from "./BetaPromptComposer";
import {
  type BetaSuggestionItem,
  BetaWelcomeHero,
  BetaWelcomeSuggestions,
} from "./BetaWelcomeScreen";
import { useAiChatWorkspace } from "../providers/AiChatWorkspaceProvider";

function mergeActivityStep(
  existing: AgentActivityStep[] | undefined,
  incoming: AgentActivityStep
): AgentActivityStep[] {
  const list = existing ? [...existing] : [];
  const index = list.findIndex((item) => item.id === incoming.id);
  if (index >= 0) {
    list[index] = { ...list[index], ...incoming };
    return list;
  }
  return [...list, incoming];
}

function mergeToolResult(
  existing: AgentToolResultData[] | undefined,
  incoming: AgentToolResultData
): AgentToolResultData[] {
  const list = existing ? [...existing] : [];
  const index = list.findIndex((item) => item.id === incoming.id);
  if (index >= 0) {
    list[index] = { ...list[index], ...incoming };
    return list;
  }
  return [...list, incoming];
}

function mergeCodeBlock(
  existing: AgentCodeBlockData[] | undefined,
  incoming: AgentCodeBlockData
): AgentCodeBlockData[] {
  const list = existing ? [...existing] : [];
  const index = list.findIndex((item) => item.id === incoming.id);
  if (index >= 0) {
    list[index] = { ...list[index], ...incoming };
    return list;
  }
  return [...list, incoming];
}

function stripLeadingContextLine(prompt: string): string {
  const lines = prompt.trim().split("\n");
  const first = lines[0] ?? "";
  if (
    /\[컨텍스트:[^\]]+\]/.test(first) &&
    first.replace(/\[컨텍스트:[^\]]+\]/g, "").trim() === "" &&
    lines.length > 1
  ) {
    return lines.slice(1).join("\n").trim();
  }
  return prompt.trim();
}

export type AiChatTheme = "light" | "dark" | "system";

export interface AiChatViewportMetrics {
  hasConversation: boolean;
  popoverOpen: boolean;
}

export interface AiChatProps {
  /** Account identifier used to isolate persisted sessions across account switches. */
  userId?: string | null;
  /** Injectable transport adapter (defaults to local mock streaming transport). */
  transport?: AiChatTransport;
  /** Injectable session storage adapter (used when rendered outside AiChatWorkspaceProvider). */
  storage?: SessionStorageAdapter;
  /** Storage key prefix when using the default localStorage adapter (default: "ai-chat"). */
  storagePrefix?: string;
  /** Visual theme override ("light" | "dark" | "system"). Omit to inherit host `data-theme`/`.dark`. */
  theme?: AiChatTheme;
  /** Optional className merged onto the scoped `.ai-chat-root` wrapper. */
  className?: string;
  /** Optional inline styles (including CSS custom property overrides) on `.ai-chat-root`. */
  style?: React.CSSProperties;
  /** Custom window event name that closes open popovers when a host mobile overlay opens. */
  mobileModalEventName?: string;
  /** Optional label overrides forwarded to AgentProgress. */
  labels?: Partial<AgentProgressLabels>;
  /** Optional BCP 47 locale tag for AgentProgress timer formatting. */
  locale?: string;
  /** Optional starter suggestion cards displayed on the empty welcome screen. */
  suggestions?: readonly BetaSuggestionItem[];
  /** Optional headline rendered on the empty welcome screen. */
  welcomeTitle?: string;
  /** Called whenever the active session changes. */
  onSessionChange?: (session: AgentChatSession | null) => void;
  /** Called when a stream emits or throws an error. */
  onError?: (message: string) => void;
  /** Optional host notification for conversation/popover state changes (zero document.body mutation). */
  onViewportMetricsChange?: (metrics: AiChatViewportMetrics) => void;
  /** Whether Work Area open actions are shown on code/plan/tool cards when inside AiChatWorkspaceProvider (default: true). */
  showWorkArea?: boolean;
}

function useResolvedTheme(theme?: AiChatTheme): "light" | "dark" | undefined {
  const [systemDark, setSystemDark] = useState<boolean>(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return Boolean(window.matchMedia("(prefers-color-scheme: dark)").matches);
  });

  useEffect(() => {
    if (theme !== "system") return undefined;
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    setSystemDark(Boolean(mq.matches));
    const onChange = (event: MediaQueryListEvent) => setSystemDark(Boolean(event.matches));
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    }
    if (typeof mq.addListener === "function") {
      mq.addListener(onChange);
      return () => mq.removeListener(onChange);
    }
    return undefined;
  }, [theme]);

  if (!theme) return undefined;
  if (theme === "system") return systemDark ? "dark" : "light";
  return theme;
}

interface AgentChatWorkspaceInnerProps {
  userId: string | null;
  transport: AiChatTransport;
  storage: SessionStorageAdapter;
  resolvedTheme?: "light" | "dark";
  className?: string;
  style?: React.CSSProperties;
  mobileModalEventName: string;
  labels?: Partial<AgentProgressLabels>;
  locale?: string;
  suggestions?: readonly BetaSuggestionItem[];
  welcomeTitle?: string;
  onSessionChange?: (session: AgentChatSession | null) => void;
  onError?: (message: string) => void;
  onViewportMetricsChange?: (metrics: AiChatViewportMetrics) => void;
  showWorkArea: boolean;
}

/**
 * Per-account workspace instance keyed by `userId`.
 * Keyed remount + `loadedUserIdRef` + `hasMutatedRef` guarantees switching accounts
 * never writes Account A's sessions onto Account B's storage key and aborts
 * in-flight streams immediately.
 */
function AgentChatWorkspaceInner({
  userId,
  transport,
  storage,
  resolvedTheme,
  className,
  style,
  mobileModalEventName,
  labels,
  locale,
  suggestions,
  welcomeTitle,
  onSessionChange,
  onError,
  onViewportMetricsChange,
  showWorkArea,
}: AgentChatWorkspaceInnerProps) {
  const workspace = useAiChatWorkspace();
  const effectiveStorage = workspace ? workspace.storage : storage;
  const storageRef = useRef(effectiveStorage);
  storageRef.current = effectiveStorage;
  const [localSessions, setLocalSessionsState] = useState<AgentChatSession[]>(() =>
    workspace ? [] : storage.load(userId)
  );
  const [localActiveSessionId, setLocalActiveSessionId] = useState<string | null>(null);
  const [draftModel, setDraftModel] = useState<AgentModelId>("balanced");
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [liveStatus, setLiveStatus] = useState<string>("");
  const [optionsMenuOpen, setOptionsMenuOpen] = useState(false);
  const [optionsMenuAlignRight, setOptionsMenuAlignRight] = useState(false);
  const [composerPopoverOpen, setComposerPopoverOpen] = useState(false);
  const [renamingTitle, setRenamingTitle] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  const [composerResetSignal, setComposerResetSignal] = useState(0);
  const [turnSubmitSignal, setTurnSubmitSignal] = useState(0);
  const [enabledTools, setEnabledTools] = useState<string[]>([
    "web-search",
    "code-runner",
    "doc-builder",
  ]);
  const [connectedApps, setConnectedApps] = useState<string[]>(["docs", "sheets"]);
  const [requireApproval, setRequireApproval] = useState(false);

  const optionsMenuId = useId();
  const chatShellRef = useRef<HTMLDivElement>(null);
  const optionsTriggerRef = useRef<HTMLButtonElement>(null);
  const optionsMenuRef = useRef<HTMLDivElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const renameComposingRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const activeStreamTargetRef = useRef<{
    sessionId: string;
    assistantId: string;
    startedAt: number;
  } | null>(null);
  const scopeKey = normalizeUserScopeKey(userId);
  const mountedRef = useRef(true);
  const loadedScopeKeyRef = useRef(scopeKey);
  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  const hasMutatedSessionsRef = useRef(false);
  const lastShellNonceRef = useRef(workspace?.lastShellAction?.nonce ?? 0);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onViewportMetricsChangeRef = useRef(onViewportMetricsChange);
  onViewportMetricsChangeRef.current = onViewportMetricsChange;
  const lastViewportMetricsRef = useRef<AiChatViewportMetrics | null>(null);
  // Track newly submitted user message IDs (`messageId -> sessionId`) so entrance motion plays once on send
  // and never replays on session switches (`A->B->A`) or storage restoration.
  const freshUserMessageIdsRef = useRef<Map<string, string>>(new Map());

  const consumeFreshUserMessage = useCallback((messageId: string) => {
    freshUserMessageIdsRef.current.delete(messageId);
  }, []);

  const sessions = workspace ? workspace.sessions : localSessions;
  const activeSessionId = workspace ? workspace.activeSessionId : localActiveSessionId;
  const setActiveSessionId = workspace ? workspace.setActiveSessionId : setLocalActiveSessionId;

  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;

  const setSessions = useCallback(
    (updater: React.SetStateAction<AgentChatSession[]>) => {
      if (workspace) {
        workspace.setSessions(updater);
        return;
      }
      hasMutatedSessionsRef.current = true;
      setLocalSessionsState(updater);
    },
    [workspace]
  );

  // Persist sessions strictly for the normalized account scope this workspace loaded when running standalone.
  useEffect(() => {
    if (workspace) return;
    if (!hasMutatedSessionsRef.current) return;
    if (loadedScopeKeyRef.current !== scopeKey) return;
    storageRef.current.save(userIdRef.current, localSessions);
  }, [workspace, scopeKey, localSessions]);

  // Abort active stream on unmount (including view navigation away or account switch).
  // Finalize any in-flight assistant message cleanly into `interrupted` in both provider state
  // (when same user navigates views) and this account's storage so returning never hangs in `streaming`.
  useEffect(() => {
    mountedRef.current = true;
    const capturedScopeKey = loadedScopeKeyRef.current;
    const capturedUserId = userIdRef.current;
    return () => {
      mountedRef.current = false;
      const controller = abortRef.current;
      const target = activeStreamTargetRef.current;
      abortRef.current = null;
      activeStreamTargetRef.current = null;
      controller?.abort();

      if (target) {
        const elapsedMs = Math.max(0, Math.round(Date.now() - target.startedAt));
        const finalized = sessionsRef.current.map((session) => {
          if (session.id !== target.sessionId) return session;
          return {
            ...session,
            updatedAt: new Date().toISOString(),
            messages: session.messages.map((msg) =>
              msg.id === target.assistantId && msg.status === "streaming"
                ? finalizeUnfinishedMessage(msg, "interrupted", undefined, elapsedMs)
                : msg
            ),
          };
        });
        storageRef.current.save(capturedUserId, finalized);
        const currentWs = workspaceRef.current;
        if (currentWs && normalizeUserScopeKey(currentWs.userId) === capturedScopeKey) {
          currentWs.setSessions((prev) =>
            prev.map((session) => {
              if (session.id !== target.sessionId) return session;
              return {
                ...session,
                updatedAt: new Date().toISOString(),
                messages: session.messages.map((msg) =>
                  msg.id === target.assistantId && msg.status === "streaming"
                    ? finalizeUnfinishedMessage(msg, "interrupted", undefined, elapsedMs)
                    : msg
                ),
              };
            })
          );
        }
      }
    };
  }, []);

  const activeSession = useMemo(
    () => sessions.find((item) => item.id === activeSessionId) ?? null,
    [sessions, activeSessionId]
  );

  useEffect(() => {
    onSessionChange?.(activeSession);
  }, [activeSession, onSessionChange]);

  // Drop any unconsumed entrance flags belonging to inactive sessions whenever the active session changes.
  useEffect(() => {
    freshUserMessageIdsRef.current.forEach((sessionId, messageId) => {
      if (sessionId !== activeSessionId) {
        freshUserMessageIdsRef.current.delete(messageId);
      }
    });
  }, [activeSessionId]);

  const activeModel: AgentModelId = activeSession ? activeSession.model : draftModel;
  const messages = useMemo(() => activeSession?.messages ?? [], [activeSession]);
  const hasConversation = messages.length > 0;

  // Close open header popover immediately when a host mobile overlay modal activates.
  useEffect(() => {
    if (!mobileModalEventName) return;
    const handleMobileModalOpen = () => {
      setOptionsMenuOpen(false);
    };
    window.addEventListener(mobileModalEventName, handleMobileModalOpen);
    return () => window.removeEventListener(mobileModalEventName, handleMobileModalOpen);
  }, [mobileModalEventName]);

  // Notify optional host callback ONLY when measured values actually change so
  // inline callbacks never trigger render loops in parent hosts.
  useEffect(() => {
    const popoverOpen = optionsMenuOpen || composerPopoverOpen;
    const prev = lastViewportMetricsRef.current;
    if (prev && prev.hasConversation === hasConversation && prev.popoverOpen === popoverOpen) {
      return;
    }
    const next: AiChatViewportMetrics = { hasConversation, popoverOpen };
    lastViewportMetricsRef.current = next;
    onViewportMetricsChangeRef.current?.(next);
  }, [hasConversation, optionsMenuOpen, composerPopoverOpen]);

  // Keep breadcrumb `…` menu clamped inside shell/viewport bounds and focus first item on open (Blocking #3).
  useIsomorphicLayoutEffect(() => {
    if (!optionsMenuOpen) return;

    const updateMenuAlignment = () => {
      const triggerEl = optionsTriggerRef.current;
      const menuEl = optionsMenuRef.current;
      if (!triggerEl) return;
      const triggerRect = triggerEl.getBoundingClientRect();
      const shellRect = chatShellRef.current?.getBoundingClientRect();
      const rightBound =
        shellRect && shellRect.width > 0 ? shellRect.right - 8 : window.innerWidth - 8;
      const menuWidth = menuEl && menuEl.offsetWidth > 0 ? menuEl.offsetWidth : 156;
      const overflowsRight = triggerRect.left + menuWidth > rightBound;
      setOptionsMenuAlignRight(overflowsRight);
    };

    updateMenuAlignment();
    const firstItem = optionsMenuRef.current?.querySelector<HTMLButtonElement>(
      '[role="menuitem"]:not([disabled])'
    );
    firstItem?.focus({ preventScroll: true });

    window.addEventListener("resize", updateMenuAlignment);
    return () => window.removeEventListener("resize", updateMenuAlignment);
  }, [optionsMenuOpen]);

  // Close top breadcrumb options menu on outside pointer down or Escape (ignore while inert, Blocking #2).
  useEffect(() => {
    if (!optionsMenuOpen) return;
    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (optionsMenuRef.current?.contains(target)) return;
      if (optionsTriggerRef.current?.contains(target)) return;
      setOptionsMenuOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (optionsTriggerRef.current?.closest("[inert]")) return;
      event.preventDefault();
      setOptionsMenuOpen(false);
      optionsTriggerRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [optionsMenuOpen]);

  // Focus inline rename input cleanly when entering breadcrumb rename mode.
  useEffect(() => {
    if (!renamingTitle) return;
    requestAnimationFrame(() => {
      renameInputRef.current?.focus({ preventScroll: true });
      renameInputRef.current?.select();
    });
  }, [renamingTitle]);

  const stopActiveStream = useCallback(
    (markInterrupted = true) => {
      const controller = abortRef.current;
      const target = activeStreamTargetRef.current;
      abortRef.current = null;
      activeStreamTargetRef.current = null;

      if (controller) {
        controller.abort();
      }

      if (markInterrupted && target) {
        const elapsedMs = Math.max(0, Math.round(Date.now() - target.startedAt));
        setSessions((prev) =>
          prev.map((session) => {
            if (session.id !== target.sessionId) return session;
            return {
              ...session,
              updatedAt: new Date().toISOString(),
              messages: session.messages.map((msg) =>
                msg.id === target.assistantId && msg.status === "streaming"
                  ? finalizeUnfinishedMessage(msg, "interrupted", undefined, elapsedMs)
                  : msg
              ),
            };
          })
        );
      }

      setIsStreaming(false);
      setLiveStatus("");
    },
    [setSessions]
  );

  const updateAssistantMessage = useCallback(
    (
      sessionId: string,
      assistantId: string,
      updater: (msg: AgentChatMessage) => AgentChatMessage
    ) => {
      setSessions((prev) =>
        prev.map((session) => {
          if (session.id !== sessionId) return session;
          return {
            ...session,
            updatedAt: new Date().toISOString(),
            messages: session.messages.map((msg) => (msg.id === assistantId ? updater(msg) : msg)),
          };
        })
      );
    },
    [setSessions]
  );

  const runAssistantStream = useCallback(
    async (params: {
      sessionId: string;
      assistantId: string;
      model: AgentModelId;
      prompt: string;
      history: AiChatHistoryTurn[];
      compactedSummary?: string;
      options?: AgentStreamOptions;
    }) => {
      const { sessionId, assistantId, model, prompt, history, compactedSummary, options } = params;
      const controller = new AbortController();
      const startedAt = Date.now();
      abortRef.current = controller;
      activeStreamTargetRef.current = { sessionId, assistantId, startedAt };
      setIsStreaming(true);
      setLiveStatus("요청을 분석하고 있어요…");

      let settled = false;
      let receivedDone = false;

      const isCurrent = () =>
        mountedRef.current && abortRef.current === controller && !controller.signal.aborted;

      const handleEvent = (event: AiChatStreamEvent) => {
        if (!isCurrent()) return;

        if (event.type === "status") {
          setLiveStatus(event.status);
          return;
        }

        if (event.type === "reasoning") {
          updateAssistantMessage(sessionId, assistantId, (msg) => ({
            ...msg,
            activitySteps: mergeActivityStep(msg.activitySteps, event.step),
          }));
          return;
        }

        if (event.type === "plan") {
          updateAssistantMessage(sessionId, assistantId, (msg) => ({
            ...msg,
            plan: event.plan,
          }));
          return;
        }

        if (event.type === "tool") {
          updateAssistantMessage(sessionId, assistantId, (msg) => ({
            ...msg,
            tools: mergeToolResult(msg.tools, event.tool),
          }));
          return;
        }

        if (event.type === "code") {
          updateAssistantMessage(sessionId, assistantId, (msg) => ({
            ...msg,
            codeBlocks: mergeCodeBlock(msg.codeBlocks, event.block),
          }));
          return;
        }

        if (event.type === "sources") {
          updateAssistantMessage(sessionId, assistantId, (msg) => ({
            ...msg,
            sources: event.sources,
          }));
          return;
        }

        if (event.type === "token") {
          updateAssistantMessage(sessionId, assistantId, (msg) => ({
            ...msg,
            content: msg.content + event.content,
          }));
          return;
        }

        if (event.type === "done") {
          receivedDone = true;
          settled = true;
          const resolvedDurationMs =
            typeof event.durationMs === "number" &&
            Number.isFinite(event.durationMs) &&
            event.durationMs >= 0
              ? event.durationMs
              : Math.max(0, Math.round(Date.now() - startedAt));
          updateAssistantMessage(sessionId, assistantId, (msg) => {
            const isApprovalWait = Boolean(
              event.awaitingApproval ||
                msg.plan?.items.some((item) => item.id === "approval-checkpoint")
            );
            const settledPlan =
              isApprovalWait && msg.plan
                ? {
                    ...msg.plan,
                    items: msg.plan.items.map((item) =>
                      item.status === "in-progress" ? { ...item, status: "pending" as const } : item
                    ),
                  }
                : msg.plan;
            return {
              ...msg,
              status: "complete",
              awaitingApproval: isApprovalWait ? true : undefined,
              activityDurationMs: resolvedDurationMs,
              activitySteps: msg.activitySteps?.map((step) => ({ ...step, status: "complete" })),
              plan: settledPlan,
              codeBlocks: msg.codeBlocks?.map((block) =>
                block.status === "streaming" ? { ...block, status: "complete" } : block
              ),
            };
          });
          abortRef.current = null;
          activeStreamTargetRef.current = null;
          setIsStreaming(false);
          setLiveStatus("");
          return;
        }

        if (event.type === "error") {
          settled = true;
          const elapsedMs = Math.max(0, Math.round(Date.now() - startedAt));
          updateAssistantMessage(sessionId, assistantId, (msg) =>
            finalizeUnfinishedMessage(msg, "error", event.message, elapsedMs)
          );
          onErrorRef.current?.(event.message);
          abortRef.current = null;
          activeStreamTargetRef.current = null;
          setIsStreaming(false);
          setLiveStatus("");
        }
      };

      try {
        await transport.streamReply({
          sessionId,
          model,
          prompt,
          history,
          compactedSummary,
          options,
          signal: controller.signal,
          onEvent: handleEvent,
        });

        // Stream generator exited early without emitting `done` -> abnormal termination (`interrupted`).
        if (isCurrent() && !settled && !receivedDone) {
          const elapsedMs = Math.max(0, Math.round(Date.now() - startedAt));
          updateAssistantMessage(sessionId, assistantId, (msg) =>
            finalizeUnfinishedMessage(msg, "interrupted", undefined, elapsedMs)
          );
          abortRef.current = null;
          activeStreamTargetRef.current = null;
          setIsStreaming(false);
          setLiveStatus("");
        }
      } catch {
        if (isCurrent() && !settled) {
          const message = "응답을 생성하는 중 오류가 발생했습니다.";
          const elapsedMs = Math.max(0, Math.round(Date.now() - startedAt));
          updateAssistantMessage(sessionId, assistantId, (msg) =>
            finalizeUnfinishedMessage(msg, "error", message, elapsedMs)
          );
          onErrorRef.current?.(message);
          abortRef.current = null;
          activeStreamTargetRef.current = null;
          setIsStreaming(false);
          setLiveStatus("");
        }
      }
    },
    [transport, updateAssistantMessage]
  );

  const sendPrompt = useCallback(
    (rawPrompt: string, explicitModel?: AgentModelId) => {
      const trimmed = rawPrompt.trim();
      if (!trimmed || isStreaming) return;

      const resolvedModel = explicitModel ?? activeModel;
      const titleSource = stripLeadingContextLine(trimmed);
      const now = new Date().toISOString();
      const userMessage: AgentChatMessage = {
        id: createId("msg"),
        role: "user",
        content: trimmed,
        model: resolvedModel,
        status: "complete",
        createdAt: now,
      };
      const assistantMessage: AgentChatMessage = {
        id: createId("msg"),
        role: "assistant",
        content: "",
        model: resolvedModel,
        status: "streaming",
        createdAt: now,
        activitySteps: [],
      };

      let targetSessionId = activeSession?.id ?? null;
      let history: AiChatHistoryTurn[] = [];
      let compactedSummary: string | undefined;

      if (activeSession) {
        freshUserMessageIdsRef.current.set(userMessage.id, activeSession.id);
        const modelCtx = buildModelHistory(activeSession);
        history = modelCtx.history;
        compactedSummary = modelCtx.compactedSummary;

        const shouldUpdateTitle =
          activeSession.messages.length === 0 && activeSession.title === "새 대화";
        const nextTitle = shouldUpdateTitle ? deriveSessionTitle(titleSource) : activeSession.title;

        setSessions((prev) => {
          const updated = prev.map((session) =>
            session.id === activeSession.id
              ? {
                  ...session,
                  title: nextTitle,
                  model: resolvedModel,
                  updatedAt: now,
                  messages: [...session.messages, userMessage, assistantMessage],
                }
              : session
          );
          return updated.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
        });
      } else {
        const fresh = createEmptySession(resolvedModel, deriveSessionTitle(titleSource));
        fresh.messages = [userMessage, assistantMessage];
        targetSessionId = fresh.id;
        freshUserMessageIdsRef.current.set(userMessage.id, fresh.id);
        setSessions((prev) => [fresh, ...prev]);
        setActiveSessionId(fresh.id);
      }

      setDraftModel(resolvedModel);
      setInput("");
      setOptionsMenuOpen(false);
      setRenamingTitle(false);
      setTurnSubmitSignal((prev) => prev + 1);

      const streamOptions: AgentStreamOptions = {
        enabledTools,
        connectedApps,
        requireApproval,
      };

      if (targetSessionId) {
        void runAssistantStream({
          sessionId: targetSessionId,
          assistantId: assistantMessage.id,
          model: resolvedModel,
          prompt: trimmed,
          history,
          compactedSummary,
          options: streamOptions,
        });
      }
    },
    [
      activeModel,
      activeSession,
      connectedApps,
      enabledTools,
      isStreaming,
      requireApproval,
      runAssistantStream,
      setActiveSessionId,
      setSessions,
    ]
  );

  const handleRegenerate = useCallback(
    (assistantIndex: number) => {
      if (!activeSession || isStreaming) return;
      // N4: Only allow regenerating the final message in the session so trailing user turns are never truncated.
      if (assistantIndex !== activeSession.messages.length - 1) return;
      const targetMessage = activeSession.messages[assistantIndex];
      if (!targetMessage || targetMessage.role !== "assistant") return;

      let userPrompt = "";
      let userIndex = -1;
      for (let i = assistantIndex - 1; i >= 0; i -= 1) {
        if (activeSession.messages[i].role === "user") {
          userPrompt = activeSession.messages[i].content;
          userIndex = i;
          break;
        }
      }
      if (!userPrompt || userIndex < 0) return;

      // Recompute compaction state strictly before `userIndex` (never synthesize a fake
      // boundary on uncompacted sessions; recompute summary + boundary when regenerating
      // an already-compacted reply) and apply identically to both history and saved state.
      const recomputedCompaction = resolveCompactionForRegenerate(activeSession, userIndex);
      const sessionForHistory: AgentChatSession = {
        ...activeSession,
        ...recomputedCompaction,
      };
      const { history, compactedSummary } = buildModelHistory(sessionForHistory, userIndex);

      const now = new Date().toISOString();
      const freshAssistant: AgentChatMessage = {
        id: createId("msg"),
        role: "assistant",
        content: "",
        model: activeSession.model,
        status: "streaming",
        createdAt: now,
        activitySteps: [],
      };

      setSessions((prev) =>
        prev.map((session) => {
          if (session.id !== activeSession.id) return session;
          const nextMessages = [...session.messages.slice(0, assistantIndex), freshAssistant];
          return {
            ...session,
            updatedAt: now,
            messages: nextMessages,
            ...recomputedCompaction,
          };
        })
      );

      void runAssistantStream({
        sessionId: activeSession.id,
        assistantId: freshAssistant.id,
        model: activeSession.model,
        prompt: userPrompt,
        history,
        compactedSummary,
        options: {
          enabledTools,
          connectedApps,
          requireApproval,
        },
      });
    },
    [
      activeSession,
      connectedApps,
      enabledTools,
      isStreaming,
      requireApproval,
      runAssistantStream,
      setSessions,
    ]
  );

  const resetComposerBoundary = useCallback(() => {
    setInput("");
    setOptionsMenuOpen(false);
    setRenamingTitle(false);
    setComposerResetSignal((prev) => prev + 1);
  }, []);

  // React strictly to real shell navigation events (actual session switch, active session delete,
  // or explicit New Chat) — inactive delete or re-clicking active session never resets draft or aborts stream (B3).
  useEffect(() => {
    const action = workspace?.lastShellAction;
    if (!action) return;
    if (action.nonce === lastShellNonceRef.current) return;
    lastShellNonceRef.current = action.nonce;

    if (action.type === "select") {
      stopActiveStream(true);
      const next = sessionsRef.current.find((item) => item.id === action.sessionId);
      if (next) setDraftModel(next.model);
      resetComposerBoundary();
    } else if (action.type === "new") {
      stopActiveStream(true);
      setDraftModel("balanced");
      resetComposerBoundary();
    } else if (action.type === "delete-active") {
      stopActiveStream(false);
      setDraftModel("balanced");
      resetComposerBoundary();
    }
  }, [workspace?.lastShellAction, resetComposerBoundary, stopActiveStream]);

  const handleNewChat = useCallback(() => {
    stopActiveStream(true);
    setActiveSessionId(null);
    setDraftModel("balanced");
    resetComposerBoundary();
  }, [resetComposerBoundary, setActiveSessionId, stopActiveStream]);

  const handleRenameSession = useCallback(
    (id: string, title: string) => {
      const cleaned = title.trim();
      if (!cleaned) return;
      setSessions((prev) =>
        sortSessionsByUpdatedAtDesc(
          prev.map((session) =>
            session.id === id ? { ...session, title: cleaned, updatedAt: new Date().toISOString() } : session
          )
        )
      );
    },
    [setSessions]
  );

  const handleDeleteSession = useCallback(
    (id: string) => {
      if (activeStreamTargetRef.current?.sessionId === id) {
        stopActiveStream(false);
      }
      setSessions((prev) => prev.filter((session) => session.id !== id));
      if (activeSessionId === id) {
        setActiveSessionId(null);
        setDraftModel("balanced");
        resetComposerBoundary();
      }
    },
    [activeSessionId, resetComposerBoundary, setActiveSessionId, setSessions, stopActiveStream]
  );

  const handleStartBreadcrumbRename = useCallback(() => {
    if (!activeSession) return;
    setOptionsMenuOpen(false);
    setRenameDraft(activeSession.title);
    setRenamingTitle(true);
  }, [activeSession]);

  const handleCommitBreadcrumbRename = useCallback(() => {
    if (renameComposingRef.current) return;
    if (!activeSession) {
      setRenamingTitle(false);
      return;
    }
    const cleaned = renameDraft.trim();
    if (cleaned && cleaned !== activeSession.title) {
      handleRenameSession(activeSession.id, cleaned);
    }
    setRenamingTitle(false);
    requestAnimationFrame(() => {
      optionsTriggerRef.current?.focus({ preventScroll: true });
    });
  }, [activeSession, handleRenameSession, renameDraft]);

  const handleCancelBreadcrumbRename = useCallback(() => {
    setRenamingTitle(false);
    setRenameDraft("");
    requestAnimationFrame(() => {
      optionsTriggerRef.current?.focus({ preventScroll: true });
    });
  }, []);

  const handleOptionsMenuKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    const menuEl = optionsMenuRef.current;
    if (!menuEl) return;
    const items = Array.from(
      menuEl.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])')
    );
    if (items.length === 0) return;

    const currentIdx = items.findIndex((item) => item === document.activeElement);

    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = items[currentIdx < 0 ? 0 : (currentIdx + 1) % items.length];
      next?.focus({ preventScroll: true });
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      const next =
        items[currentIdx < 0 ? items.length - 1 : (currentIdx - 1 + items.length) % items.length];
      next?.focus({ preventScroll: true });
    } else if (event.key === "Home") {
      event.preventDefault();
      items[0]?.focus({ preventScroll: true });
    } else if (event.key === "End") {
      event.preventDefault();
      items[items.length - 1]?.focus({ preventScroll: true });
    } else if (event.key === "Tab") {
      setOptionsMenuOpen(false);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOptionsMenuOpen(false);
      optionsTriggerRef.current?.focus({ preventScroll: true });
    }
  }, []);

  const handleModelChange = useCallback(
    (nextModel: AgentModelId) => {
      setDraftModel(nextModel);
      if (activeSession) {
        setSessions((prev) =>
          prev.map((session) =>
            session.id === activeSession.id ? { ...session, model: nextModel } : session
          )
        );
      }
    },
    [activeSession, setSessions]
  );

  const handleSelectSuggestion = useCallback(
    (item: BetaSuggestionItem) => {
      setComposerResetSignal((prev) => prev + 1);
      sendPrompt(item.prompt, item.recommendedModel ?? activeModel);
    },
    [activeModel, sendPrompt]
  );

  const handleComposerPopoverOpen = useCallback(() => {
    setOptionsMenuOpen(false);
  }, []);

  const lastAssistantIndex = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === "assistant") return i;
    }
    return -1;
  }, [messages]);

  const handleToggleTool = useCallback((toolId: string) => {
    setEnabledTools((prev) =>
      prev.includes(toolId) ? prev.filter((id) => id !== toolId) : [...prev, toolId]
    );
  }, []);

  const handleToggleApp = useCallback((appId: string) => {
    setConnectedApps((prev) =>
      prev.includes(appId) ? prev.filter((id) => id !== appId) : [...prev, appId]
    );
  }, []);

  const handleToggleApproval = useCallback(() => {
    setRequireApproval((prev) => !prev);
  }, []);

  const lastMessage = messages[messages.length - 1];
  const scrollSignal = `${activeSession?.id ?? "draft"}:${messages.length}:${lastMessage?.content.length ?? 0}:${lastMessage?.activitySteps?.length ?? 0}:${lastMessage?.tools?.length ?? 0}:${lastMessage?.codeBlocks?.length ?? 0}:${lastMessage?.status ?? ""}`;

  const composerElement = (
    <BetaPromptComposer
      value={input}
      model={activeModel}
      isMock={transport.isMock}
      isStreaming={isStreaming}
      variant={hasConversation ? "dock" : "start"}
      enabledTools={enabledTools}
      connectedApps={connectedApps}
      requireApproval={requireApproval}
      onToggleTool={handleToggleTool}
      onToggleApp={handleToggleApp}
      onToggleApproval={handleToggleApproval}
      externalPopoverOpen={optionsMenuOpen}
      resetSignal={composerResetSignal}
      mobileModalEventName={mobileModalEventName}
      onComposerPopoverOpen={handleComposerPopoverOpen}
      onAnyPopoverOpenChange={setComposerPopoverOpen}
      onValueChange={setInput}
      onModelChange={handleModelChange}
      onSubmit={(composedPrompt) => sendPrompt(composedPrompt ?? input)}
      onStop={() => stopActiveStream(true)}
    />
  );

  const reserveRightToggleSpace = Boolean(workspace && showWorkArea && !workspace.workAreaOpen);

  return (
    <div
      className={`ai-chat-root beta-chat-host${className ? ` ${className}` : ""}`}
      data-theme={resolvedTheme}
      style={style}
    >
      <div
        ref={chatShellRef}
        className={`beta-chat-shell${workspace ? " is-in-affect-shell" : ""}`}
        data-workarea-toggle-visible={reserveRightToggleSpace ? "true" : "false"}
      >
        <section className="beta-chat-main" aria-label="AI 에이전트 채팅">
        {/* Minimal borderless agent-chat breadcrumb bar (shown ONLY on active conversation) */}
        {hasConversation && activeSession && (
          <header className="beta-chat-header is-breadcrumb">
            <div className="beta-breadcrumb-bar">
              <button
                type="button"
                className="beta-breadcrumb-icon-btn"
                aria-label="새 채팅"
                title="새 채팅"
                onClick={handleNewChat}
              >
                <SquarePen size={14} aria-hidden="true" />
              </button>

              <button
                type="button"
                className="beta-breadcrumb-home"
                onClick={handleNewChat}
              >
                홈
              </button>

              <span className="beta-breadcrumb-sep" aria-hidden="true">
                /
              </span>

              {renamingTitle ? (
                <form
                  className="beta-breadcrumb-rename-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (renameComposingRef.current) return;
                    handleCommitBreadcrumbRename();
                  }}
                >
                  <input
                    ref={renameInputRef}
                    type="text"
                    className="beta-breadcrumb-rename-input"
                    aria-label="대화 제목 수정"
                    value={renameDraft}
                    maxLength={80}
                    onChange={(event) => setRenameDraft(event.target.value)}
                    onCompositionStart={() => {
                      renameComposingRef.current = true;
                    }}
                    onCompositionEnd={() => {
                      renameComposingRef.current = false;
                    }}
                    onKeyDown={(event) => {
                      const native = event.nativeEvent as KeyboardEvent & { keyCode?: number };
                      if (renameComposingRef.current || native.isComposing || native.keyCode === 229) {
                        if (event.key === "Enter") {
                          event.preventDefault();
                        }
                        return;
                      }
                      if (event.key === "Escape") {
                        event.preventDefault();
                        handleCancelBreadcrumbRename();
                      }
                    }}
                  />
                  <button
                    type="submit"
                    className="beta-breadcrumb-icon-btn"
                    aria-label="제목 저장"
                    title="저장"
                  >
                    <Check size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="beta-breadcrumb-icon-btn"
                    aria-label="제목 수정 취소"
                    title="취소"
                    onClick={handleCancelBreadcrumbRename}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </form>
              ) : (
                <>
                  <h1 className="beta-breadcrumb-title">{activeSession.title}</h1>

                  <div className="beta-breadcrumb-more-anchor">
                    <button
                      ref={optionsTriggerRef}
                      type="button"
                      className={`beta-breadcrumb-icon-btn${optionsMenuOpen ? " is-active" : ""}`}
                      aria-label="대화 옵션"
                      title="대화 옵션"
                      aria-haspopup="menu"
                      aria-expanded={optionsMenuOpen}
                      aria-controls={optionsMenuOpen ? optionsMenuId : undefined}
                      onClick={() => setOptionsMenuOpen((prev) => !prev)}
                    >
                      <MoreHorizontal size={15} aria-hidden="true" />
                    </button>

                    {optionsMenuOpen && (
                      <div
                        ref={optionsMenuRef}
                        id={optionsMenuId}
                        role="menu"
                        aria-label="대화 옵션 메뉴"
                        className={`beta-breadcrumb-menu${optionsMenuAlignRight ? " is-align-right" : ""}`}
                        onKeyDown={handleOptionsMenuKeyDown}
                      >
                        <button
                          type="button"
                          role="menuitem"
                          className="beta-breadcrumb-menu-item"
                          onClick={handleStartBreadcrumbRename}
                        >
                          <Pencil size={13} aria-hidden="true" />
                          <span>이름 수정</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="beta-breadcrumb-menu-item is-danger"
                          onClick={() => handleDeleteSession(activeSession.id)}
                        >
                          <Trash2 size={13} aria-hidden="true" />
                          <span>대화 삭제</span>
                        </button>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </header>
        )}

        <div className={`beta-chat-stage${hasConversation ? " is-conversation" : " is-start"}`}>
          {!hasConversation ? (
            <BetaWelcomeHero
              model={activeModel}
              isMock={transport.isMock}
              title={welcomeTitle}
            />
          ) : (
            <div className="beta-chat-body">
              <BetaMessageScroller
                scrollSignal={scrollSignal}
                sessionKey={activeSession?.id ?? "draft"}
                turnSubmitSignal={turnSubmitSignal}
                busy={isStreaming}
                label="AI 채팅 대화 내역"
              >
                {messages.map((message, index) => (
                  <BetaMessageRow
                    key={message.id}
                    message={message}
                    animateUserEntrance={
                      message.role === "user" && freshUserMessageIdsRef.current.has(message.id)
                    }
                    onConsumeUserEntrance={consumeFreshUserMessage}
                    isLatestAssistant={index === lastAssistantIndex}
                    liveStatusText={index === lastAssistantIndex ? liveStatus : undefined}
                    canRegenerate={
                      index === messages.length - 1 &&
                      message.role === "assistant" &&
                      !isStreaming
                    }
                    labels={labels}
                    locale={locale}
                    onRegenerate={() => handleRegenerate(index)}
                    onOpenCodeInWorkArea={
                      workspace && activeSession && showWorkArea
                        ? (block, blockIdx) =>
                            workspace.openOrFocusTab({
                              kind: "chat-code",
                              title: block.filename || `${block.language} 코드`,
                              subtitle: `AI 채팅 · ${block.language}`,
                              artifactKey: `chat-code:${activeSession.id}:${message.id}:${block.id}:${blockIdx}`,
                              codeBlock: block,
                            })
                        : undefined
                    }
                    onOpenPlanInWorkArea={
                      workspace && activeSession && showWorkArea
                        ? (plan) =>
                            workspace.openOrFocusTab({
                              kind: "chat-plan",
                              title: plan.title || "실행 계획",
                              subtitle: `AI 채팅 · ${plan.items.length}개 항목`,
                              artifactKey: `chat-plan:${activeSession.id}:${message.id}`,
                              plan,
                            })
                        : undefined
                    }
                    onOpenToolInWorkArea={
                      workspace && activeSession && showWorkArea
                        ? (tool, toolIdx) =>
                            workspace.openOrFocusTab({
                              kind: "chat-tool",
                              title: tool.title,
                              subtitle: `AI 채팅 · ${tool.tool}`,
                              artifactKey: `chat-tool:${activeSession.id}:${message.id}:${tool.id}:${toolIdx}`,
                              toolResult: tool,
                            })
                        : undefined
                    }
                  />
                ))}
              </BetaMessageScroller>
            </div>
          )}

          {composerElement}

          {!hasConversation && (
            <BetaWelcomeSuggestions
              disabled={isStreaming}
              suggestions={suggestions}
              onSelectSuggestion={handleSelectSuggestion}
            />
          )}
        </div>
      </section>
      </div>
    </div>
  );
}

/**
 * Embeddable AI Agent Chat component.
 * Renders cleanly standalone or inside `<AiChatWorkspaceProvider>` / `<AiChatShell>`.
 */
export function AiChat({
  userId = null,
  transport = mockAiChatTransport,
  storage,
  storagePrefix = DEFAULT_STORAGE_PREFIX,
  theme,
  className,
  style,
  mobileModalEventName = "ai-chat:mobile-modal-open",
  labels,
  locale,
  suggestions,
  welcomeTitle,
  onSessionChange,
  onError,
  onViewportMetricsChange,
  showWorkArea = true,
}: AiChatProps = {}) {
  const workspace = useAiChatWorkspace();
  const resolvedTheme = useResolvedTheme(theme);
  const effectiveUserId = workspace ? workspace.userId : userId;
  const scopeKey = normalizeUserScopeKey(effectiveUserId);
  const resolvedStorage = useMemo(
    () => storage ?? createLocalStorageSessionAdapter(storagePrefix),
    [storage, storagePrefix]
  );

  return (
    <AgentChatWorkspaceInner
      key={`${storagePrefix}::${scopeKey}`}
      userId={effectiveUserId}
      transport={transport}
      storage={resolvedStorage}
      resolvedTheme={resolvedTheme}
      className={className}
      style={style}
      mobileModalEventName={mobileModalEventName}
      labels={labels}
      locale={locale}
      suggestions={suggestions}
      welcomeTitle={welcomeTitle}
      onSessionChange={onSessionChange}
      onError={onError}
      onViewportMetricsChange={onViewportMetricsChange}
      showWorkArea={showWorkArea}
    />
  );
}

export default AiChat;
