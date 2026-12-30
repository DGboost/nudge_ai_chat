import React, {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type TouchEvent as ReactTouchEvent,
  type WheelEvent as ReactWheelEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { ArrowDown } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { EASE_OUT } from "../tokens/motionTokens";
import { useIsomorphicLayoutEffect } from "../utils/useIsomorphicLayoutEffect";

export const DEFAULT_FOLLOW_THRESHOLD_PX = 56;
const OVERFLOW_EPSILON_PX = 2;
const RAIL_MIN_VIEWPORT_WIDTH_PX = 560;
const RAIL_MAX_ITEM_HEIGHT_PX = 14;
const RAIL_MIN_ITEM_HEIGHT_PX = 10;
const RAIL_CHROME_INSET_PX = 32;
const PREVIEW_EDGE_PADDING_PX = 10;
const PREVIEW_ESTIMATED_HEIGHT_PX = 104;
const PREVIEW_CLOSE_GRACE_MS = 160;
const PREVIEW_EXTRACT_MAX_CHARS = 160;
const PROGRAMMATIC_JUMP_TIMEOUT_MS = 950;
const PROGRAMMATIC_RAIL_TIMEOUT_MS = 850;
const RAIL_SETTLE_GRACE_MS = 250;

function readPrefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  return Boolean(mq && mq.matches);
}

/**
 * Legacy-safe `prefers-reduced-motion` hook supporting both modern `addEventListener`
 * and Safari/older `addListener` MediaQueryList APIs cleanly under React 18 StrictMode.
 */
function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(readPrefersReducedMotion);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return undefined;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!mq) return undefined;
    setReduced(Boolean(mq.matches));

    const handleChange = (event: MediaQueryListEvent) => {
      setReduced(Boolean(event.matches));
    };

    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", handleChange);
      return () => mq.removeEventListener("change", handleChange);
    }
    if (typeof mq.addListener === "function") {
      mq.addListener(handleChange);
      return () => mq.removeListener(handleChange);
    }
    return undefined;
  }, []);

  return reduced;
}

const USER_RAIL_MESSAGE_SELECTOR = '[data-slot="message"][data-from="user"]';

interface RailMessageEntry {
  id: string;
  lead: string;
  detail: string;
}

interface CachedRailEntry {
  sourceLen: number;
  rawSnippet: string;
  entry: RailMessageEntry;
}

interface RailPreviewState {
  index: number;
  source: "hover" | "focus";
}

interface ProgrammaticScrollState {
  mode: "follow" | "jump" | "rail";
  targetTop: number;
  startedAt: number;
}

function normalizeSnippet(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

/**
 * Bounded, allocation-light readable text extractor that skips `.beta-sr-only` and
 * `aria-hidden="true"` subtrees without cloning the DOM.
 */
function extractReadableTextFast(root: Element, maxChars = PREVIEW_EXTRACT_MAX_CHARS): string {
  const parts: string[] = [];
  let collected = 0;

  const walk = (node: Node) => {
    if (collected >= maxChars) return;
    if (node.nodeType === 3) {
      const value = node.nodeValue;
      if (value) {
        parts.push(value);
        collected += value.length;
      }
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    if (el.getAttribute("aria-hidden") === "true" || el.classList.contains("beta-sr-only")) {
      return;
    }
    for (let child = el.firstChild; child && collected < maxChars; child = child.nextSibling) {
      walk(child);
    }
  };

  walk(root);
  return normalizeSnippet(parts.join(" "));
}

function splitPreviewText(text: string): { lead: string; detail: string } {
  if (!text) return { lead: "", detail: "" };
  const leadLimit = 44;
  if (text.length <= leadLimit) {
    return { lead: text, detail: "" };
  }
  const slice = text.slice(0, leadLimit);
  const lastSpace = slice.lastIndexOf(" ");
  const breakAt = lastSpace >= 18 ? lastSpace : leadLimit;
  const lead = `${text.slice(0, breakAt).trim()}…`;
  const remainder = text.slice(breakAt).trim();
  const detail = remainder.length > 76 ? `${remainder.slice(0, 76).trim()}…` : remainder;
  return { lead, detail };
}

function collectRailMessages(
  container: HTMLElement,
  cache: Map<string, CachedRailEntry>,
  busy: boolean
): RailMessageEntry[] {
  const nodes = Array.from(container.querySelectorAll<HTMLElement>(USER_RAIL_MESSAGE_SELECTOR));
  const seenIds = new Set<string>();
  const entries: RailMessageEntry[] = [];

  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index];
    const id = node.getAttribute("data-message-id") || node.id || `user-msg-${index}`;
    seenIds.add(id);

    const sourceEl = node.querySelector(".beta-user-text") ?? node;
    const sourceLen = sourceEl.textContent?.length ?? 0;
    const cached = cache.get(id);
    const isFrozenEarlierRow = busy && index < nodes.length - 1;
    if (isFrozenEarlierRow && cached && cached.sourceLen === sourceLen) {
      entries.push(cached.entry);
      continue;
    }

    const text = extractReadableTextFast(sourceEl, PREVIEW_EXTRACT_MAX_CHARS);
    if (cached && cached.rawSnippet === text) {
      cached.sourceLen = sourceLen;
      entries.push(cached.entry);
      continue;
    }

    const fallback = `내 질문 ${index + 1}`;
    const { lead, detail } = splitPreviewText(text || fallback);
    const entry: RailMessageEntry = { id, lead, detail };
    cache.set(id, { sourceLen, rawSnippet: text, entry });
    entries.push(entry);
  }

  cache.forEach((_val, key) => {
    if (!seenIds.has(key)) {
      cache.delete(key);
    }
  });

  return entries;
}

