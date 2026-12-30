import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  PanelLeft,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  Search,
  SquarePen,
} from "lucide-react";
import {
  AiChatWorkspaceProvider,
  useAiChatWorkspace,
} from "../providers/AiChatWorkspaceProvider";
import {
  DEFAULT_STORAGE_PREFIX,
  type QuickNotesStorageAdapter,
  type SessionStorageAdapter,
} from "../storage/sessionStore";
import { useIsomorphicLayoutEffect } from "../utils/useIsomorphicLayoutEffect";
import { AiChat, type AiChatProps, type AiChatTheme } from "./AiChat";
import { SidebarRecentChats } from "./SidebarRecentChats";
import { WorkAreaPanel } from "./WorkAreaPanel";

const DESKTOP_MEDIA_QUERY = "(min-width: 1200px)";

const LEFT_MODAL_FOCUSABLE_SELECTOR = [
  'button:not([disabled]):not([tabindex="-1"])',
  'a[href]:not([tabindex="-1"])',
  'input:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  '[tabindex="0"]:not([disabled])',
].join(",");

function isElementVisibleForFocus(el: HTMLElement): boolean {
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

function useMediaMatches(query: string, fallback: boolean): boolean {
  const [matches, setMatches] = useState<boolean>(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return fallback;
    }
    return Boolean(window.matchMedia(query).matches);
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return undefined;
    }
    const mq = window.matchMedia(query);
    setMatches(Boolean(mq.matches));
    const onChange = (event: MediaQueryListEvent) => setMatches(Boolean(event.matches));
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    }
    if (typeof mq.addListener === "function") {
      mq.addListener(onChange);
      return () => mq.removeListener(onChange);
    }
    return undefined;
  }, [query]);

  return matches;
}

function useResolvedShellTheme(theme?: AiChatTheme): "light" | "dark" | undefined {
  const systemDark = useMediaMatches("(prefers-color-scheme: dark)", false);
  if (!theme) return undefined;
  if (theme === "system") return systemDark ? "dark" : "light";
  return theme;
}

export interface AiChatShellProps extends AiChatProps {
  /** Short 1-2 character brand badge displayed in the sidebar header and collapsed icon rail. */
  brandMark?: string;
  /** Brand display name shown in the expanded sidebar header. */
  brandName?: string;
  /** Optional click handler for the expanded brand button (defaults to starting a new chat). */
  onBrandClick?: () => void;
  /** Controlled left sidebar open state. */
  sidebarOpen?: boolean;
  /** Initial left sidebar open state when uncontrolled (defaults to desktop=true, mobile=false). */
  defaultSidebarOpen?: boolean;
  /** Callback invoked when the left sidebar open state changes. */
  onSidebarOpenChange?: (open: boolean) => void;
  /** Injectable Work Area Quick Notes storage adapter (defaults to sessionStorage). */
  notesStorage?: QuickNotesStorageAdapter;
  /** Whether the right Work Area panel starts open (default: false). */
  defaultWorkAreaOpen?: boolean;
  /** Whether to render the collapsible right Work Area panel (default: true). */
  showWorkArea?: boolean;
  /** Optional footer slot pinned to the bottom of the expanded left sidebar. */
  sidebarFooter?: React.ReactNode;
  /** Optional custom collapsed icon-rail content rendered below the unified logo/expand toggle. */
  collapsedRail?: React.ReactNode;
  /** Accessible label for the sidebar navigation region. */
  navigationLabel?: string;
  /** Optional custom main content replacing the default `<AiChat />`. */
  children?: React.ReactNode;
}

interface AiChatShellInnerProps extends AiChatShellProps {
  resolvedTheme?: "light" | "dark";
}

