import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  BudgetTabState,
  ChatArtifactEntry,
  ChecklistTabState,
  TerminalTabState,
  WorkAreaTab,
  WorkAreaTabKind,
  WorkAreaTabStateMap,
} from "../components/workAreaTypes";
import {
  createId,
  createLocalStorageSessionAdapter,
  createSessionStorageQuickNotesAdapter,
  DEFAULT_STORAGE_PREFIX,
  getQuickNotesStorageKey,
  normalizeUserScopeKey,
  type QuickNotesStorageAdapter,
  type SessionStorageAdapter,
  sortSessionsByUpdatedAtDesc,
} from "../storage/sessionStore";
import type { AgentChatSession } from "../transport/types";

export { getQuickNotesStorageKey };

export interface OpenWorkAreaTabInput {
  kind: WorkAreaTabKind;
  title: string;
  subtitle?: string;
  artifactKey?: string;
  codeBlock?: WorkAreaTab["codeBlock"];
  plan?: WorkAreaTab["plan"];
  toolResult?: WorkAreaTab["toolResult"];
}

export type ShellNavigationAction =
  | { nonce: number; type: "select"; sessionId: string }
  | { nonce: number; type: "new" }
  | { nonce: number; type: "delete-active"; sessionId: string };

export interface AiChatWorkspaceContextValue {
  userId: string | null;
  storage: SessionStorageAdapter;
  notesStorage: QuickNotesStorageAdapter;
  storagePrefix: string;
  sessions: AgentChatSession[];
  setSessions: React.Dispatch<React.SetStateAction<AgentChatSession[]>>;
  activeSessionId: string | null;
  setActiveSessionId: React.Dispatch<React.SetStateAction<string | null>>;
  /** Typed shell navigation event emitted ONLY on real session switches, active deletes, or explicit New Chat. */
  lastShellAction: ShellNavigationAction | null;
  selectSessionFromShell: (sessionId: string) => void;
  startNewChatFromShell: () => void;
  renameSessionFromShell: (sessionId: string, title: string) => void;
  deleteSessionFromShell: (sessionId: string) => void;
  /** Active chat artifacts exposed to the Work Area New tab. */
  chatArtifacts: ChatArtifactEntry[];
  /** Right Work Area state & tab controls (live-synced with active chat artifacts). */
  workAreaOpen: boolean;
  setWorkAreaOpen: (next: boolean) => void;
  toggleWorkArea: () => void;
  workAreaOpenButtonRef: React.RefObject<HTMLButtonElement>;
  tabs: WorkAreaTab[];
  activeTabId: string | null;
  openNewTab: () => void;
  selectTab: (tabId: string) => void;
  closeTab: (tabId: string) => string | null;
  openOrFocusTab: (input: OpenWorkAreaTabInput) => void;
  /** Persistent per-tab editing states (survives tab switch & Work Area collapse/reopen; purged on tab close or userId change). */
  tabStates: WorkAreaTabStateMap;
  setBudgetTabState: (tabId: string, updater: React.SetStateAction<BudgetTabState>) => void;
  setChecklistTabState: (tabId: string, updater: React.SetStateAction<ChecklistTabState>) => void;
  setTerminalTabState: (tabId: string, updater: React.SetStateAction<TerminalTabState>) => void;
  setNotesTabState: (tabId: string, nextValue: string) => void;
}

const AiChatWorkspaceContext = createContext<AiChatWorkspaceContextValue | null>(null);

function createNewTabItem(): WorkAreaTab {
  return {
    id: createId("watab"),
    kind: "new-tab",
    title: "New tab",
  };
}

interface AiChatWorkspaceProviderInnerProps {
  userId: string | null;
  storage: SessionStorageAdapter;
  notesStorage: QuickNotesStorageAdapter;
  storagePrefix: string;
  defaultWorkAreaOpen: boolean;
  onRequestChatView?: () => void;
  children: React.ReactNode;
}