function railEntriesEqual(prev: RailMessageEntry[], next: RailMessageEntry[]): boolean {
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i += 1) {
    if (
      prev[i].id !== next[i].id ||
      prev[i].lead !== next[i].lead ||
      prev[i].detail !== next[i].detail
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Distance-weighted tick width scale aligned with beUI MessageScroller's navigation rail:
 * active/hovered tick = 1.0 (16px), ±1 = 0.68, ±2 = 0.44, ±3+ = 0.25 (4px).
 */
function tickScaleForDistance(distance: number): number {
  if (distance <= 0) return 1;
  if (distance === 1) return 0.68;
  if (distance === 2) return 0.44;
  return 0.25;
}

function clampPreviewTop(anchorY: number, cardHeight: number, wrapHeight: number): number {
  const safeHeight = Math.max(1, cardHeight);
  const desiredTop = anchorY - safeHeight / 2;
  if (wrapHeight <= safeHeight + PREVIEW_EDGE_PADDING_PX * 2) {
    return Math.max(0, Math.round((wrapHeight - safeHeight) / 2));
  }
  const minTop = PREVIEW_EDGE_PADDING_PX;
  const maxTop = wrapHeight - safeHeight - PREVIEW_EDGE_PADDING_PX;
  return Math.round(Math.max(minTop, Math.min(desiredTop, maxTop)));
}

export interface BetaMessageScrollerProps {
  /** Key/counter that changes when messages or streamed content updates. */
  scrollSignal: string;
  /** Active conversation/session key; changing it cleanly resets pinning & scroll state. */
  sessionKey?: string;
  /** Incremented when the user submits a new message turn to re-anchor at the live edge once. */
  turnSubmitSignal?: number;
  /** True while the assistant is actively streaming tokens. */
  busy: boolean;
  /** Accessible label for the scrollable transcript viewport. */
  label: string;
  /** Keep streamed output pinned while the reader remains near the live edge. Default true. */
  followOutput?: boolean;
  /** Distance from the bottom edge (px) that still counts as following. Default 56. */
  followThreshold?: number;
  /** Smoothly animate explicit jumps (automatically disabled under prefers-reduced-motion). Default true. */
  smooth?: boolean;
  /** Compact right-edge user-question navigation rail ("rail" | "none"). Default "rail". */
  navigation?: "rail" | "none";
  /** Accessible label for the user-question navigation rail. Default "내 질문 탐색". */
  navigationLabel?: string;
  /** Show the floating circular jump-to-latest button when scrolled away. Default true. */
  jumpButton?: boolean;
  /** Accessible label for the floating jump-to-latest button. Default "최신 메시지로 이동". */
  jumpToLatestLabel?: string;
  /** Callback fired whenever auto-follow state transitions. */
  onFollowChange?: (following: boolean) => void;
  children: ReactNode;
}

/**
 * Streaming chat transcript viewport aligned with `beui.dev/components/agents/message-scroller`.
 *
 * - Pins to the live edge while the reader stays within `followThreshold` (56px) and immediately
 *   yields control on any explicit upward user input (wheel, touch, ArrowUp/PageUp/Home) or
 *   earlier-turn rail jump — cancelling in-flight native smooth scrolls with zero scroll fighting.
 * - Renders a compact centered 32px circular jump-to-latest icon button only while detached from
 *   an overflowing transcript, applying synchronous `inert` during exit before unmount.
 * - Includes an optional desktop right-edge hairline message navigation rail that becomes
 *   internally scrollable for ultra-long threads (80+ turns) with WCAG 1.4.13 hoverable/dismissible
 *   and dynamically height-clamped excerpt preview cards.
 * - Resets pinning cleanly on session switches and respects `prefers-reduced-motion: reduce`.
 */
export function BetaMessageScroller({
  scrollSignal,
  sessionKey,
  turnSubmitSignal = 0,
  busy,
  label,
  followOutput = true,
  followThreshold = DEFAULT_FOLLOW_THRESHOLD_PX,
  smooth = true,
  navigation = "rail",
  navigationLabel = "내 질문 탐색",
  jumpButton = true,
  jumpToLatestLabel = "최신 메시지로 이동",
  onFollowChange,
  children,
}: BetaMessageScrollerProps) {
  const reduce = usePrefersReducedMotion();
  const wrapRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const railNavRef = useRef<HTMLElement>(null);
  const previewCardRef = useRef<HTMLDivElement>(null);
  const jumpSlotRef = useRef<HTMLDivElement>(null);

  const followingRef = useRef<boolean>(followOutput);
  const userDetachedRef = useRef<boolean>(false);
  // Latches true whenever the user explicitly scrolled upward or jumped to an earlier message
  // so tokens/ResizeObserver never pull them back even if they are within `followThreshold`.
  const explicitUpwardDetachRef = useRef<boolean>(false);
  const programmaticRef = useRef<ProgrammaticScrollState | null>(null);
  const railSettleGuardRef = useRef<{ targetTop: number; until: number } | null>(null);
  const programmaticTimerRef = useRef<number | null>(null);
  const followClearRafRef = useRef<number | null>(null);
  const activeIndexRafRef = useRef<number | null>(null);
  const previewCloseTimerRef = useRef<number | null>(null);
  const previewCardHoveredRef = useRef<boolean>(false);
  const railNavHoveredRef = useRef<boolean>(false);
  const dismissedHoverIndexRef = useRef<number | null>(null);
  const railCacheRef = useRef<Map<string, CachedRailEntry>>(new Map());
  const lastScrollTopRef = useRef<number>(0);
  const touchStartYRef = useRef<number | null>(null);
  const prevSessionKeyRef = useRef<string | undefined>(sessionKey);
  const prevTurnSubmitRef = useRef<number>(turnSubmitSignal);
  const onFollowChangeRef = useRef(onFollowChange);
  onFollowChangeRef.current = onFollowChange;

  const [atLiveEdge, setAtLiveEdge] = useState<boolean>(true);
  const [hasOverflow, setHasOverflow] = useState<boolean>(false);
  const [viewportMetrics, setViewportMetrics] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [railItems, setRailItems] = useState<RailMessageEntry[]>([]);
  const [activeRailIndex, setActiveRailIndex] = useState<number>(0);
  const [focusedRailIndex, setFocusedRailIndex] = useState<number | null>(null);
  const [previewState, setPreviewState] = useState<RailPreviewState | null>(null);
  const [previewAnchorY, setPreviewAnchorY] = useState<number>(0);
  const [previewTopPx, setPreviewTopPx] = useState<number>(PREVIEW_EDGE_PADDING_PX);

  const clearProgrammaticTimers = useCallback(() => {
    if (programmaticTimerRef.current !== null) {
      window.clearTimeout(programmaticTimerRef.current);
      programmaticTimerRef.current = null;
    }
    if (followClearRafRef.current !== null) {
      window.cancelAnimationFrame(followClearRafRef.current);
      followClearRafRef.current = null;
    }
  }, []);

  const clearProgrammaticScroll = useCallback(() => {
    clearProgrammaticTimers();
    programmaticRef.current = null;
  }, [clearProgrammaticTimers]);

  const cancelPreviewCloseTimer = useCallback(() => {
    if (previewCloseTimerRef.current !== null) {
      window.clearTimeout(previewCloseTimerRef.current);
      previewCloseTimerRef.current = null;
    }
  }, []);

  const scheduleHoverPreviewClose = useCallback(() => {
    cancelPreviewCloseTimer();
    previewCloseTimerRef.current = window.setTimeout(() => {
      previewCloseTimerRef.current = null;
      if (!previewCardHoveredRef.current) {
        setPreviewState((prev) => (prev?.source === "hover" ? null : prev));
      }
    }, PREVIEW_CLOSE_GRACE_MS);
  }, [cancelPreviewCloseTimer]);

  const setFollowingState = useCallback((nextFollowing: boolean, nextAtLiveEdge: boolean) => {
    const prevFollowing = followingRef.current;
    followingRef.current = nextFollowing;
    setAtLiveEdge(nextAtLiveEdge);
    if (prevFollowing !== nextFollowing) {
      onFollowChangeRef.current?.(nextFollowing);
    }
  }, []);

  const getDistanceMetrics = useCallback((el: HTMLElement) => {
    const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
    const distFromBottom = Math.max(0, maxTop - el.scrollTop);
    const overflowing = maxTop > OVERFLOW_EPSILON_PX;
    return { maxTop, distFromBottom, overflowing };
  }, []);

  const applyScrollTop = useCallback(
    (viewport: HTMLElement, top: number, useSmooth: boolean) => {
      const clamped = Math.max(0, Math.min(top, Math.max(0, viewport.scrollHeight - viewport.clientHeight)));
      if (useSmooth && smooth && !reduce && typeof viewport.scrollTo === "function") {
        viewport.scrollTo({ top: clamped, behavior: "smooth" });
      } else if (typeof viewport.scrollTo === "function") {
        viewport.scrollTo({ top: clamped, behavior: "auto" });
      } else {
        viewport.scrollTop = clamped;
      }
      return clamped;
    },
    [reduce, smooth]
  );

  /**
   * Immediately halts any in-flight native smooth scroll animation by issuing an instant
   * `behavior: "auto"` scrollTo at the current offset (nudging by 1px and restoring when
   * needed so Chromium/Blink never short-circuits an identical-offset no-op).
   */
  const haltNativeSmoothScroll = useCallback((viewport: HTMLElement) => {
    const freezeTop = viewport.scrollTop;
    if (typeof viewport.scrollTo === "function") {
      viewport.scrollTo({ top: freezeTop, behavior: "auto" });
    } else {
      viewport.scrollTop = freezeTop;
    }
    lastScrollTopRef.current = viewport.scrollTop;
  }, []);

  const scrollToBottom = useCallback(
    (mode: "follow" | "jump", useSmooth: boolean) => {
      const viewport = viewportRef.current;
      if (!viewport) return;
      const { maxTop, overflowing } = getDistanceMetrics(viewport);
      setHasOverflow(overflowing);

      if (mode === "follow" && Math.abs(viewport.scrollTop - maxTop) <= 1) {
        lastScrollTopRef.current = viewport.scrollTop;
        return;
      }

      clearProgrammaticTimers();
      programmaticRef.current = {
        mode,
        targetTop: maxTop,
        startedAt: Date.now(),
      };

      const target = applyScrollTop(viewport, maxTop, useSmooth);
      if (!useSmooth || reduce || !smooth) {
        lastScrollTopRef.current = target;
        followClearRafRef.current = window.requestAnimationFrame(() => {
          followClearRafRef.current = null;
          if (programmaticRef.current?.mode === mode) {
            programmaticRef.current = null;
          }
        });
      } else {
        programmaticTimerRef.current = window.setTimeout(() => {
          programmaticTimerRef.current = null;
          if (programmaticRef.current?.mode === mode) {
            programmaticRef.current = null;
            const currentVp = viewportRef.current;
            if (currentVp) {
              const { maxTop: latestMaxTop, distFromBottom, overflowing: stillOverflowing } =
                getDistanceMetrics(currentVp);
              setHasOverflow(stillOverflowing);
              if (
                followOutput &&
                followingRef.current &&
                !userDetachedRef.current &&
                !explicitUpwardDetachRef.current &&
                distFromBottom > 1
              ) {
                applyScrollTop(currentVp, latestMaxTop, false);
                lastScrollTopRef.current = latestMaxTop;
              } else if (stillOverflowing && (distFromBottom > followThreshold || userDetachedRef.current)) {
                setFollowingState(false, false);
              }
            }
          }
        }, PROGRAMMATIC_JUMP_TIMEOUT_MS);
      }
    },
    [
      applyScrollTop,
      clearProgrammaticTimers,
      followOutput,
      followThreshold,
      getDistanceMetrics,
      reduce,
      setFollowingState,
      smooth,
    ]
  );

  const isRailEligibleWidth = useCallback((width: number) => {
    return width === 0 || width >= RAIL_MIN_VIEWPORT_WIDTH_PX;
  }, []);

  const syncActiveRailIndexNow = useCallback(() => {
    if (navigation !== "rail") return;
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!viewport || !content) return;
    if (!isRailEligibleWidth(viewport.clientWidth)) return;

    const nodes = Array.from(content.querySelectorAll<HTMLElement>(USER_RAIL_MESSAGE_SELECTOR));
    if (nodes.length < 2) {
      setActiveRailIndex(0);
      return;
    }

    const { distFromBottom, overflowing } = getDistanceMetrics(viewport);
    if (!overflowing) {
      setActiveRailIndex(nodes.length - 1);
      return;
    }
    if (
      followingRef.current ||
      programmaticRef.current?.mode === "jump" ||
      distFromBottom <= 2
    ) {
      setActiveRailIndex(nodes.length - 1);
      return;
    }
    if (viewport.scrollTop <= 8) {
      setActiveRailIndex(0);
      return;
    }
    if (distFromBottom <= followThreshold && !explicitUpwardDetachRef.current) {
      setActiveRailIndex(nodes.length - 1);
      return;
    }

    const vpRect = viewport.getBoundingClientRect();
    const anchorY = vpRect.top + vpRect.height * 0.36;
    const contentBottom = Math.max(
      content.getBoundingClientRect().bottom,
      nodes[nodes.length - 1].getBoundingClientRect().bottom
    );

    // Map the reading reference line (`anchorY`) to its owning user-question turn interval:
    // `[question_k.top, question_{k+1}.top)` for k < last, and `[question_last.top, contentBottom]`
    // for the final turn. This keeps question `k` active throughout long AI answers until
    // question `k+1` reaches the reference line, while clamping top margin to question 0.
    let resolvedIndex = 0;
    for (let i = 0; i < nodes.length; i += 1) {
      const turnStart = nodes[i].getBoundingClientRect().top;
      const turnEnd =
        i < nodes.length - 1 ? nodes[i + 1].getBoundingClientRect().top : contentBottom;
      if (anchorY >= turnStart && anchorY < turnEnd) {
        resolvedIndex = i;
        break;
      }
      if (anchorY >= turnStart) {
        resolvedIndex = i;
      }
    }

    setActiveRailIndex(resolvedIndex);
  }, [followThreshold, getDistanceMetrics, isRailEligibleWidth, navigation]);

  const scheduleActiveRailSync = useCallback(() => {
    if (navigation !== "rail") return;
    if (activeIndexRafRef.current !== null) return;
    activeIndexRafRef.current = window.requestAnimationFrame(() => {
      activeIndexRafRef.current = null;
      syncActiveRailIndexNow();
    });
  }, [navigation, syncActiveRailIndexNow]);

  // Reset pinning cleanly when switching conversations (`sessionKey` change) so no stale
  // detached state, scroll position, or jump button carries over from another session.
  useIsomorphicLayoutEffect(() => {
    if (prevSessionKeyRef.current === sessionKey) return;
    prevSessionKeyRef.current = sessionKey;

    clearProgrammaticScroll();
    railSettleGuardRef.current = null;
    cancelPreviewCloseTimer();
    railCacheRef.current.clear();
    userDetachedRef.current = false;
    explicitUpwardDetachRef.current = false;
    previewCardHoveredRef.current = false;
    railNavHoveredRef.current = false;
    dismissedHoverIndexRef.current = null;
    setFocusedRailIndex(null);
    setPreviewState(null);
    setFollowingState(followOutput, true);

    const viewport = viewportRef.current;
    if (viewport) {
      const { maxTop, overflowing } = getDistanceMetrics(viewport);
      setHasOverflow(overflowing);
      if (followOutput) {
        applyScrollTop(viewport, maxTop, false);
        lastScrollTopRef.current = maxTop;
      } else {
        lastScrollTopRef.current = viewport.scrollTop;
      }
    }
    syncActiveRailIndexNow();
  }, [
    applyScrollTop,
    cancelPreviewCloseTimer,
    clearProgrammaticScroll,
    followOutput,
    getDistanceMetrics,
    sessionKey,
    setFollowingState,
    syncActiveRailIndexNow,
  ]);

  // Re-pin cleanly once when the user explicitly submits a new message turn.
  useIsomorphicLayoutEffect(() => {
    if (prevTurnSubmitRef.current === turnSubmitSignal) return;
    prevTurnSubmitRef.current = turnSubmitSignal;
    if (!followOutput) return;

    const wasDetached =
      userDetachedRef.current || explicitUpwardDetachRef.current || !followingRef.current;
    railSettleGuardRef.current = null;
    userDetachedRef.current = false;
    explicitUpwardDetachRef.current = false;
    setFollowingState(true, true);
    if (wasDetached) {
      scrollToBottom("jump", !reduce);
    } else {
      scrollToBottom("follow", false);
    }
  }, [followOutput, reduce, scrollToBottom, setFollowingState, turnSubmitSignal]);

  // Sync `followOutput` prop changes cleanly.
  useEffect(() => {
    if (!followOutput) {
      followingRef.current = false;
    } else if (!userDetachedRef.current && !explicitUpwardDetachRef.current) {
      followingRef.current = true;
    }
  }, [followOutput]);

  // Follow growing content while pinned, and refresh navigation rail entries only when eligible.
  useIsomorphicLayoutEffect(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!viewport || !content) return;

    const { overflowing } = getDistanceMetrics(viewport);
    setHasOverflow(overflowing);

    const activeProgMode = programmaticRef.current?.mode;
    if (
      followOutput &&
      followingRef.current &&
      !userDetachedRef.current &&
      !explicitUpwardDetachRef.current
    ) {
      if (activeProgMode !== "jump" && activeProgMode !== "rail") {
        scrollToBottom("follow", false);
      }
    } else if (!overflowing && activeProgMode !== "rail") {
      userDetachedRef.current = false;
      explicitUpwardDetachRef.current = false;
      setFollowingState(followOutput, true);
    }

    const railEligible =
      navigation === "rail" && overflowing && isRailEligibleWidth(viewport.clientWidth);
    if (railEligible) {
      const nextEntries = collectRailMessages(content, railCacheRef.current, busy);
      setRailItems((prev) => (railEntriesEqual(prev, nextEntries) ? prev : nextEntries));
      syncActiveRailIndexNow();
    } else {
      setRailItems((prev) => (prev.length === 0 ? prev : []));
    }
  }, [
    busy,
    followOutput,
    getDistanceMetrics,
    isRailEligibleWidth,
    navigation,
    scrollSignal,
    scrollToBottom,
    sessionKey,
    setFollowingState,
    syncActiveRailIndexNow,
  ]);

  // Observe content & viewport geometry changes without ever falsely re-pinning a detached reader
  // when `ThinkingState` auto-collapses or layout heights change.
  useIsomorphicLayoutEffect(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!viewport || !content) return undefined;

    const updateDimensions = () => {
      const width = viewport.clientWidth;
      const height = viewport.clientHeight;
      setViewportMetrics((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height }
      );
      const { distFromBottom, overflowing } = getDistanceMetrics(viewport);
      setHasOverflow(overflowing);

      const activeProgMode = programmaticRef.current?.mode;
      if (
        followOutput &&
        followingRef.current &&
        !userDetachedRef.current &&
        !explicitUpwardDetachRef.current
      ) {
        if (activeProgMode !== "jump" && activeProgMode !== "rail") {
          scrollToBottom("follow", false);
        }
      } else if (!overflowing && activeProgMode !== "rail") {
        userDetachedRef.current = false;
        explicitUpwardDetachRef.current = false;
        setFollowingState(followOutput, true);
      } else if (
        activeProgMode !== "rail" &&
        !explicitUpwardDetachRef.current &&
        distFromBottom <= 1
      ) {
        userDetachedRef.current = false;
        setFollowingState(followOutput, true);
      }

      if (navigation === "rail" && overflowing && isRailEligibleWidth(width)) {
        const nextEntries = collectRailMessages(content, railCacheRef.current, busy);
        setRailItems((prev) => (railEntriesEqual(prev, nextEntries) ? prev : nextEntries));
        scheduleActiveRailSync();
      } else if (!overflowing || !isRailEligibleWidth(width)) {
        setRailItems((prev) => (prev.length === 0 ? prev : []));
      }
    };

    updateDimensions();

    if (typeof ResizeObserver === "undefined") {
      return undefined;
    }

    const observer = new ResizeObserver(updateDimensions);
    observer.observe(content);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [
    busy,
    followOutput,
    getDistanceMetrics,
    isRailEligibleWidth,
    navigation,
    scheduleActiveRailSync,
    scrollToBottom,
    setFollowingState,
  ]);

  // Clean up all timers and animation frames on unmount (React 18 StrictMode safe).
  useEffect(() => {
    return () => {
      clearProgrammaticTimers();
      cancelPreviewCloseTimer();
      if (activeIndexRafRef.current !== null) {
        window.cancelAnimationFrame(activeIndexRafRef.current);
        activeIndexRafRef.current = null;
      }
    };
  }, [cancelPreviewCloseTimer, clearProgrammaticTimers]);

  /**
   * Revokes follow authority immediately on explicit upward user input (wheel up, upward touch
   * drag, ArrowUp/PageUp/Home) and halts any in-flight native smooth jump/rail scroll so the
   * viewport stops on the spot and never slides back to the bottom.
   */
  const detachOnExplicitUpwardInput = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const { overflowing } = getDistanceMetrics(viewport);
    if (!overflowing) return;

    railSettleGuardRef.current = null;
    const activeProg = programmaticRef.current;
    if (activeProg) {
      const wasSmooth = activeProg.mode === "jump" || activeProg.mode === "rail";
      clearProgrammaticScroll();
      if (wasSmooth) {
        haltNativeSmoothScroll(viewport);
      }
    }

    userDetachedRef.current = true;
    explicitUpwardDetachRef.current = true;
    setFollowingState(false, false);
    scheduleActiveRailSync();
  }, [
    clearProgrammaticScroll,
    getDistanceMetrics,
    haltNativeSmoothScroll,
    scheduleActiveRailSync,
    setFollowingState,
  ]);

  /**
   * Re-pins cleanly on explicit downward user input when the viewport is already resting at the
   * physical bottom (`distFromBottom <= 1`) where the browser cannot fire another scroll event,
   * and yields an in-flight upward rail jump if the user explicitly scrolls downward.
   */
  const handleExplicitDownwardInput = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    railSettleGuardRef.current = null;
    if (programmaticRef.current?.mode === "rail") {
      clearProgrammaticScroll();
      haltNativeSmoothScroll(viewport);
    }

    const { distFromBottom, overflowing } = getDistanceMetrics(viewport);
    if (!overflowing || distFromBottom <= 1) {
      userDetachedRef.current = false;
      explicitUpwardDetachRef.current = false;
      setFollowingState(followOutput, true);
    }
  }, [
    clearProgrammaticScroll,
    followOutput,
    getDistanceMetrics,
    haltNativeSmoothScroll,
    setFollowingState,
  ]);

  const handleWheel = useCallback(
    (event: ReactWheelEvent<HTMLElement>) => {
      if (event.deltaY < 0) {
        detachOnExplicitUpwardInput();
      } else if (event.deltaY > 0) {
        handleExplicitDownwardInput();
      }
    },
    [detachOnExplicitUpwardInput, handleExplicitDownwardInput]
  );

  const handleTouchStart = useCallback((event: ReactTouchEvent<HTMLElement>) => {
    if (event.touches.length === 1) {
      touchStartYRef.current = event.touches[0].clientY;
    }
  }, []);

  const handleTouchMove = useCallback(
    (event: ReactTouchEvent<HTMLElement>) => {
      if (event.touches.length !== 1 || touchStartYRef.current === null) return;
      const dy = event.touches[0].clientY - touchStartYRef.current;
      // Dragging finger downward scrolls viewport upward toward older messages.
      if (dy > 4) {
        detachOnExplicitUpwardInput();
      } else if (dy < -4) {
        // Dragging finger upward scrolls viewport downward toward the live edge.
        handleExplicitDownwardInput();
      }
    },
    [detachOnExplicitUpwardInput, handleExplicitDownwardInput]
  );

  const handleTouchEnd = useCallback(() => {
    touchStartYRef.current = null;
  }, []);

  const handleViewportKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      if (event.key === "ArrowUp" || event.key === "PageUp" || event.key === "Home") {
        detachOnExplicitUpwardInput();
      } else if (event.key === "ArrowDown" || event.key === "PageDown" || event.key === "End") {
        handleExplicitDownwardInput();
      }
    },
    [detachOnExplicitUpwardInput, handleExplicitDownwardInput]
  );

  const handleScroll = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    const currentTop = viewport.scrollTop;
    const prevTop = lastScrollTopRef.current;
    const { distFromBottom, overflowing } = getDistanceMetrics(viewport);
    const scrollingUp = currentTop < prevTop - 1;
    // Allow a 1px downward scroll that actually lands on the physical bottom (`distFromBottom <= 1`).
    const scrollingDown = currentTop > prevTop + 1 || (currentTop > prevTop && distFromBottom <= 1);
    lastScrollTopRef.current = currentTop;

    setHasOverflow(overflowing);

    if (!overflowing) {
      clearProgrammaticScroll();
      userDetachedRef.current = false;
      explicitUpwardDetachRef.current = false;
      setFollowingState(followOutput, true);
      scheduleActiveRailSync();
      return;
    }

    const prog = programmaticRef.current;
    if (prog) {
      if (prog.mode === "jump") {
        if (scrollingUp) {
          // User deliberately scrolled upward mid-jump: halt smooth scroll and yield immediately.
          clearProgrammaticScroll();
          haltNativeSmoothScroll(viewport);
          userDetachedRef.current = true;
          explicitUpwardDetachRef.current = true;
          setFollowingState(false, false);
        } else if (distFromBottom <= 2 || Math.abs(currentTop - prog.targetTop) <= 4) {
          clearProgrammaticScroll();
          userDetachedRef.current = false;
          explicitUpwardDetachRef.current = false;
          setFollowingState(followOutput, true);
          if (followOutput && distFromBottom > 1) {
            const { maxTop: latestMaxTop } = getDistanceMetrics(viewport);
            applyScrollTop(viewport, latestMaxTop, false);
            lastScrollTopRef.current = latestMaxTop;
          }
        }
        scheduleActiveRailSync();
        return;
      }

      if (prog.mode === "follow") {
        if (scrollingUp && distFromBottom > followThreshold) {
          clearProgrammaticScroll();
          userDetachedRef.current = true;
          explicitUpwardDetachRef.current = true;
          setFollowingState(false, false);
          scheduleActiveRailSync();
          return;
        }
        if (Math.abs(currentTop - prog.targetTop) <= 4 || distFromBottom <= followThreshold) {
          clearProgrammaticScroll();
        }
        scheduleActiveRailSync();
        return;
      }

      if (prog.mode === "rail") {
        // Protect an in-flight rail jump (both upward and downward toward near-bottom targets)
        // until it settles within 1px of `targetTop`, and guard brief residual settling frames
        // around `targetTop` so they are never mistaken for deliberate user downward scrolling.
        if (Math.abs(currentTop - prog.targetTop) <= 1) {
          const settledTargetTop = prog.targetTop;
          clearProgrammaticScroll();
          railSettleGuardRef.current = {
            targetTop: settledTargetTop,
            until: Date.now() + RAIL_SETTLE_GRACE_MS,
          };
          const arrivedNearBottom = distFromBottom <= followThreshold && !explicitUpwardDetachRef.current;
          if (arrivedNearBottom) {
            userDetachedRef.current = false;
            setFollowingState(followOutput, true);
          } else {
            userDetachedRef.current = true;
            setFollowingState(false, false);
          }
        }
        scheduleActiveRailSync();
        return;
      }
    }

    const near = distFromBottom <= followThreshold;
    if (!near) {
      railSettleGuardRef.current = null;
      userDetachedRef.current = true;
      setFollowingState(false, false);
    } else if (explicitUpwardDetachRef.current) {
      const settleGuard = railSettleGuardRef.current;
      const isResidualRailSettle =
        Boolean(settleGuard) &&
        Date.now() <= settleGuard!.until &&
        Math.abs(currentTop - settleGuard!.targetTop) <= 4;
      if (settleGuard && !isResidualRailSettle) {
        railSettleGuardRef.current = null;
      }

      // Only a deliberate downward user scroll returning within threshold clears an explicit upward detach.
      if (scrollingDown && !isResidualRailSettle) {
        railSettleGuardRef.current = null;
        userDetachedRef.current = false;
        explicitUpwardDetachRef.current = false;
        setFollowingState(followOutput, true);
      } else {
        userDetachedRef.current = true;
        setFollowingState(false, false);
      }
    } else {
      railSettleGuardRef.current = null;
      userDetachedRef.current = false;
      setFollowingState(followOutput, true);
    }
    scheduleActiveRailSync();
  }, [
    applyScrollTop,
    clearProgrammaticScroll,
    followOutput,
    followThreshold,
    getDistanceMetrics,
    haltNativeSmoothScroll,
    scheduleActiveRailSync,
    setFollowingState,
  ]);

  const jumpToLatest = useCallback(() => {
    railSettleGuardRef.current = null;
    userDetachedRef.current = false;
    explicitUpwardDetachRef.current = false;
    setFollowingState(followOutput, true);
    scrollToBottom("jump", true);
    syncActiveRailIndexNow();
  }, [followOutput, scrollToBottom, setFollowingState, syncActiveRailIndexNow]);

  const updatePreviewAnchor = useCallback((buttonEl: HTMLButtonElement | null) => {
    const wrapEl = wrapRef.current;
    if (!wrapEl || !buttonEl) return;
    const wrapRect = wrapEl.getBoundingClientRect();
    const btnRect = buttonEl.getBoundingClientRect();
    const center = btnRect.top - wrapRect.top + btnRect.height / 2;
    setPreviewAnchorY(center);
    const measuredH =
      previewCardRef.current?.getBoundingClientRect().height || PREVIEW_ESTIMATED_HEIGHT_PX;
    setPreviewTopPx(clampPreviewTop(center, measuredH, wrapRect.height));
  }, []);

  const handleRailJump = useCallback(
    (index: number) => {
      const viewport = viewportRef.current;
      const content = contentRef.current;
      if (!viewport || !content) return;
      const nodes = Array.from(content.querySelectorAll<HTMLElement>(USER_RAIL_MESSAGE_SELECTOR));
      const targetNode = nodes[index];
      if (!targetNode) return;

      const vpRect = viewport.getBoundingClientRect();
      const targetRect = targetNode.getBoundingClientRect();
      const rawTop = viewport.scrollTop + (targetRect.top - vpRect.top) - 20;
      const { maxTop } = getDistanceMetrics(viewport);
      const clampedTop = Math.max(0, Math.min(rawTop, maxTop));

      // Only re-pin to the live edge when this question's target scroll position clamps
      // all the way to the physical bottom (`maxTop - clampedTop <= 1`), e.g. a very short
      // trailing AI answer. Because the viewport stays at the physical bottom (latest turn),
      // keep `aria-current="location"` on the final user question even if an earlier near-bottom
      // tick was clicked with no further scroll events.
      if (maxTop - clampedTop <= 1) {
        jumpToLatest();
        setActiveRailIndex(nodes.length - 1);
        return;
      }

      clearProgrammaticTimers();
      railSettleGuardRef.current = null;
      // Immediately commit detached state BEFORE smooth scrolling so departure frames (< 56px)
      // and concurrent streaming tokens / ResizeObserver ticks cannot pull back to bottom.
      userDetachedRef.current = true;
      explicitUpwardDetachRef.current = true;
      setFollowingState(false, false);
      setActiveRailIndex(index);
      programmaticRef.current = {
        mode: "rail",
        targetTop: clampedTop,
        startedAt: Date.now(),
      };
      applyScrollTop(viewport, clampedTop, true);

      programmaticTimerRef.current = window.setTimeout(() => {
        programmaticTimerRef.current = null;
        if (programmaticRef.current?.mode === "rail") {
          programmaticRef.current = null;
          const currentVp = viewportRef.current;
          if (currentVp) {
            const { overflowing } = getDistanceMetrics(currentVp);
            if (!overflowing) {
              userDetachedRef.current = false;
              explicitUpwardDetachRef.current = false;
              setFollowingState(followOutput, true);
            }
            scheduleActiveRailSync();
          }
        }
      }, PROGRAMMATIC_RAIL_TIMEOUT_MS);
    },
    [
      applyScrollTop,
      clearProgrammaticTimers,
      followOutput,
      getDistanceMetrics,
      jumpToLatest,
      scheduleActiveRailSync,
      setFollowingState,
    ]
  );

  const showJumpButton = jumpButton && hasOverflow && !atLiveEdge;

  // Apply native `inert` synchronously when hidden so keyboard Tab focus can never land
  // on the jump button even during its brief exit transition before unmount.
  useIsomorphicLayoutEffect(() => {
    const slot = jumpSlotRef.current as (HTMLDivElement & { inert?: boolean }) | null;
    if (!slot) return;
    if (!showJumpButton) {
      slot.inert = true;
      slot.setAttribute("inert", "");
    } else {
      slot.inert = false;
      slot.removeAttribute("inert");
    }
  }, [showJumpButton]);

  const showRail =
    navigation === "rail" &&
    hasOverflow &&
    railItems.length >= 2 &&
    isRailEligibleWidth(viewportMetrics.width);

  const availableRailHeight =
    viewportMetrics.height > 0 ? Math.max(112, viewportMetrics.height - RAIL_CHROME_INSET_PX) : 0;

  const isRailScrollable =
    showRail &&
    availableRailHeight > 0 &&
    railItems.length * RAIL_MIN_ITEM_HEIGHT_PX > availableRailHeight;

  const railItemHeightPx =
    !showRail || availableRailHeight === 0
      ? RAIL_MAX_ITEM_HEIGHT_PX
      : isRailScrollable
        ? RAIL_MIN_ITEM_HEIGHT_PX
        : Math.max(
            RAIL_MIN_ITEM_HEIGHT_PX,
            Math.min(RAIL_MAX_ITEM_HEIGHT_PX, Math.floor(availableRailHeight / railItems.length))
          );

  const effectiveActiveRailIndex =
    railItems.length > 0 ? Math.min(activeRailIndex, railItems.length - 1) : 0;
  const previewIndex = previewState?.index ?? null;
  const railAnchorIndex = previewIndex ?? focusedRailIndex ?? effectiveActiveRailIndex;
  const previewEntry =
    showRail && previewIndex !== null && previewIndex >= 0 && previewIndex < railItems.length
      ? railItems[previewIndex]
      : null;

  // Keep active or focused rail tick scrolled into view inside the rail when scrollable (80+ turns).
  // `focusedRailIndex` reflects real DOM focus and is never cleared by Escape, so dismissing a
  // preview card never lets `activeRailIndex` yank the focused tick out of view.
  useEffect(() => {
    if (!isRailScrollable) return;
    const navEl = railNavRef.current;
    if (!navEl) return;
    const targetIdx = focusedRailIndex !== null ? focusedRailIndex : effectiveActiveRailIndex;
    const btns = navEl.querySelectorAll<HTMLButtonElement>(".beta-scroller-rail-item");
    const targetBtn = btns[targetIdx];
    if (targetBtn && typeof targetBtn.scrollIntoView === "function") {
      targetBtn.scrollIntoView({ block: "nearest" });
    }
  }, [effectiveActiveRailIndex, focusedRailIndex, isRailScrollable]);

  // Dynamically measure rendered preview card height and clamp inside scroller bounds (`clipTop=0`, `clipBottom=0`).
  useIsomorphicLayoutEffect(() => {
    if (!previewEntry) return;
    const wrapEl = wrapRef.current;
    const cardEl = previewCardRef.current;
    if (!wrapEl || !cardEl) return;
    const wrapH = wrapEl.clientHeight || wrapEl.getBoundingClientRect().height;
    const cardH = Math.ceil(cardEl.getBoundingClientRect().height || cardEl.offsetHeight);
    if (wrapH <= 0 || cardH <= 0) return;
    const nextTop = clampPreviewTop(previewAnchorY, cardH, wrapH);
    setPreviewTopPx((prev) => (prev === nextTop ? prev : nextTop));
  }, [previewAnchorY, previewEntry, previewIndex, viewportMetrics.height]);

  // WCAG 1.4.13 Dismissible: close ONLY the preview card via `Escape` from anywhere without
  // clearing `focusedRailIndex` (preserving DOM focus & rail scroll position).
  useEffect(() => {
    if (!previewState) return undefined;
    const handleGlobalKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      cancelPreviewCloseTimer();
      previewCardHoveredRef.current = false;
      dismissedHoverIndexRef.current =
        previewState.source === "hover" && railNavHoveredRef.current ? previewState.index : null;
      setPreviewState(null);
    };
    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, [cancelPreviewCloseTimer, previewState]);

  const handleRailNavScroll = useCallback(() => {
    if (previewIndex === null) return;
    const navEl = railNavRef.current;
    if (!navEl) return;
    const btn = navEl.querySelectorAll<HTMLButtonElement>(".beta-scroller-rail-item")[previewIndex];
    if (btn) {
      updatePreviewAnchor(btn);
    }
  }, [previewIndex, updatePreviewAnchor]);

  return (
    <div
      ref={wrapRef}
      className="beta-scroller-wrap"
      data-following={atLiveEdge ? "true" : "false"}
      data-has-rail={showRail ? "true" : "false"}
    >
      <section
        ref={viewportRef}
        className="beta-scroller-viewport"
        onScroll={handleScroll}
        onWheel={handleWheel}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onKeyDown={handleViewportKeyDown}
        tabIndex={0}
        aria-label={label}
      >
        <div
          ref={contentRef}
          role="log"
          aria-live="polite"
          aria-relevant="additions text"
          aria-busy={busy}
          className="beta-scroller-log"
        >
          {children}
        </div>
      </section>

      {showRail && (
        <nav
          ref={railNavRef}
          className="beta-scroller-rail"
          data-scrollable={isRailScrollable ? "true" : "false"}
          aria-label={navigationLabel}
          onScroll={handleRailNavScroll}
          onMouseEnter={() => {
            railNavHoveredRef.current = true;
            cancelPreviewCloseTimer();
          }}
          onMouseLeave={() => {
            railNavHoveredRef.current = false;
            dismissedHoverIndexRef.current = null;
            scheduleHoverPreviewClose();
          }}
        >
          {railItems.map((item, index) => {
            const isCurrent = index === effectiveActiveRailIndex;
            const isEmphasized = index === railAnchorIndex;
            const scale = tickScaleForDistance(Math.abs(index - railAnchorIndex));
            const itemLabel = `내 질문 ${index + 1}/${railItems.length}로 이동`;

            return (
              <button
                key={item.id}
                type="button"
                className={`beta-scroller-rail-item${isCurrent ? " is-active" : ""}${isEmphasized ? " is-emphasized" : ""}`}
                style={{ height: `${railItemHeightPx}px` }}
                aria-label={itemLabel}
                aria-current={isCurrent ? "location" : undefined}
                onMouseEnter={(event) => {
                  railNavHoveredRef.current = true;
                  cancelPreviewCloseTimer();
                  if (dismissedHoverIndexRef.current === index) return;
                  dismissedHoverIndexRef.current = null;
                  setPreviewState({ index, source: "hover" });
                  updatePreviewAnchor(event.currentTarget);
                }}
                onMouseLeave={() => {
                  if (dismissedHoverIndexRef.current === index) {
                    dismissedHoverIndexRef.current = null;
                  }
                }}
                onFocus={(event) => {
                  cancelPreviewCloseTimer();
                  const btn = event.currentTarget;
                  if (isRailScrollable && typeof btn.scrollIntoView === "function") {
                    btn.scrollIntoView({ block: "nearest" });
                  }
                  setFocusedRailIndex(index);
                  setPreviewState({ index, source: "focus" });
                  updatePreviewAnchor(btn);
                }}
                onBlur={(event) => {
                  const nextTarget = event.relatedTarget as Node | null;
                  if (!nextTarget || !railNavRef.current?.contains(nextTarget)) {
                    setFocusedRailIndex(null);
                    setPreviewState((prev) => (prev?.source === "focus" ? null : prev));
                  }
                }}
                onClick={() => handleRailJump(index)}
              >
                <span
                  aria-hidden="true"
                  className="beta-scroller-rail-tick"
                  style={{ transform: `scaleX(${scale})` }}
                />
              </button>
            );
          })}
        </nav>
      )}

      {previewEntry && previewIndex !== null && (
        <div
          ref={previewCardRef}
          aria-hidden="true"
          className="beta-scroller-rail-preview"
          style={{ top: `${previewTopPx}px` }}
          onMouseEnter={() => {
            cancelPreviewCloseTimer();
            previewCardHoveredRef.current = true;
          }}
          onMouseLeave={() => {
            previewCardHoveredRef.current = false;
            dismissedHoverIndexRef.current = null;
            scheduleHoverPreviewClose();
          }}
        >
          <div className="beta-scroller-rail-preview-meta">
            <span>내 질문</span>
            <span>
              {previewIndex + 1}/{railItems.length}
            </span>
          </div>
          <p className="beta-scroller-rail-preview-lead">{previewEntry.lead}</p>
          {previewEntry.detail && (
            <p className="beta-scroller-rail-preview-detail">{previewEntry.detail}</p>
          )}
        </div>
      )}

      <div ref={jumpSlotRef} className="beta-jump-latest-slot" aria-hidden={!showJumpButton}>
        <AnimatePresence initial={false}>
          {showJumpButton && (
            <motion.button
              key="jump-latest-btn"
              type="button"
              className="beta-jump-latest"
              aria-label={jumpToLatestLabel}
              onClick={jumpToLatest}
              initial={reduce ? { opacity: 1 } : { opacity: 0, y: 8, scale: 0.92 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.92 }}
              transition={reduce ? { duration: 0 } : { duration: 0.18, ease: EASE_OUT }}
            >
              <ArrowDown size={16} strokeWidth={2} aria-hidden="true" />
            </motion.button>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