function AiChatShellInner({
  brandMark = "A",
  brandName = "AI Chat",
  onBrandClick,
  sidebarOpen: controlledSidebarOpen,
  defaultSidebarOpen,
  onSidebarOpenChange,
  showWorkArea = true,
  sidebarFooter,
  collapsedRail,
  navigationLabel = "대화 기록 및 탐색",
  mobileModalEventName = "ai-chat:mobile-modal-open",
  resolvedTheme,
  className,
  style,
  children,
  ...chatProps
}: AiChatShellInnerProps) {
  const workspace = useAiChatWorkspace();
  const isDesktop = useMediaMatches(DESKTOP_MEDIA_QUERY, true);
  const [uncontrolledOpen, setUncontrolledOpen] = useState<boolean>(() =>
    defaultSidebarOpen !== undefined ? defaultSidebarOpen : isDesktop
  );
  const [searchQuery, setSearchQuery] = useState("");

  const open = controlledSidebarOpen !== undefined ? controlledSidebarOpen : uncontrolledOpen;
  const setOpen = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      const target = typeof next === "function" ? next(open) : next;
      if (controlledSidebarOpen === undefined) {
        setUncontrolledOpen(target);
      }
      onSidebarOpenChange?.(target);
    },
    [controlledSidebarOpen, onSidebarOpenChange, open]
  );

  const toggleRef = useRef<HTMLButtonElement>(null);
  const mobileOpenRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const mainSurfaceRef = useRef<HTMLElement>(null);
  const navigationId = useId();

  const hasRightPanel = Boolean(showWorkArea && workspace);
  const rightPanelOpen = Boolean(hasRightPanel && workspace?.workAreaOpen);
  const isMobileLeftModal = !isDesktop && open;
  const isMobileRightModal = !isDesktop && hasRightPanel && rightPanelOpen;
  const isLeftTopModal = isMobileLeftModal && !isMobileRightModal;

  const prevDesktopOpenRef = useRef(isDesktop && open);
  const prevIsDesktopRef = useRef(isDesktop);
  const prevMobileLeftModalRef = useRef(isMobileLeftModal);
  const prevMobileRightModalRef = useRef(isMobileRightModal);
  const keyboardToggleKeyRef = useRef(false);
  const restoreDesktopToggleFocusRef = useRef(false);
  const restoreFocusTimerRef = useRef<number | null>(null);

  // Auto-close mobile drawer when transitioning from desktop to mobile viewport so an
  // expanded desktop sidebar never turns into an unexpected full-height mobile overlay.
  useEffect(() => {
    const wasDesktop = prevIsDesktopRef.current;
    prevIsDesktopRef.current = isDesktop;
    if (wasDesktop && !isDesktop && open) {
      if (controlledSidebarOpen === undefined) {
        setUncontrolledOpen(false);
      }
      onSidebarOpenChange?.(false);
    }
  }, [isDesktop, open, controlledSidebarOpen, onSidebarOpenChange]);

  const clearPendingRestoreFocus = useCallback(() => {
    restoreDesktopToggleFocusRef.current = false;
    if (restoreFocusTimerRef.current !== null) {
      window.clearTimeout(restoreFocusTimerRef.current);
      restoreFocusTimerRef.current = null;
    }
  }, []);

  const dismissMobile = useCallback(() => {
    setOpen(false);
  }, [setOpen]);

  const handleDesktopToggleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if ((event.key === "Enter" || event.key === " ") && !event.nativeEvent.isComposing) {
        keyboardToggleKeyRef.current = true;
      }
    },
    []
  );

  const clearDesktopToggleKeyboardIntent = useCallback(() => {
    keyboardToggleKeyRef.current = false;
    clearPendingRestoreFocus();
  }, [clearPendingRestoreFocus]);

  const triggerDesktopToggle = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const fromKeyboard = event.detail === 0 && keyboardToggleKeyRef.current;
      keyboardToggleKeyRef.current = false;
      clearPendingRestoreFocus();
      if (fromKeyboard) {
        restoreDesktopToggleFocusRef.current = true;
        restoreFocusTimerRef.current = window.setTimeout(() => {
          restoreDesktopToggleFocusRef.current = false;
          restoreFocusTimerRef.current = null;
        }, 0);
      }
      setOpen((prev) => !prev);
    },
    [setOpen, clearPendingRestoreFocus]
  );

  useIsomorphicLayoutEffect(() => {
    const mainEl = mainSurfaceRef.current as (HTMLElement & { inert?: boolean }) | null;
    const sidebarEl = sidebarRef.current as (HTMLElement & { inert?: boolean }) | null;

    const mainShouldBeInert = isMobileLeftModal || isMobileRightModal;
    if (mainEl) {
      mainEl.inert = mainShouldBeInert;
      if (mainShouldBeInert) mainEl.setAttribute("inert", "");
      else mainEl.removeAttribute("inert");
    }

    if (
      mainShouldBeInert &&
      mobileModalEventName &&
      (!prevMobileLeftModalRef.current || !prevMobileRightModalRef.current)
    ) {
      window.dispatchEvent(new CustomEvent(mobileModalEventName));
    }

    const sidebarShouldBeInert = !isDesktop && (!open || isMobileRightModal);
    if (sidebarEl) {
      sidebarEl.inert = sidebarShouldBeInert;
      if (sidebarShouldBeInert) sidebarEl.setAttribute("inert", "");
      else sidebarEl.removeAttribute("inert");
    }

    const wasMobileLeft = prevMobileLeftModalRef.current;
    const wasMobileRight = prevMobileRightModalRef.current;
    const wasDesktopOpen = prevDesktopOpenRef.current;

    if (wasMobileLeft && !isMobileLeftModal && !isDesktop && !isMobileRightModal) {
      mobileOpenRef.current?.focus({ preventScroll: true });
    } else if (wasMobileRight && !isMobileRightModal && isMobileLeftModal) {
      toggleRef.current?.focus({ preventScroll: true });
    } else if (wasMobileRight && !isMobileRightModal && !isDesktop && !isMobileLeftModal) {
      workspace?.workAreaOpenButtonRef.current?.focus({ preventScroll: true });
    } else if (!wasMobileLeft && isLeftTopModal) {
      toggleRef.current?.focus({ preventScroll: true });
    } else if (
      wasDesktopOpen !== (isDesktop && open) &&
      isDesktop &&
      (restoreDesktopToggleFocusRef.current ||
        (!open && sidebarRef.current?.contains(document.activeElement)))
    ) {
      clearPendingRestoreFocus();
      toggleRef.current?.focus({ preventScroll: true });
    } else {
      clearPendingRestoreFocus();
    }

    prevMobileLeftModalRef.current = isMobileLeftModal;
    prevMobileRightModalRef.current = isMobileRightModal;
    prevDesktopOpenRef.current = isDesktop && open;
  }, [
    isDesktop,
    open,
    isMobileLeftModal,
    isMobileRightModal,
    isLeftTopModal,
    mobileModalEventName,
    workspace,
    clearPendingRestoreFocus,
  ]);

  useEffect(() => {
    return () => {
      keyboardToggleKeyRef.current = false;
      clearPendingRestoreFocus();
    };
  }, [clearPendingRestoreFocus]);

  useEffect(() => {
    if (!isLeftTopModal) return;
    const handleDocKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      const target = event.target as HTMLElement | null;
      const sidebarEl = sidebarRef.current;
      if (
        sidebarEl &&
        target &&
        sidebarEl.contains(target) &&
        Boolean(target.closest('[data-escape-local="true"], [role="menu"], [role="listbox"]'))
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      dismissMobile();
    };
    document.addEventListener("keydown", handleDocKeyDown, true);
    return () => document.removeEventListener("keydown", handleDocKeyDown, true);
  }, [isLeftTopModal, dismissMobile]);

  const handleStartNewChat = useCallback(() => {
    workspace?.startNewChatFromShell();
    if (!isDesktop) dismissMobile();
  }, [workspace, isDesktop, dismissMobile]);

  const handleBrandAction = useCallback(() => {
    if (onBrandClick) {
      onBrandClick();
    } else {
      workspace?.startNewChatFromShell();
    }
    if (!isDesktop) dismissMobile();
  }, [onBrandClick, workspace, isDesktop, dismissMobile]);

  const gridClassName = [
    "affect-shell-grid",
    open ? "is-left-open" : "",
    hasRightPanel && rightPanelOpen ? "is-right-open" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={`ai-chat-root affect-app-shell${className ? ` ${className}` : ""}`}
      data-theme={resolvedTheme}
      data-workarea-open={rightPanelOpen ? "true" : "false"}
      style={style}
      onKeyDown={(event) => {
        if (!isLeftTopModal) return;
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          event.stopPropagation();
          dismissMobile();
          return;
        }
        if (event.key === "Tab") {
          const sidebar = sidebarRef.current;
          if (!sidebar) return;
          const focusables = Array.from(
            sidebar.querySelectorAll<HTMLElement>(LEFT_MODAL_FOCUSABLE_SELECTOR)
          ).filter(isElementVisibleForFocus);
          if (focusables.length === 0) return;
          const firstEl = focusables[0];
          const lastEl = focusables[focusables.length - 1];
          if (event.shiftKey) {
            if (document.activeElement === firstEl || !sidebar.contains(document.activeElement)) {
              event.preventDefault();
              lastEl.focus({ preventScroll: true });
            }
          } else if (
            document.activeElement === lastEl ||
            !sidebar.contains(document.activeElement)
          ) {
            event.preventDefault();
            firstEl.focus({ preventScroll: true });
          }
        }
      }}
    >
      <div className={gridClassName}>
        {!isDesktop && open && (
          <div className="affect-left-backdrop" onClick={dismissMobile} aria-hidden="true" />
        )}

        <aside
          ref={sidebarRef}
          id={navigationId}
          role={isMobileLeftModal ? "dialog" : undefined}
          aria-modal={isLeftTopModal ? true : undefined}
          aria-label="워크스페이스 사이드바"
          className={`affect-left-sidebar${isDesktop ? " is-desktop" : " is-mobile"}${open ? " is-open" : " is-collapsed"}`}
        >
          {isDesktop && !open ? (
            <div className="affect-icon-rail">
              <button
                ref={toggleRef}
                type="button"
                className="affect-rail-btn affect-rail-logo-toggle"
                aria-label="사이드바 펼치기"
                aria-expanded={false}
                aria-controls={navigationId}
                onKeyDown={handleDesktopToggleKeyDown}
                onPointerDown={clearDesktopToggleKeyboardIntent}
                onBlur={clearDesktopToggleKeyboardIntent}
                onClick={triggerDesktopToggle}
              >
                <span className="affect-rail-logo-layer affect-rail-logo-mark" aria-hidden="true">
                  <span className="affect-brand-mark">{brandMark}</span>
                </span>
                <span className="affect-rail-logo-layer affect-rail-expand-icon" aria-hidden="true">
                  <PanelLeftOpen size={17} />
                </span>
              </button>

              {collapsedRail ?? (
                <>
                  <div className="affect-rail-divider" aria-hidden="true" />
                  <div className="affect-rail-group" role="navigation" aria-label="빠른 메뉴">
                    <button
                      type="button"
                      className="affect-rail-btn"
                      aria-label="새 채팅"
                      onClick={handleStartNewChat}
                    >
                      <SquarePen size={16} aria-hidden="true" />
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="affect-left-inner">
              <div className="affect-left-header">
                <button
                  type="button"
                  className="affect-brand-btn"
                  aria-label={`${brandName} 홈으로`}
                  onClick={handleBrandAction}
                >
                  <span className="affect-brand-mark" aria-hidden="true">
                    {brandMark}
                  </span>
                  <span className="affect-brand-name">{brandName}</span>
                </button>

                <button
                  ref={toggleRef}
                  type="button"
                  className="affect-shell-icon-btn"
                  aria-label="사이드바 접기"
                  aria-expanded={open}
                  aria-controls={navigationId}
                  title="사이드바 접기"
                  onKeyDown={isDesktop ? handleDesktopToggleKeyDown : undefined}
                  onPointerDown={isDesktop ? clearDesktopToggleKeyboardIntent : undefined}
                  onBlur={isDesktop ? clearDesktopToggleKeyboardIntent : undefined}
                  onClick={(event) => {
                    if (isDesktop) {
                      triggerDesktopToggle(event);
                    } else {
                      dismissMobile();
                    }
                  }}
                >
                  <PanelLeftClose size={16} aria-hidden="true" />
                </button>
              </div>

              <div className="affect-left-top-controls">
                <div className="affect-sidebar-search">
                  <Search size={14} className="affect-sidebar-search-icon" aria-hidden="true" />
                  <input
                    type="search"
                    className="affect-sidebar-search-input"
                    aria-label="대화 검색"
                    placeholder="대화 검색"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                  />
                </div>

                <button
                  type="button"
                  className="affect-new-chat-btn"
                  onClick={handleStartNewChat}
                >
                  <SquarePen size={14} aria-hidden="true" />
                  <span>새 채팅</span>
                </button>
              </div>

              <nav aria-label={navigationLabel} className="affect-left-nav ai-chat-scrollport">
                {workspace && (
                  <SidebarRecentChats
                    sessions={workspace.sessions}
                    activeSessionId={workspace.activeSessionId}
                    isAiChatActive
                    filterQuery={searchQuery}
                    onSelectSession={(sessionId) => {
                      workspace.selectSessionFromShell(sessionId);
                      if (!isDesktop) dismissMobile();
                    }}
                    onRenameSession={workspace.renameSessionFromShell}
                    onDeleteSession={workspace.deleteSessionFromShell}
                  />
                )}
              </nav>

              {sidebarFooter && <div className="affect-left-footer">{sidebarFooter}</div>}
            </div>
          )}
        </aside>

        <section
          ref={mainSurfaceRef}
          aria-label="AI 채팅 본문"
          className="affect-main-surface"
          data-has-workarea={hasRightPanel ? "true" : "false"}
          data-workarea-open={rightPanelOpen ? "true" : "false"}
        >
          {!isDesktop && !open && (
            <button
              ref={mobileOpenRef}
              type="button"
              className="affect-mobile-open-btn"
              aria-label="사이드바 펼치기"
              aria-expanded={false}
              aria-controls={navigationId}
              title="사이드바 펼치기"
              onClick={() => setOpen(true)}
            >
              <PanelLeft size={16} aria-hidden="true" />
            </button>
          )}

          {hasRightPanel && !rightPanelOpen && workspace && (
            <button
              ref={workspace.workAreaOpenButtonRef}
              type="button"
              className="affect-workarea-open-btn"
              aria-label="워크 에어리어 열기"
              aria-expanded={false}
              title="워크 에어리어 열기"
              onClick={workspace.toggleWorkArea}
            >
              <PanelRight size={16} aria-hidden="true" />
            </button>
          )}

          {children ?? (
            <AiChat
              {...chatProps}
              theme={resolvedTheme}
              mobileModalEventName={mobileModalEventName}
              showWorkArea={showWorkArea}
            />
          )}
        </section>

        {hasRightPanel && workspace && (
          <div className={`affect-right-slot${rightPanelOpen ? " is-open" : ""}`}>
            <WorkAreaPanel
              open={workspace.workAreaOpen}
              isDesktop={isDesktop}
              userId={workspace.userId}
              notesPersisted={
                workspace.notesStorage.isPersistent !== false &&
                Boolean(workspace.userId && workspace.userId.trim())
              }
              tabs={workspace.tabs}
              activeTabId={workspace.activeTabId}
              chatArtifacts={workspace.chatArtifacts}
              tabStates={workspace.tabStates}
              onClosePanel={() => workspace.setWorkAreaOpen(false)}
              onOpenNewTab={workspace.openNewTab}
              onSelectTab={workspace.selectTab}
              onCloseTab={workspace.closeTab}
              onOpenArtifact={workspace.openOrFocusTab}
              onUpdateBudgetState={workspace.setBudgetTabState}
              onUpdateChecklistState={workspace.setChecklistTabState}
              onUpdateTerminalState={workspace.setTerminalTabState}
              onUpdateNotesState={workspace.setNotesTabState}
            />
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Self-contained 3-column AI Agent Chat workspace shell:
 * Collapsible left sidebar with recent sessions + Center `<AiChat />` + Collapsible right `<WorkAreaPanel />`.
 * Automatically creates an `<AiChatWorkspaceProvider>` unless already nested inside one.
 */
export function AiChatShell(props: AiChatShellProps) {
  const outerWorkspace = useAiChatWorkspace();
  const resolvedTheme = useResolvedShellTheme(props.theme);
  const storage: SessionStorageAdapter | undefined = props.storage;
  const notesStorage: QuickNotesStorageAdapter | undefined = props.notesStorage;
  const storagePrefix = props.storagePrefix ?? DEFAULT_STORAGE_PREFIX;

  if (outerWorkspace) {
    return <AiChatShellInner {...props} resolvedTheme={resolvedTheme} />;
  }

  return (
    <AiChatWorkspaceProvider
      userId={props.userId ?? null}
      storage={storage}
      notesStorage={notesStorage}
      storagePrefix={storagePrefix}
      defaultWorkAreaOpen={props.defaultWorkAreaOpen ?? false}
    >
      <AiChatShellInner {...props} resolvedTheme={resolvedTheme} />
    </AiChatWorkspaceProvider>
  );
}

export default AiChatShell;