const EMPTY_TAB_STATES: WorkAreaTabStateMap = {
  budget: {},
  checklist: {},
  terminal: {},
  notes: {},
};

function AiChatWorkspaceProviderInner({
  userId,
  storage,
  notesStorage,
  storagePrefix,
  defaultWorkAreaOpen,
  onRequestChatView,
  children,
}: AiChatWorkspaceProviderInnerProps) {
  const scopeKey = normalizeUserScopeKey(userId);
  const [sessions, setSessionsState] = useState<AgentChatSession[]>(() => storage.load(userId));
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [lastShellAction, setLastShellAction] = useState<ShellNavigationAction | null>(null);
  const shellActionNonceRef = useRef(0);
  const activeSessionIdRef = useRef<string | null>(null);
  activeSessionIdRef.current = activeSessionId;

  const loadedScopeKeyRef = useRef(scopeKey);
  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  const storageRef = useRef(storage);
  storageRef.current = storage;
  const notesStorageRef = useRef(notesStorage);
  notesStorageRef.current = notesStorage;
  const hasMutatedSessionsRef = useRef(false);

  const setSessions = useCallback((updater: React.SetStateAction<AgentChatSession[]>) => {
    hasMutatedSessionsRef.current = true;
    setSessionsState(updater);
  }, []);

  useEffect(() => {
    if (!hasMutatedSessionsRef.current) return;
    if (loadedScopeKeyRef.current !== scopeKey) return;
    storageRef.current.save(userIdRef.current, sessions);
  }, [scopeKey, sessions]);

  // Work Area starts collapsed by default unless explicitly configured open.
  const [workAreaOpen, setWorkAreaOpenState] = useState(defaultWorkAreaOpen);
  const [tabs, setTabs] = useState<WorkAreaTab[]>(() => [createNewTabItem()]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [tabStates, setTabStates] = useState<WorkAreaTabStateMap>(EMPTY_TAB_STATES);
  const workAreaOpenButtonRef = useRef<HTMLButtonElement>(null);

  // Ensure activeTabId stays valid whenever tabs exist.
  const resolvedActiveTabId = useMemo(() => {
    if (tabs.length === 0) return null;
    if (activeTabId && tabs.some((tab) => tab.id === activeTabId)) return activeTabId;
    return tabs[0].id;
  }, [tabs, activeTabId]);

  const setWorkAreaOpen = useCallback((next: boolean) => {
    if (next) {
      setTabs((prev) => {
        if (prev.length > 0) return prev;
        const fresh = createNewTabItem();
        setActiveTabId(fresh.id);
        return [fresh];
      });
    }
    setWorkAreaOpenState(next);
  }, []);

  const toggleWorkArea = useCallback(() => {
    setWorkAreaOpenState((current) => {
      const next = !current;
      if (next) {
        setTabs((prev) => {
          if (prev.length > 0) return prev;
          const fresh = createNewTabItem();
          setActiveTabId(fresh.id);
          return [fresh];
        });
      }
      return next;
    });
  }, []);

  const openNewTab = useCallback(() => {
    const fresh = createNewTabItem();
    setTabs((prev) => [...prev, fresh]);
    setActiveTabId(fresh.id);
    setWorkAreaOpenState(true);
  }, []);

  const selectTab = useCallback((tabId: string) => {
    setActiveTabId(tabId);
  }, []);

  const purgeTabState = useCallback((tabId: string) => {
    setTabStates((prev) => {
      const hasBudget = tabId in prev.budget;
      const hasChecklist = tabId in prev.checklist;
      const hasTerminal = tabId in prev.terminal;
      const hasNotes = tabId in prev.notes;
      if (!hasBudget && !hasChecklist && !hasTerminal && !hasNotes) return prev;
      const nextBudget = { ...prev.budget };
      const nextChecklist = { ...prev.checklist };
      const nextTerminal = { ...prev.terminal };
      const nextNotes = { ...prev.notes };
      delete nextBudget[tabId];
      delete nextChecklist[tabId];
      delete nextTerminal[tabId];
      delete nextNotes[tabId];
      return {
        budget: nextBudget,
        checklist: nextChecklist,
        terminal: nextTerminal,
        notes: nextNotes,
      };
    });
  }, []);

  /**
   * Closes `tabId` and returns the ID of the adjacent tab that should receive focus,
   * or `null` when closing the last tab (which collapses Work Area and restores focus
   * to the top-right Work Area open toggle button).
   */
  const closeTab = useCallback(
    (tabId: string): string | null => {
      let nextFocusTabId: string | null = null;
      const index = tabs.findIndex((tab) => tab.id === tabId);
      if (index < 0) return null;

      const nextTabs = tabs.filter((tab) => tab.id !== tabId);
      purgeTabState(tabId);

      if (nextTabs.length === 0) {
        setTabs([]);
        setActiveTabId(null);
        setWorkAreaOpenState(false);
        requestAnimationFrame(() => {
          workAreaOpenButtonRef.current?.focus({ preventScroll: true });
        });
        return null;
      }

      const adjacent = nextTabs[Math.min(index, nextTabs.length - 1)];
      nextFocusTabId = adjacent.id;
      setTabs(nextTabs);
      // Always synchronize selection with the focused adjacent tab so `aria-selected="true"`
      // and `tabIndex={0}` match on inactive tab close (prevents Shift+Tab trap miss, B7).
      setActiveTabId(adjacent.id);
      return nextFocusTabId;
    },
    [tabs, purgeTabState]
  );

  const openOrFocusTab = useCallback(
    (input: OpenWorkAreaTabInput) => {
      setWorkAreaOpenState(true);
      setTabs((prev) => {
        if (input.artifactKey) {
          const existing = prev.find((tab) => tab.artifactKey === input.artifactKey);
          if (existing) {
            setActiveTabId(existing.id);
            return prev.map((tab) =>
              tab.id === existing.id
                ? {
                    ...tab,
                    title: input.title,
                    subtitle: input.subtitle ?? tab.subtitle,
                    codeBlock: input.codeBlock ?? tab.codeBlock,
                    plan: input.plan ?? tab.plan,
                    toolResult: input.toolResult ?? tab.toolResult,
                  }
                : tab
            );
          }
        }

        const nextTab: WorkAreaTab = {
          id: createId("watab"),
          kind: input.kind,
          title: input.title,
          subtitle: input.subtitle,
          artifactKey: input.artifactKey,
          codeBlock: input.codeBlock,
          plan: input.plan,
          toolResult: input.toolResult,
        };

        // Initialize Quick Notes from this user's isolated QuickNotesStorageAdapter.
        if (input.kind === "tool-notes") {
          const initialNote = notesStorageRef.current.load(userIdRef.current);
          setTabStates((curr) => ({
            ...curr,
            notes: { ...curr.notes, [nextTab.id]: initialNote },
          }));
        }

        // If the active tab is a clean "New tab", replace it in-place for a fluid browser-like feel.
        const currentActive = prev.find((tab) => tab.id === resolvedActiveTabId);
        if (currentActive && currentActive.kind === "new-tab") {
          setActiveTabId(nextTab.id);
          return prev.map((tab) => (tab.id === currentActive.id ? nextTab : tab));
        }

        setActiveTabId(nextTab.id);
        return [...prev, nextTab];
      });
    },
    [resolvedActiveTabId]
  );

  const setBudgetTabState = useCallback(
    (tabId: string, updater: React.SetStateAction<BudgetTabState>) => {
      setTabStates((prev) => {
        const current = prev.budget[tabId];
        const nextVal =
          typeof updater === "function"
            ? (updater as (p: BudgetTabState) => BudgetTabState)(current)
            : updater;
        return { ...prev, budget: { ...prev.budget, [tabId]: nextVal } };
      });
    },
    []
  );

  const setChecklistTabState = useCallback(
    (tabId: string, updater: React.SetStateAction<ChecklistTabState>) => {
      setTabStates((prev) => {
        const current = prev.checklist[tabId];
        const nextVal =
          typeof updater === "function"
            ? (updater as (p: ChecklistTabState) => ChecklistTabState)(current)
            : updater;
        return { ...prev, checklist: { ...prev.checklist, [tabId]: nextVal } };
      });
    },
    []
  );

  const setTerminalTabState = useCallback(
    (tabId: string, updater: React.SetStateAction<TerminalTabState>) => {
      setTabStates((prev) => {
        const current = prev.terminal[tabId];
        const nextVal =
          typeof updater === "function"
            ? (updater as (p: TerminalTabState) => TerminalTabState)(current)
            : updater;
        return { ...prev, terminal: { ...prev.terminal, [tabId]: nextVal } };
      });
    },
    []
  );

  const setNotesTabState = useCallback((tabId: string, nextValue: string) => {
    setTabStates((prev) => ({
      ...prev,
      notes: { ...prev.notes, [tabId]: nextValue },
    }));
    // Persist strictly through the configured QuickNotesStorageAdapter.
    notesStorageRef.current.save(userIdRef.current, nextValue);
  }, []);

  const selectSessionFromShell = useCallback(
    (sessionId: string) => {
      onRequestChatView?.();
      // Re-clicking the already-active session must NOT clear draft/chips or abort active stream.
      if (sessionId === activeSessionIdRef.current) return;
      setActiveSessionId(sessionId);
      shellActionNonceRef.current += 1;
      setLastShellAction({
        nonce: shellActionNonceRef.current,
        type: "select",
        sessionId,
      });
    },
    [onRequestChatView]
  );

  const startNewChatFromShell = useCallback(() => {
    onRequestChatView?.();
    setActiveSessionId(null);
    shellActionNonceRef.current += 1;
    setLastShellAction({
      nonce: shellActionNonceRef.current,
      type: "new",
    });
  }, [onRequestChatView]);

  const renameSessionFromShell = useCallback(
    (sessionId: string, title: string) => {
      const cleaned = title.trim();
      if (!cleaned) return;
      setSessions((prev) =>
        sortSessionsByUpdatedAtDesc(
          prev.map((session) =>
            session.id === sessionId
              ? { ...session, title: cleaned, updatedAt: new Date().toISOString() }
              : session
          )
        )
      );
    },
    [setSessions]
  );

  const deleteSessionFromShell = useCallback(
    (sessionId: string) => {
      const isDeletingActive = sessionId === activeSessionIdRef.current;
      setSessions((prev) => prev.filter((session) => session.id !== sessionId));
      // Only reset active session / emit shell abort action if the deleted session was active.
      if (isDeletingActive) {
        setActiveSessionId(null);
        shellActionNonceRef.current += 1;
        setLastShellAction({
          nonce: shellActionNonceRef.current,
          type: "delete-active",
          sessionId,
        });
      }
    },
    [setSessions]
  );

  // Build collision-free live lookup map of all chat artifacts across all sessions (for live tab sync).
  const allArtifactsByKey = useMemo(() => {
    const map = new Map<string, ChatArtifactEntry>();
    for (const session of sessions) {
      for (const msg of session.messages) {
        if (msg.role !== "assistant") continue;
        if (msg.codeBlocks) {
          msg.codeBlocks.forEach((block, blockIdx) => {
            const key = `chat-code:${session.id}:${msg.id}:${block.id}:${blockIdx}`;
            map.set(key, {
              key,
              kind: "chat-code",
              title: block.filename || `${block.language} 코드`,
              subtitle: `AI 채팅 · ${block.language}`,
              badge: "C",
              codeBlock: block,
            });
          });
        }
        if (msg.plan && msg.plan.items.length > 0) {
          const key = `chat-plan:${session.id}:${msg.id}`;
          map.set(key, {
            key,
            kind: "chat-plan",
            title: msg.plan.title || "실행 계획",
            subtitle: `AI 채팅 · ${msg.plan.items.length}개 항목`,
            badge: "P",
            plan: msg.plan,
          });
        }
        if (msg.tools) {
          msg.tools.forEach((tool, toolIdx) => {
            const key = `chat-tool:${session.id}:${msg.id}:${tool.id}:${toolIdx}`;
            map.set(key, {
              key,
              kind: "chat-tool",
              title: tool.title,
              subtitle: `AI 채팅 · ${tool.tool}`,
              badge: "T",
              toolResult: tool,
            });
          });
        }
      }
    }
    return map;
  }, [sessions]);

  // Extract live chat artifacts for the currently active session (exposed in Work Area New tab).
  const chatArtifacts = useMemo<ChatArtifactEntry[]>(() => {
    if (!activeSessionId) return [];
    const prefix = `:${activeSessionId}:`;
    const items: ChatArtifactEntry[] = [];
    allArtifactsByKey.forEach((entry, key) => {
      if (key.includes(prefix)) {
        items.push(entry);
      }
    });
    return items.reverse();
  }, [allArtifactsByKey, activeSessionId]);

  const sessionIdsSet = useMemo(() => new Set(sessions.map((s) => s.id)), [sessions]);

  // Persist live artifact updates into the stored `tabs` snapshot so regenerate/delete
  // NEVER reverts a completed artifact tab back to an initial "실행 중…" snapshot (B6).
  // Also auto-clean artifact tabs belonging to deleted sessions (collapsing Work Area +
  // restoring focus if closing them empties the tab bar).
  useEffect(() => {
    let changed = false;
    const next: WorkAreaTab[] = [];
    for (const tab of tabs) {
      const key = tab.artifactKey;
      const isChatArtifact =
        tab.kind === "chat-code" || tab.kind === "chat-plan" || tab.kind === "chat-tool";
      if (isChatArtifact && key) {
        const latest = allArtifactsByKey.get(key);
        if (latest) {
          if (
            tab.title !== latest.title ||
            tab.subtitle !== latest.subtitle ||
            tab.codeBlock !== latest.codeBlock ||
            tab.plan !== latest.plan ||
            tab.toolResult !== latest.toolResult
          ) {
            changed = true;
            next.push({
              ...tab,
              title: latest.title,
              subtitle: latest.subtitle,
              codeBlock: latest.codeBlock,
              plan: latest.plan,
              toolResult: latest.toolResult,
            });
          } else {
            next.push(tab);
          }
          continue;
        }

        // Artifact key is no longer in `allArtifactsByKey`: check if its session was deleted.
        const parts = key.split(":");
        const originSessionId = parts.length >= 2 ? parts[1] : null;
        if (originSessionId && !sessionIdsSet.has(originSessionId)) {
          changed = true;
          continue;
        }

        // Session still exists (e.g., message was regenerated): keep latest confirmed snapshot,
        // and defensively ensure no orphaned tab remains stuck in a "running"/"streaming" state.
        if (
          tab.toolResult?.status === "running" ||
          tab.codeBlock?.status === "streaming"
        ) {
          changed = true;
          continue;
        }
      }
      next.push(tab);
    }

    if (!changed) return;

    if (next.length === 0) {
      setTabs([]);
      setActiveTabId(null);
      setWorkAreaOpenState(false);
      requestAnimationFrame(() => {
        workAreaOpenButtonRef.current?.focus({ preventScroll: true });
      });
    } else {
      setTabs(next);
    }
  }, [tabs, allArtifactsByKey, sessionIdsSet]);

  // Live-sync any open Work Area tabs backed by chat artifacts so streaming updates flow in immediately.
  const liveTabs = useMemo<WorkAreaTab[]>(() => {
    return tabs.map((tab) => {
      if (!tab.artifactKey) return tab;
      const latest = allArtifactsByKey.get(tab.artifactKey);
      if (!latest) return tab;
      return {
        ...tab,
        title: latest.title,
        subtitle: latest.subtitle,
        codeBlock: latest.codeBlock,
        plan: latest.plan,
        toolResult: latest.toolResult,
      };
    });
  }, [tabs, allArtifactsByKey]);

  const value = useMemo<AiChatWorkspaceContextValue>(
    () => ({
      userId,
      storage,
      notesStorage,
      storagePrefix,
      sessions,
      setSessions,
      activeSessionId,
      setActiveSessionId,
      lastShellAction,
      selectSessionFromShell,
      startNewChatFromShell,
      renameSessionFromShell,
      deleteSessionFromShell,
      chatArtifacts,
      workAreaOpen,
      setWorkAreaOpen,
      toggleWorkArea,
      workAreaOpenButtonRef,
      tabs: liveTabs,
      activeTabId: resolvedActiveTabId,
      openNewTab,
      selectTab,
      closeTab,
      openOrFocusTab,
      tabStates,
      setBudgetTabState,
      setChecklistTabState,
      setTerminalTabState,
      setNotesTabState,
    }),
    [
      userId,
      storage,
      notesStorage,
      storagePrefix,
      sessions,
      setSessions,
      activeSessionId,
      lastShellAction,
      selectSessionFromShell,
      startNewChatFromShell,
      renameSessionFromShell,
      deleteSessionFromShell,
      chatArtifacts,
      workAreaOpen,
      setWorkAreaOpen,
      toggleWorkArea,
      liveTabs,
      resolvedActiveTabId,
      openNewTab,
      selectTab,
      closeTab,
      openOrFocusTab,
      tabStates,
      setBudgetTabState,
      setChecklistTabState,
      setTerminalTabState,
      setNotesTabState,
    ]
  );

  return (
    <AiChatWorkspaceContext.Provider value={value}>
      {children}
    </AiChatWorkspaceContext.Provider>
  );
}

export interface AiChatWorkspaceProviderProps {
  /** Account identifier used to isolate persisted sessions and Work Area notes. */
  userId?: string | null;
  /** Injectable session storage adapter (defaults to localStorage with `storagePrefix`). */
  storage?: SessionStorageAdapter;
  /** Injectable Work Area Quick Notes storage adapter (defaults to sessionStorage with `storagePrefix`). */
  notesStorage?: QuickNotesStorageAdapter;
  /** Storage key prefix used by the default localStorage adapter and Quick Notes (default: "ai-chat"). */
  storagePrefix?: string;
  /** Whether the right Work Area panel starts expanded (default: false). */
  defaultWorkAreaOpen?: boolean;
  /** Optional host callback triggered when user selects a session or starts a new chat from the shell. */
  onRequestChatView?: () => void;
  children: React.ReactNode;
}

/**
 * Keyed by `userId` and `storagePrefix` so switching accounts immediately remounts and isolates
 * persisted sessions, Quick Notes, and Work Area tab state with zero cross-account leakage.
 */
export function AiChatWorkspaceProvider({
  userId = null,
  storage,
  notesStorage,
  storagePrefix = DEFAULT_STORAGE_PREFIX,
  defaultWorkAreaOpen = false,
  onRequestChatView,
  children,
}: AiChatWorkspaceProviderProps) {
  const resolvedStorage = useMemo(
    () => storage ?? createLocalStorageSessionAdapter(storagePrefix),
    [storage, storagePrefix]
  );
  const resolvedNotesStorage = useMemo(
    () => notesStorage ?? createSessionStorageQuickNotesAdapter(storagePrefix),
    [notesStorage, storagePrefix]
  );

  const scopeKey = normalizeUserScopeKey(userId);
  return (
    <AiChatWorkspaceProviderInner
      key={`${storagePrefix}::${scopeKey}`}
      userId={userId}
      storage={resolvedStorage}
      notesStorage={resolvedNotesStorage}
      storagePrefix={storagePrefix}
      defaultWorkAreaOpen={defaultWorkAreaOpen}
      onRequestChatView={onRequestChatView}
    >
      {children}
    </AiChatWorkspaceProviderInner>
  );
}

export function useAiChatWorkspace(): AiChatWorkspaceContextValue | null {
  return useContext(AiChatWorkspaceContext);
}
