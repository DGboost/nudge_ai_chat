import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useIsomorphicLayoutEffect } from "../utils/useIsomorphicLayoutEffect";
import {
  ArrowUp,
  Check,
  ChevronDown,
  ClipboardCheck,
  Code2,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  GitBranch,
  Globe,
  Hand,
  Layers,
  ListTodo,
  MessageCircle,
  Plus,
  SearchCheck,
  Sparkles,
  Square,
  Terminal,
  X,
  Zap,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { EASE_OUT, SPRING_LAYOUT, SPRING_SWAP } from "../tokens/motionTokens";
import type { AgentModelId } from "../transport/types";

export const BETA_CHAT_MAX_LENGTH = 2000;
const LINE_HEIGHT_PX = 24;
const TEXTAREA_VERTICAL_PADDING_PX = 10;
const MIN_ROWS = 2;
const MAX_ROWS = 6;

const SLASH_LIST_IN = { duration: 0.18, ease: EASE_OUT } as const;
const SLASH_LIST_OUT = { duration: 0.12, ease: EASE_OUT } as const;
const MENU_IN = { duration: 0.16, ease: EASE_OUT } as const;
const MENU_OUT = { duration: 0.11, ease: EASE_OUT } as const;

export interface AgentContextChip {
  id: string;
  label: string;
  promptPrefix: string;
}

export interface AgentModelOption {
  id: AgentModelId;
  label: string;
  shortLabel: string;
  description: string;
  placeholder: string;
  icon: typeof Sparkles;
}

interface PromptActionItem {
  value: string;
  label: string;
  description: string;
  icon: typeof Sparkles;
  chipId?: string;
}

interface SlashCommandItem {
  value: string;
  aliases: readonly string[];
  label: string;
  description: string;
  insertText: string;
  icon: typeof ListTodo;
}

export const AGENT_MODELS: readonly AgentModelOption[] = [
  {
    id: "balanced",
    label: "Balanced",
    shortLabel: "Balanced",
    description: "속도와 추론 깊이의 균형을 맞춘 기본 에이전트",
    placeholder: "작업 계획, 코드 작성, 진단, 자료 조사 등 무엇이든 요청하세요… (/ 명령어)",
    icon: Sparkles,
  },
  {
    id: "fast",
    label: "Fast",
    shortLabel: "Fast",
    description: "짧은 지연으로 핵심 답변을 빠르게 생성",
    placeholder: "빠르게 요약하거나 확인할 내용을 입력하세요… (/ 명령어)",
    icon: Zap,
  },
  {
    id: "deep",
    label: "Deep reasoning",
    shortLabel: "Deep reasoning",
    description: "다단계 분석·계획·진단·검증까지 심층 실행",
    placeholder: "복잡한 설계 분석, 디버깅, 아키텍처 검토 주제를 입력하세요… (/ 명령어)",
    icon: Layers,
  },
];

const CONTEXT_CHIPS: Record<string, AgentContextChip> = {
  concise: {
    id: "concise",
    label: "요약·간결하게",
    promptPrefix: "[컨텍스트: 핵심 요약 및 간결한 형식]",
  },
  plan: {
    id: "plan",
    label: "단계별 계획 포함",
    promptPrefix: "[컨텍스트: 단계별 실행 계획(To-do) 포함]",
  },
  code: {
    id: "code",
    label: "코드 예시 포함",
    promptPrefix: "[컨텍스트: 실행 가능한 코드 예시 포함]",
  },
  sources: {
    id: "sources",
    label: "출처 포함",
    promptPrefix: "[컨텍스트: 참고 출처 및 근거 링크 포함]",
  },
};

const PROMPT_ACTIONS: readonly PromptActionItem[] = [
  {
    value: "chip-concise",
    label: "요약·간결하게",
    description: "불필요한 설명을 줄이고 핵심 포인트만 정리",
    icon: FileText,
    chipId: "concise",
  },
  {
    value: "chip-plan",
    label: "단계별 계획 포함",
    description: "실행 체크리스트(To-do)와 마일스톤을 함께 생성",
    icon: ListTodo,
    chipId: "plan",
  },
  {
    value: "chip-code",
    label: "코드 예시 포함",
    description: "타입 안전한 실행 예시 코드를 함께 제공",
    icon: Code2,
    chipId: "code",
  },
  {
    value: "chip-sources",
    label: "출처 포함",
    description: "참고 문서 및 근거 출처 카드를 함께 첨부",
    icon: Globe,
    chipId: "sources",
  },
  {
    value: "template-analysis",
    label: "작업 분석 템플릿 삽입",
    description: "목표·제약·기대 산출물 구조 프롬프트 채우기",
    icon: ClipboardCheck,
  },
];

export const SLASH_COMMANDS: readonly SlashCommandItem[] = [
  {
    value: "plan",
    aliases: ["계획", "todo", "roadmap", "체크리스트"],
    label: "작업 계획 수립",
    description: "단계별 실행 체크리스트와 일정 분석",
    insertText: "작업 계획: ",
    icon: ListTodo,
  },
  {
    value: "code",
    aliases: ["코드", "impl", "snippet", "개발"],
    label: "코드 작성",
    description: "타입 안전한 구현과 사용 예시 작성",
    insertText: "코드 작성: ",
    icon: Code2,
  },
  {
    value: "summarize",
    aliases: ["요약", "brief", "tldr", "정리"],
    label: "핵심 요약",
    description: "긴 내용을 핵심 결론과 액션으로 압축",
    insertText: "핵심 요약: ",
    icon: FileText,
  },
  {
    value: "review",
    aliases: ["리뷰", "audit", "check", "검토"],
    label: "코드·설계 리뷰",
    description: "리스크·성능·안정성 체크포인트 진단",
    insertText: "코드 리뷰: ",
    icon: SearchCheck,
  },
  {
    value: "research",
    aliases: ["조사", "compare", "docs", "비교"],
    label: "자료 조사·비교",
    description: "기술·아키텍처 비교표와 참고 출처 정리",
    insertText: "자료 조사: ",
    icon: Globe,
  },
];

/** Serializes attached context chips into the prompt prefix header. */
export function serializeContextHeader(chips: readonly AgentContextChip[]): string {
  return chips.map((chip) => chip.promptPrefix).join(" ");
}

/** Composes the final submitted prompt string from body text and attached context chips. */
export function composePromptWithChips(
  body: string,
  chips: readonly AgentContextChip[]
): string {
  const header = serializeContextHeader(chips);
  if (!header) return body;
  return body.length > 0 ? `${header}\n${body}` : header;
}

/**
 * Single unified character budget calculation covering both body text and
 * serialized context chip prefixes (including separator newline when body is present).
 */
export function computeComposerCharCount(
  body: string,
  chips: readonly AgentContextChip[]
): number {
  return composePromptWithChips(body, chips).length;
}

const FOCUSABLE_SELECTOR = [
  'button:not([disabled]):not([tabindex="-1"])',
  'a[href]:not([tabindex="-1"])',
  'input:not([disabled]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"]):not([disabled])',
].join(",");

function isElementVisibleForFocus(el: HTMLElement): boolean {
  let current: HTMLElement | null = el;
  while (current) {
    if (current.hidden || current.getAttribute("aria-hidden") === "true") {
      return false;
    }
    const style = window.getComputedStyle(current);
    if (style.display === "none" || style.visibility === "hidden") {
      return false;
    }
    current = current.parentElement;
  }
  return true;
}

function moveFocusOutOfMenu(
  trigger: HTMLElement | null,
  menuEl: HTMLElement | null,
  backwards: boolean
) {
  if (!trigger) return;
  const all = Array.from(document.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !menuEl?.contains(el) && isElementVisibleForFocus(el)
  );
  const triggerIndex = all.indexOf(trigger);
  if (triggerIndex < 0) {
    trigger.focus({ preventScroll: true });
    return;
  }
  const target = all[triggerIndex + (backwards ? -1 : 1)];
  if (target) {
    target.focus({ preventScroll: true });
  } else {
    trigger.focus({ preventScroll: true });
  }
}

function projectTextInsertion(
  currentText: string,
  selectionStart: number | null,
  selectionEnd: number | null,
  insertedText: string
): string {
  const start = selectionStart ?? currentText.length;
  const end = selectionEnd ?? start;
  return `${currentText.slice(0, start)}${insertedText}${currentText.slice(end)}`;
}

function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

function isImeComposingEvent(
  event: React.KeyboardEvent<HTMLElement>,
  composingRef: React.MutableRefObject<boolean>
): boolean {
  const native = event.nativeEvent as KeyboardEvent & { keyCode?: number };
  return Boolean(composingRef.current || native.isComposing || native.keyCode === 229);
}

type OpenComposerMenu = "actions" | "model" | null;

interface AgentTrayTool {
  id: string;
  label: string;
  description: string;
  icon: typeof Globe;
}

interface AgentConnectedApp {
  id: string;
  label: string;
  description: string;
  tone: "blue" | "green" | "slate" | "amber";
  icon: typeof FileText;
}

const AGENT_TRAY_TOOLS: readonly AgentTrayTool[] = [
  {
    id: "web-search",
    label: "웹 검색",
    description: "최신 문서와 공개 레퍼런스를 탐색해 근거를 보강",
    icon: Globe,
  },
  {
    id: "code-runner",
    label: "코드 실행",
    description: "코드 스니펫 검증과 진단 로그를 생성",
    icon: Terminal,
  },
  {
    id: "doc-builder",
    label: "문서 작성",
    description: "체크리스트·가이드·비교표를 구조화해 출력",
    icon: FileText,
  },
  {
    id: "workspace-folder",
    label: "워크스페이스 폴더",
    description: "현재 워크 에어리어의 문서·시트 맥락을 참조",
    icon: FolderOpen,
  },
];

const AGENT_CONNECTED_APPS: readonly AgentConnectedApp[] = [
  {
    id: "docs",
    label: "Docs",
    description: "문서 초안·가이드 열기 및 동기화",
    tone: "blue",
    icon: FileText,
  },
  {
    id: "sheets",
    label: "Sheets",
    description: "예산·지표 표 및 수식 시트 연동",
    tone: "green",
    icon: FileSpreadsheet,
  },
  {
    id: "github",
    label: "GitHub",
    description: "코드 리뷰·이슈·PR 요약 연동",
    tone: "slate",
    icon: GitBranch,
  },
  {
    id: "messaging",
    label: "Team Chat",
    description: "공유 요약 및 실행 항목 전달",
    tone: "amber",
    icon: MessageCircle,
  },
];

export interface BetaPromptComposerProps {
  value: string;
  model: AgentModelId;
  isMock?: boolean;
  isStreaming: boolean;
  /** True when rendered centered inside the Start screen instead of docked at the bottom. */
  variant?: "start" | "dock";
  /** Controlled tray options synced with chat submission (optional for standalone usage). */
  enabledTools?: string[];
  connectedApps?: string[];
  requireApproval?: boolean;
  onToggleTool?: (toolId: string) => void;
  onToggleApp?: (appId: string) => void;
  onToggleApproval?: () => void;
  /** True while an external header/workspace popover (e.g. breadcrumb options menu) is open. */
  externalPopoverOpen?: boolean;
  /** Monotonic signal incremented on conversation boundaries (new chat, switch, delete). */
  resetSignal?: number;
  /** Optional custom window event name that dismisses open popovers when a host mobile modal opens. */
  mobileModalEventName?: string;
  /** Notifies parent workspace when a composer popover/focus opens so external popovers close. */
  onComposerPopoverOpen?: () => void;
  /** Notifies parent whenever any composer popover (+, model, or slash) is open/closed. */
  onAnyPopoverOpenChange?: (open: boolean) => void;
  onValueChange: (next: string) => void;
  onModelChange: (next: AgentModelId) => void;
  onSubmit: (composedPrompt?: string) => void;
  onStop: () => void;
}

/**
 * Adapted from beUI's `PromptInput` (beui.dev/components/agents/prompt-input).
 *
 * - Neutral monochrome card container with single outer focus ring (no inner textarea outline).
 * - Font & width 1:1 mirror auto-growing textarea (min 2, max 6 rows + empty placeholder mirror).
 * - Left `+` rotating action menu with real context chips & template insertion.
 * - Universal 3-model selector dropdown (`Balanced`, `Fast`, `Deep reasoning`).
 * - `/` slash commands (English + Korean aliases) with strict mutual exclusion & ARIA.
 * - Unified 2,000-character non-destructive budget across chips, paste, beforeinput, IME, submit.
 * - Circular neutral Send <-> Stop button with spring swap, orbiting arc, and focus restore.
 */
export function BetaPromptComposer({
  value,
  model,
  isMock = false,
  isStreaming,
  variant = "dock",
  enabledTools: controlledTools,
  connectedApps: controlledApps,
  requireApproval: controlledApproval,
  onToggleTool,
  onToggleApp,
  onToggleApproval,
  externalPopoverOpen = false,
  resetSignal = 0,
  mobileModalEventName = "ai-chat:mobile-modal-open",
  onComposerPopoverOpen,
  onAnyPopoverOpenChange,
  onValueChange,
  onModelChange,
  onSubmit,
  onStop,
}: BetaPromptComposerProps) {
  const reduce = useReducedMotion() ?? false;
  const baseId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const measurementRef = useRef<HTMLDivElement>(null);
  const plusTriggerRef = useRef<HTMLButtonElement>(null);
  const actionsMenuRef = useRef<HTMLDivElement>(null);
  const modelTriggerRef = useRef<HTMLButtonElement>(null);
  const modelMenuRef = useRef<HTMLDivElement>(null);
  const slashListRef = useRef<HTMLDivElement>(null);
  const composingRef = useRef(false);
  const preCompositionSnapshotRef = useRef<{
    value: string;
    selectionStart: number;
    selectionEnd: number;
  } | null>(null);
  const latestValueRef = useRef(value);
  const latestChipsRef = useRef<AgentContextChip[]>([]);
  const pendingMenuFocusIndexRef = useRef<number>(0);

  const [openMenu, setOpenMenu] = useState<OpenComposerMenu>(null);
  const [menuLayout, setMenuLayout] = useState<{
    placement: "top" | "bottom";
    maxHeight: number;
  }>({ placement: "top", maxHeight: 280 });
  const [slashLayout, setSlashLayout] = useState<{
    placement: "top" | "bottom";
    maxHeight: number;
  }>({ placement: "top", maxHeight: 240 });
  const [actionsHoverId, setActionsHoverId] = useState<string | null>(null);
  const [actionsGlide, setActionsGlide] = useState(false);
  const [modelHoverId, setModelHoverId] = useState<string | null>(null);
  const [modelGlide, setModelGlide] = useState(false);

  const [localApprovalMode, setLocalApprovalMode] = useState(false);
  const [localEnabledTools, setLocalEnabledTools] = useState<string[]>([
    "web-search",
    "code-runner",
    "doc-builder",
  ]);
  const [localConnectedApps, setLocalConnectedApps] = useState<string[]>(["docs", "sheets"]);

  const approvalMode = controlledApproval ?? localApprovalMode;
  const enabledTools = controlledTools ?? localEnabledTools;
  const connectedApps = controlledApps ?? localConnectedApps;

  const [attachedChips, setAttachedChips] = useState<AgentContextChip[]>([]);
  const [budgetNotice, setBudgetNotice] = useState<string | null>(null);
  const [textareaFocused, setTextareaFocused] = useState(false);
  const [caret, setCaret] = useState(value.length);
  const [dismissedAt, setDismissedAt] = useState(-1);
  const [slashCursor, setSlashCursor] = useState<{ id: string; query: string } | null>(null);
  const [slashGlide, setSlashGlide] = useState(false);

  const actionsOpen = openMenu === "actions";
  const modelMenuOpen = openMenu === "model";

  const activeModel = useMemo(
    () => AGENT_MODELS.find((item) => item.id === model) ?? AGENT_MODELS[0],
    [model]
  );

  // Raw-value serialization strictly drives the non-destructive 2,000-character input budget.
  const serializedDraft = useMemo(
    () => composePromptWithChips(value, attachedChips),
    [value, attachedChips]
  );
  const totalCharCount = serializedDraft.length;
  const isOverBudget = totalCharCount > BETA_CHAT_MAX_LENGTH;
  const canSend = Boolean(value.trim()) && !isStreaming && !isOverBudget;

  latestValueRef.current = value;
  latestChipsRef.current = attachedChips;

  // Close open composer menus/slash popovers immediately when a mobile overlay modal activates.
  useEffect(() => {
    if (!mobileModalEventName) return;
    const handleMobileModalOpen = () => {
      setOpenMenu(null);
      setTextareaFocused(false);
    };
    window.addEventListener(mobileModalEventName, handleMobileModalOpen);
    return () => window.removeEventListener(mobileModalEventName, handleMobileModalOpen);
  }, [mobileModalEventName]);

  // Reset composer-local state cleanly across conversation boundaries.
  useEffect(() => {
    if (resetSignal === 0) return;
    setAttachedChips([]);
    setBudgetNotice(null);
    setOpenMenu(null);
    setTextareaFocused(false);
    setDismissedAt(-1);
    setSlashCursor(null);
  }, [resetSignal]);

  // Keep caret within bounds when value is externally cleared or replaced.
  useEffect(() => {
    if (caret > value.length) {
      setCaret(value.length);
    }
  }, [value, caret]);

  // Close menus automatically if streaming starts or external workspace popover opens.
  useEffect(() => {
    if (isStreaming || externalPopoverOpen) {
      setOpenMenu(null);
      setTextareaFocused(false);
    }
  }, [isStreaming, externalPopoverOpen]);

  // Compute visible viewport vertical bounds using visualViewport ∩ window.innerHeight (N1).
  const getVisibleViewportBounds = useCallback((): { top: number; bottom: number } => {
    const winHeight =
      typeof window !== "undefined" && window.innerHeight > 0 ? window.innerHeight : 800;
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    if (!vv || vv.height <= 0) {
      return { top: 0, bottom: winHeight };
    }
    const top = Math.max(0, vv.offsetTop);
    const bottom = Math.min(winHeight, vv.offsetTop + vv.height);
    return { top, bottom: bottom > top ? bottom : winHeight };
  }, []);

  // Auto-resize textarea using font/width-matched mirror element (including placeholder height).
  // On extreme short visualViewports (< 420px, e.g. 320x280), cap textarea height dynamically
  // so 5+ lines scroll internally instead of starving slash/menu popovers to 0px (C6 Non-blocking #1).
  const resizeTextarea = useCallback(() => {
    const textarea = textareaRef.current;
    const measurement = measurementRef.current;
    if (!textarea) return;

    const baseMinHeight = MIN_ROWS * LINE_HEIGHT_PX + TEXTAREA_VERTICAL_PADDING_PX;
    const baseMaxHeight = MAX_ROWS * LINE_HEIGHT_PX + TEXTAREA_VERTICAL_PADDING_PX;
    const vp = getVisibleViewportBounds();
    const vpHeight = vp.bottom - vp.top;
    const isShortViewport = vpHeight > 0 && vpHeight < 420;
    const minHeight = isShortViewport && vpHeight < 340
      ? LINE_HEIGHT_PX + TEXTAREA_VERTICAL_PADDING_PX
      : baseMinHeight;
    const reservedChrome = variant === "dock" ? 228 : 190;
    const maxHeight = isShortViewport
      ? Math.max(minHeight, Math.min(baseMaxHeight, Math.floor(vpHeight - reservedChrome)))
      : baseMaxHeight;

    const mirrorHeight = measurement ? measurement.scrollHeight : 0;
    const rawHeight = mirrorHeight > 0 ? mirrorHeight : textarea.scrollHeight;
    const nextHeight = Math.min(Math.max(rawHeight, minHeight), maxHeight);
    const heightCss = `${nextHeight}px`;

    if (textarea.style.height !== heightCss) {
      textarea.style.height = heightCss;
    }
    textarea.style.overflowY = rawHeight > maxHeight ? "auto" : "hidden";
  }, [getVisibleViewportBounds, variant]);

  useIsomorphicLayoutEffect(() => {
    resizeTextarea();
  }, [value, activeModel.placeholder, resizeTextarea]);

  useEffect(() => {
    const textarea = textareaRef.current;
    const measurement = measurementRef.current;
    const vv = window.visualViewport;
    let observer: ResizeObserver | undefined;
    if (textarea && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(resizeTextarea);
      observer.observe(textarea);
      if (measurement) observer.observe(measurement);
    }
    window.addEventListener("resize", resizeTextarea);
    vv?.addEventListener("resize", resizeTextarea);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", resizeTextarea);
      vv?.removeEventListener("resize", resizeTextarea);
    };
  }, [resizeTextarea]);

  // Native `beforeinput` listener enforces non-destructive 2,000-char budget while
  // never interrupting Korean IME composition.
  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    const handleBeforeInput = (event: Event) => {
      const inputEvent = event as InputEvent;
      if (!inputEvent.cancelable) return;
      if (
        inputEvent.isComposing ||
        composingRef.current ||
        inputEvent.inputType === "insertCompositionText"
      ) {
        return;
      }

      const type = inputEvent.inputType;
      let inserted: string | null = null;
      if (type === "insertLineBreak" || type === "insertParagraph") {
        inserted = "\n";
      } else if (type === "insertFromPaste" || type === "insertFromDrop") {
        const dtText = inputEvent.dataTransfer?.getData("text/plain");
        inserted = normalizeLineEndings(dtText ?? inputEvent.data ?? "");
      } else if (
        type === "insertText" ||
        type === "insertReplacementText" ||
        type === "insertFromYank"
      ) {
        inserted = normalizeLineEndings(inputEvent.data ?? "");
      }

      if (inserted === null) return;

      const currentVal = latestValueRef.current;
      const currentChips = latestChipsRef.current;
      const projectedText = projectTextInsertion(
        currentVal,
        textarea.selectionStart,
        textarea.selectionEnd,
        inserted
      );
      const projectedTotal = computeComposerCharCount(projectedText, currentChips);

      if (projectedTotal > BETA_CHAT_MAX_LENGTH) {
        inputEvent.preventDefault();
        const overBy = projectedTotal - BETA_CHAT_MAX_LENGTH;
        setBudgetNotice(
          `첨부 컨텍스트를 포함해 최대 2,000자까지 입력할 수 있어요. (${overBy.toLocaleString()}자 초과)`
        );
      }
    };

    textarea.addEventListener("beforeinput", handleBeforeInput);
    return () => {
      textarea.removeEventListener("beforeinput", handleBeforeInput);
    };
  }, []);

  // Dynamically choose above/below placement and constrain open menu max-height to visualViewport ∩ shell bounds.
  const updateMenuMaxHeight = useCallback(() => {
    const formEl = formRef.current;
    if (!formEl) return;
    const formRect = formEl.getBoundingClientRect();
    const triggerEl = openMenu === "model" ? modelTriggerRef.current : plusTriggerRef.current;
    const anchorEl = triggerEl?.closest<HTMLElement>(".beta-composer-menu-anchor");
    const isStaticAnchor = anchorEl ? getComputedStyle(anchorEl).position === "static" : false;
    const triggerRect = triggerEl?.getBoundingClientRect();
    const topAnchorEdge = isStaticAnchor
      ? formRect.top - 8
      : triggerRect && triggerRect.top > 0
        ? triggerRect.top - 10
        : formRect.top - 8;
    const bottomAnchorEdge = isStaticAnchor
      ? formRect.bottom + 8
      : triggerRect && triggerRect.bottom > 0
        ? triggerRect.bottom + 10
        : formRect.bottom + 8;

    const shellEl = formEl.closest<HTMLElement>(".beta-chat-shell");
    const headerEl = shellEl?.querySelector<HTMLElement>(".beta-chat-header");
    const shellRect = shellEl?.getBoundingClientRect();
    const headerBottom = headerEl ? headerEl.getBoundingClientRect().bottom : 0;
    const vp = getVisibleViewportBounds();
    const topBound = Math.max(headerBottom + 8, shellRect ? shellRect.top + 8 : 8, vp.top + 8);
    const bottomBound = Math.min(
      shellRect && shellRect.bottom > 0 ? shellRect.bottom - 8 : vp.bottom - 8,
      vp.bottom - 8
    );
    const availableAbove = Math.floor(topAnchorEdge - topBound);
    const availableBelow = Math.floor(bottomBound - bottomAnchorEdge);

    if (formRect.height === 0 && formRect.top === 0) {
      setMenuLayout({ placement: "top", maxHeight: 280 });
      return;
    }

    const usableAbove = Math.max(0, availableAbove - 2);
    const usableBelow = Math.max(0, availableBelow - 2);

    if (usableAbove < 240 && usableBelow > usableAbove) {
      setMenuLayout({
        placement: "bottom",
        maxHeight: Math.min(usableBelow, 360),
      });
    } else if (usableAbove > 0) {
      setMenuLayout({
        placement: "top",
        maxHeight: Math.min(usableAbove, 360),
      });
    } else {
      setMenuLayout({
        placement: usableBelow >= usableAbove ? "bottom" : "top",
        maxHeight: Math.max(0, Math.min(Math.max(usableAbove, usableBelow), 360)),
      });
    }
  }, [openMenu, getVisibleViewportBounds]);

  useIsomorphicLayoutEffect(() => {
    if (!openMenu) return;
    updateMenuMaxHeight();
  }, [openMenu, value, attachedChips, budgetNotice, updateMenuMaxHeight]);

  useEffect(() => {
    if (!openMenu) return;
    window.addEventListener("resize", updateMenuMaxHeight);
    const vv = window.visualViewport;
    vv?.addEventListener("resize", updateMenuMaxHeight);
    vv?.addEventListener("scroll", updateMenuMaxHeight);
    const formEl = formRef.current;
    let observer: ResizeObserver | undefined;
    if (formEl && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(updateMenuMaxHeight);
      observer.observe(formEl);
    }
    return () => {
      window.removeEventListener("resize", updateMenuMaxHeight);
      vv?.removeEventListener("resize", updateMenuMaxHeight);
      vv?.removeEventListener("scroll", updateMenuMaxHeight);
      observer?.disconnect();
    };
  }, [openMenu, updateMenuMaxHeight]);

  // Slash command matching before caret (supports English and Korean queries).
  const safeCaret = Math.min(caret, value.length);
  const slashMatch = /(?:^|\s)\/([^\s/]*)$/.exec(value.slice(0, safeCaret));
  const hasSlash = Boolean(slashMatch);
  const slashQuery = slashMatch ? slashMatch[1].toLowerCase() : "";
  const slashAt = slashMatch ? safeCaret - slashMatch[1].length - 1 : -1;

  const slashMatches = useMemo(() => {
    if (!hasSlash) return [];
    return SLASH_COMMANDS.filter((command) => {
      if (!slashQuery) return true;
      return (
        command.value.toLowerCase().includes(slashQuery) ||
        command.label.toLowerCase().includes(slashQuery) ||
        command.aliases.some((alias) => alias.toLowerCase().includes(slashQuery))
      );
    });
  }, [hasSlash, slashQuery]);

  // Strict mutual exclusion across all popovers.
  const slashOpen =
    slashMatches.length > 0 &&
    slashAt !== dismissedAt &&
    !isStreaming &&
    textareaFocused &&
    openMenu === null &&
    !externalPopoverOpen;

  useEffect(() => {
    onAnyPopoverOpenChange?.(Boolean(openMenu !== null || slashOpen));
  }, [openMenu, slashOpen, onAnyPopoverOpenChange]);

  const slashActiveIndex = useMemo(() => {
    if (!slashOpen || slashMatches.length === 0) return -1;
    if (slashCursor && slashCursor.query === slashQuery) {
      const idx = slashMatches.findIndex((item) => item.value === slashCursor.id);
      if (idx >= 0) return idx;
    }
    return 0;
  }, [slashOpen, slashMatches, slashCursor, slashQuery]);

  const activeCommand =
    slashOpen && slashActiveIndex >= 0 ? slashMatches[slashActiveIndex] : undefined;

  const slashListId = `${baseId}-slash-commands`;
  const slashOptionId = (cmdValue: string) => `${baseId}-slash-opt-${cmdValue}`;
  const actionsMenuId = `${baseId}-actions-menu`;
  const modelMenuId = `${baseId}-model-menu`;
  const budgetNoticeId = `${baseId}-budget-notice`;

  // Dynamically constrain slash popover placement & maxHeight to visualViewport ∩ shell bounds (B8, N1).
  const updateSlashLayout = useCallback(() => {
    const formEl = formRef.current;
    if (!formEl) return;
    const formRect = formEl.getBoundingClientRect();
    if (formRect.width === 0 && formRect.height === 0) return;

    const shellEl = formEl.closest<HTMLElement>(".beta-chat-shell");
    const headerEl = shellEl?.querySelector<HTMLElement>(".beta-chat-header");
    const shellRect = shellEl?.getBoundingClientRect();
    const headerBottom = headerEl ? headerEl.getBoundingClientRect().bottom : 0;
    const vp = getVisibleViewportBounds();
    const topBound = Math.max(headerBottom + 8, shellRect ? shellRect.top + 8 : 8, vp.top + 8);
    const bottomBound = Math.min(
      shellRect && shellRect.bottom > 0 ? shellRect.bottom - 8 : vp.bottom - 8,
      vp.bottom - 8
    );

    const spaceAbove = Math.floor(formRect.top - 10 - topBound);
    const spaceBelow = Math.floor(bottomBound - (formRect.bottom + 10));
    // Deduct `.beta-slash-popover` outer padding + border (6px*2 + 1px*2 = 14px)
    // so the outer popover box strictly fits within available visualViewport space (Non-blocking #1).
    const SLASH_WRAPPER_CHROME_PX = 14;
    const usableAbove = Math.max(0, spaceAbove - SLASH_WRAPPER_CHROME_PX);
    const usableBelow = Math.max(0, spaceBelow - SLASH_WRAPPER_CHROME_PX);

    if (usableAbove >= 140 || usableAbove >= usableBelow) {
      setSlashLayout({
        placement: "top",
        maxHeight: Math.min(usableAbove, 240),
      });
    } else {
      setSlashLayout({
        placement: "bottom",
        maxHeight: Math.min(usableBelow, 240),
      });
    }
  }, [getVisibleViewportBounds]);

  useIsomorphicLayoutEffect(() => {
    if (!slashOpen) return;
    updateSlashLayout();
  }, [slashOpen, value, attachedChips, budgetNotice, updateSlashLayout]);

  useEffect(() => {
    if (!slashOpen) return;
    window.addEventListener("resize", updateSlashLayout);
    const vv = window.visualViewport;
    vv?.addEventListener("resize", updateSlashLayout);
    vv?.addEventListener("scroll", updateSlashLayout);
    return () => {
      window.removeEventListener("resize", updateSlashLayout);
      vv?.removeEventListener("resize", updateSlashLayout);
      vv?.removeEventListener("scroll", updateSlashLayout);
    };
  }, [slashOpen, updateSlashLayout]);

  // Keep keyboard-selected slash option visible inside scrolled slash list (B8).
  useEffect(() => {
    if (!slashOpen || !activeCommand) return;
    const activeEl = document.getElementById(slashOptionId(activeCommand.value));
    activeEl?.scrollIntoView?.({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slashOpen, activeCommand?.value]);

  // Dismiss slash list on outside click.
  useEffect(() => {
    if (!slashOpen) return;
    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (formRef.current?.contains(target)) return;
      setTextareaFocused(false);
    };
    document.addEventListener("mousedown", handleMouseDown);
    return () => document.removeEventListener("mousedown", handleMouseDown);
  }, [slashOpen]);

  // Focus menu item immediately on open and ensure initial visibility via scrollIntoView.
  const focusMenuItems = useCallback(
    (container: HTMLDivElement | null, selector: string, index: number) => {
      if (!container) return;
      const items = Array.from(container.querySelectorAll<HTMLButtonElement>(selector)).filter(
        (btn) => !btn.disabled
      );
      if (items.length === 0) return;
      const target = items[((index % items.length) + items.length) % items.length];
      target?.focus({ preventScroll: true });
      target?.scrollIntoView?.({ block: "nearest" });
    },
    []
  );

  useIsomorphicLayoutEffect(() => {
    if (openMenu === "actions") {
      focusMenuItems(
        actionsMenuRef.current,
        '[role="menuitem"], [role="menuitemcheckbox"]',
        pendingMenuFocusIndexRef.current
      );
    } else if (openMenu === "model") {
      focusMenuItems(
        modelMenuRef.current,
        '[role="menuitemradio"]',
        pendingMenuFocusIndexRef.current
      );
    }
  }, [openMenu, focusMenuItems]);

  // Close `+` menu on outside pointer down or Escape.
  useEffect(() => {
    if (!actionsOpen) return;

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (actionsMenuRef.current?.contains(target)) return;
      if (plusTriggerRef.current?.contains(target)) return;
      setOpenMenu(null);
    };

    const handleDocKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (plusTriggerRef.current?.closest("[inert]")) return;
      event.preventDefault();
      setOpenMenu(null);
      plusTriggerRef.current?.focus({ preventScroll: true });
    };

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleDocKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleDocKeyDown);
    };
  }, [actionsOpen]);

  // Close Model dropdown on outside pointer down or Escape.
  useEffect(() => {
    if (!modelMenuOpen) return;

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (modelMenuRef.current?.contains(target)) return;
      if (modelTriggerRef.current?.contains(target)) return;
      setOpenMenu(null);
    };

    const handleDocKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (modelTriggerRef.current?.closest("[inert]")) return;
      event.preventDefault();
      setOpenMenu(null);
      modelTriggerRef.current?.focus({ preventScroll: true });
    };

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleDocKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleDocKeyDown);
    };
  }, [modelMenuOpen]);

  const handleMenuListKeyDown = (
    event: React.KeyboardEvent<HTMLDivElement>,
    menuRef: React.RefObject<HTMLDivElement | null>,
    triggerRef: React.RefObject<HTMLButtonElement | null>,
    itemSelector: string,
    setGlideState: (next: boolean) => void
  ) => {
    const container = menuRef.current;
    if (!container) return;
    const items = Array.from(container.querySelectorAll<HTMLButtonElement>(itemSelector)).filter(
      (btn) => !btn.disabled
    );
    if (items.length === 0) return;

    const currentIndex = items.findIndex((btn) => btn === document.activeElement);

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setGlideState(false);
      const nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % items.length;
      const nextItem = items[nextIndex];
      nextItem?.focus({ preventScroll: true });
      nextItem?.scrollIntoView?.({ block: "nearest" });
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setGlideState(false);
      const nextIndex =
        currentIndex < 0 ? items.length - 1 : (currentIndex - 1 + items.length) % items.length;
      const nextItem = items[nextIndex];
      nextItem?.focus({ preventScroll: true });
      nextItem?.scrollIntoView?.({ block: "nearest" });
    } else if (event.key === "Home") {
      event.preventDefault();
      setGlideState(false);
      items[0]?.focus({ preventScroll: true });
      items[0]?.scrollIntoView?.({ block: "nearest" });
    } else if (event.key === "End") {
      event.preventDefault();
      setGlideState(false);
      const lastItem = items[items.length - 1];
      lastItem?.focus({ preventScroll: true });
      lastItem?.scrollIntoView?.({ block: "nearest" });
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpenMenu(null);
      triggerRef.current?.focus({ preventScroll: true });
    } else if (event.key === "Tab") {
      event.preventDefault();
      setOpenMenu(null);
      moveFocusOutOfMenu(triggerRef.current, container, event.shiftKey);
    }
  };

  const focusTextareaAt = useCallback((position?: number) => {
    const el = textareaRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    if (typeof position === "number") {
      try {
        el.setSelectionRange(position, position);
      } catch {
        /* ignore selection errors */
      }
    }
  }, []);

  const insertTemplateText = useCallback(
    (template: string) => {
      const trimmedExisting = value.trim();
      const next = trimmedExisting ? `${value.trimEnd()}\n${template}` : template;
      const projectedTotal = computeComposerCharCount(next, attachedChips);

      if (projectedTotal > BETA_CHAT_MAX_LENGTH) {
        const remaining = Math.max(
          0,
          BETA_CHAT_MAX_LENGTH - computeComposerCharCount(value, attachedChips)
        );
        setBudgetNotice(
          `템플릿을 삽입하면 2,000자 제한을 초과해 삽입을 취소했어요. (남은 글자 수: ${remaining.toLocaleString()}자)`
        );
        focusTextareaAt();
        return;
      }

      setBudgetNotice(null);
      onValueChange(next);
      setCaret(next.length);
      setDismissedAt(-1);
      focusTextareaAt(next.length);
      requestAnimationFrame(() => focusTextareaAt(next.length));
    },
    [attachedChips, focusTextareaAt, onValueChange, value]
  );

  const toggleChip = useCallback(
    (chip: AgentContextChip): boolean => {
      const exists = attachedChips.some((item) => item.id === chip.id);
      if (exists) {
        setAttachedChips((prev) => prev.filter((item) => item.id !== chip.id));
        setBudgetNotice(null);
        return true;
      }

      const nextChips = [...attachedChips, chip];
      const projectedTotal = computeComposerCharCount(value, nextChips);
      if (projectedTotal > BETA_CHAT_MAX_LENGTH) {
        const overBy = projectedTotal - BETA_CHAT_MAX_LENGTH;
        setBudgetNotice(
          `컨텍스트를 추가하면 2,000자 제한을 ${overBy.toLocaleString()}자 초과해 추가할 수 없어요. 본문을 조금 줄여 주세요.`
        );
        return false;
      }

      setAttachedChips(nextChips);
      setBudgetNotice(null);
      return true;
    },
    [attachedChips, value]
  );

  const removeChip = useCallback(
    (chipId: string) => {
      setAttachedChips((prev) => prev.filter((item) => item.id !== chipId));
      setBudgetNotice(null);
      focusTextareaAt();
    },
    [focusTextareaAt]
  );

  const handleSelectAction = useCallback(
    (actionValue: string) => {
      setOpenMenu(null);
      setActionsHoverId(null);

      if (actionValue === "chip-concise") {
        toggleChip(CONTEXT_CHIPS.concise);
        focusTextareaAt();
        return;
      }
      if (actionValue === "chip-plan") {
        toggleChip(CONTEXT_CHIPS.plan);
        focusTextareaAt();
        return;
      }
      if (actionValue === "chip-code") {
        toggleChip(CONTEXT_CHIPS.code);
        focusTextareaAt();
        return;
      }
      if (actionValue === "chip-sources") {
        toggleChip(CONTEXT_CHIPS.sources);
        focusTextareaAt();
        return;
      }
      if (actionValue === "template-analysis") {
        insertTemplateText(
          "목표: \n제약 조건: \n기대 산출물(계획/코드/비교표): "
        );
      }
    },
    [focusTextareaAt, insertTemplateText, toggleChip]
  );

  const handleSelectModel = useCallback(
    (option: AgentModelOption) => {
      setOpenMenu(null);
      setModelHoverId(null);
      if (option.id !== model) {
        onModelChange(option.id);
      }
      focusTextareaAt();
    },
    [focusTextareaAt, model, onModelChange]
  );

  const pickSlashCommand = useCallback(
    (command: SlashCommandItem) => {
      const prefix = value.slice(0, slashAt);
      const suffix = value.slice(safeCaret);
      const next = `${prefix}${command.insertText}${suffix}`;
      const projectedTotal = computeComposerCharCount(next, attachedChips);

      if (projectedTotal > BETA_CHAT_MAX_LENGTH) {
        const overBy = projectedTotal - BETA_CHAT_MAX_LENGTH;
        setDismissedAt(slashAt);
        setBudgetNotice(
          `슬래시 명령을 적용하면 2,000자 제한을 ${overBy.toLocaleString()}자 초과해 기존 입력을 유지했어요.`
        );
        focusTextareaAt(safeCaret);
        return;
      }

      setBudgetNotice(null);
      const nextCaret = slashAt + command.insertText.length;

      onValueChange(next);
      setCaret(nextCaret);
      setDismissedAt(-1);
      setSlashCursor(null);
      focusTextareaAt(nextCaret);
      requestAnimationFrame(() => focusTextareaAt(nextCaret));
    },
    [attachedChips, focusTextareaAt, onValueChange, safeCaret, slashAt, value]
  );

  const triggerSubmit = useCallback(() => {
    const trimmed = value.trim();
    if (!trimmed || isStreaming) return;

    const composedPrompt = composePromptWithChips(trimmed, attachedChips);
    if (composedPrompt.length > BETA_CHAT_MAX_LENGTH) {
      const overBy = composedPrompt.length - BETA_CHAT_MAX_LENGTH;
      setBudgetNotice(
        `첨부 컨텍스트를 포함한 길이가 2,000자를 ${overBy.toLocaleString()}자 초과해 전송할 수 없어요.`
      );
      focusTextareaAt();
      return;
    }

    setAttachedChips([]);
    setBudgetNotice(null);
    setOpenMenu(null);
    setDismissedAt(-1);
    setSlashCursor(null);

    onSubmit(composedPrompt);
    focusTextareaAt(0);
    requestAnimationFrame(() => focusTextareaAt());
  }, [attachedChips, focusTextareaAt, isStreaming, onSubmit, value]);

  const handleStopClick = useCallback(() => {
    onStop();
    focusTextareaAt();
    requestAnimationFrame(() => focusTextareaAt());
  }, [focusTextareaAt, onStop]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (isImeComposingEvent(event, composingRef)) {
      return;
    }

    if (slashOpen && !event.defaultPrevented) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setSlashGlide(false);
        const delta = event.key === "ArrowDown" ? 1 : -1;
        const nextIdx = (slashActiveIndex + delta + slashMatches.length) % slashMatches.length;
        const nextCmd = slashMatches[nextIdx];
        if (nextCmd) {
          setSlashCursor({ id: nextCmd.value, query: slashQuery });
        }
        return;
      }

      const isPlainTab =
        event.key === "Tab" &&
        !event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey;

      if ((event.key === "Enter" && !event.shiftKey) || isPlainTab) {
        event.preventDefault();
        if (activeCommand) {
          pickSlashCommand(activeCommand);
        }
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        setDismissedAt(slashAt);
        return;
      }
    }

    if (event.defaultPrevented || event.key !== "Enter" || event.shiftKey) {
      return;
    }

    event.preventDefault();
    if (canSend) {
      triggerSubmit();
    } else if (isOverBudget) {
      const overBy = totalCharCount - BETA_CHAT_MAX_LENGTH;
      setBudgetNotice(
        `첨부 컨텍스트를 포함한 길이가 2,000자를 ${overBy.toLocaleString()}자 초과해 전송할 수 없어요.`
      );
    }
  };

  const handleFormSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (isStreaming) {
      handleStopClick();
      return;
    }
    if (canSend) {
      triggerSubmit();
    } else if (isOverBudget) {
      const overBy = totalCharCount - BETA_CHAT_MAX_LENGTH;
      setBudgetNotice(
        `첨부 컨텍스트를 포함한 길이가 2,000자를 ${overBy.toLocaleString()}자 초과해 전송할 수 없어요.`
      );
    }
  };

  const openActionsMenu = (focusIdx = 0) => {
    pendingMenuFocusIndexRef.current = focusIdx;
    setTextareaFocused(false);
    setActionsGlide(false);
    setActionsHoverId(PROMPT_ACTIONS[focusIdx]?.value ?? PROMPT_ACTIONS[0]?.value ?? null);
    setOpenMenu("actions");
    onComposerPopoverOpen?.();
  };

  const openModelDropdown = (focusIdx?: number) => {
    const selectedIdx = Math.max(
      0,
      AGENT_MODELS.findIndex((item) => item.id === activeModel.id)
    );
    const targetIdx = focusIdx ?? selectedIdx;
    pendingMenuFocusIndexRef.current = targetIdx;
    setTextareaFocused(false);
    setModelGlide(false);
    setModelHoverId(AGENT_MODELS[targetIdx]?.id ?? activeModel.id);
    setOpenMenu("model");
    onComposerPopoverOpen?.();
  };

  const handleToggleActions = () => {
    if (actionsOpen) {
      setOpenMenu(null);
      return;
    }
    openActionsMenu(0);
  };

  const handleToggleModelMenu = () => {
    if (modelMenuOpen) {
      setOpenMenu(null);
      return;
    }
    openModelDropdown();
  };

  const toggleAgentTool = (toolId: string) => {
    if (onToggleTool) {
      onToggleTool(toolId);
      return;
    }
    setLocalEnabledTools((prev) =>
      prev.includes(toolId) ? prev.filter((id) => id !== toolId) : [...prev, toolId]
    );
  };

  const toggleConnectedApp = (appId: string) => {
    if (onToggleApp) {
      onToggleApp(appId);
      return;
    }
    setLocalConnectedApps((prev) =>
      prev.includes(appId) ? prev.filter((id) => id !== appId) : [...prev, appId]
    );
  };

  const toggleApprovalMode = () => {
    if (onToggleApproval) {
      onToggleApproval();
      return;
    }
    setLocalApprovalMode((prev) => !prev);
  };

  const showCharCounter = totalCharCount >= 1600 || isOverBudget;

  return (
    <div className={`beta-composer-dock${variant === "start" ? " is-start" : ""}`}>
      {variant === "dock" && (
        <div className="beta-agent-strip" role="note">
          <Sparkles size={13} className="beta-agent-strip-icon" aria-hidden="true" />
          <span className="beta-agent-strip-name">에이전트</span>
          <span className="beta-agent-strip-desc">
            {isMock
              ? "요청을 분석해 단계별로 처리합니다 · 로컬 시뮬레이션"
              : "요청을 분석해 단계별로 처리합니다"}
          </span>
        </div>
      )}

      <form
        ref={formRef}
        className={`beta-composer-form${isStreaming ? " is-streaming" : ""}${variant === "start" ? " is-start" : ""}`}
        onSubmit={handleFormSubmit}
      >
        {/* Slash command listbox (viewport-aware top/bottom placement + maxHeight, B8) */}
        <AnimatePresence>
          {slashOpen && (
            <motion.div
              key="slash-commands"
              initial={
                reduce
                  ? { opacity: 0 }
                  : { opacity: 0, y: slashLayout.placement === "bottom" ? -6 : 6, scale: 0.98 }
              }
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={
                reduce
                  ? { opacity: 0, transition: { duration: 0 } }
                  : {
                      opacity: 0,
                      y: slashLayout.placement === "bottom" ? -4 : 4,
                      scale: 0.98,
                      transition: SLASH_LIST_OUT,
                    }
              }
              transition={reduce ? { duration: 0 } : SLASH_LIST_IN}
              style={{
                transformOrigin: slashLayout.placement === "bottom" ? "top left" : "bottom left",
              }}
              className={`beta-slash-popover${slashLayout.placement === "bottom" ? " is-bottom" : ""}`}
            >
              <div
                ref={slashListRef}
                id={slashListId}
                role="listbox"
                aria-label="슬래시 명령"
                className="beta-slash-list"
                style={{ maxHeight: `${slashLayout.maxHeight}px` }}
              >
                {slashMatches.map((command, index) => {
                  const active = index === slashActiveIndex;
                  const CmdIcon = command.icon;
                  return (
                    <button
                      key={command.value}
                      id={slashOptionId(command.value)}
                      type="button"
                      role="option"
                      aria-selected={active}
                      tabIndex={-1}
                      className={`beta-slash-option${active ? " is-active" : ""}`}
                      onPointerMove={() => {
                        if (active) return;
                        setSlashGlide(true);
                        setSlashCursor({ id: command.value, query: slashQuery });
                      }}
                      onPointerDown={(event) => event.preventDefault()}
                      onClick={() => pickSlashCommand(command)}
                    >
                      {active && (
                        <motion.span
                          aria-hidden="true"
                          layoutId={`${baseId}-slash-highlight`}
                          transition={reduce || !slashGlide ? { duration: 0 } : SPRING_LAYOUT}
                          className="beta-menu-highlight"
                        />
                      )}
                      <span className="beta-slash-icon" aria-hidden="true">
                        <CmdIcon size={15} />
                      </span>
                      <span className="beta-slash-label">{command.label}</span>
                      <span className="beta-slash-desc">{command.description}</span>
                      <span className="beta-slash-code">/{command.value}</span>
                    </button>
                  );
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Attached context chips */}
        {attachedChips.length > 0 && (
          <div className="beta-composer-chips" role="list" aria-label="첨부된 컨텍스트">
            {attachedChips.map((chip) => (
              <span key={chip.id} role="listitem" className="beta-composer-chip">
                <span className="beta-composer-chip-label">{chip.label}</span>
                <button
                  type="button"
                  className="beta-composer-chip-remove"
                  aria-label={`${chip.label} 제거`}
                  disabled={isStreaming}
                  onClick={() => removeChip(chip.id)}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Shared wrapper keeps mirror and textarea matched 1:1 */}
        <div className="beta-composer-input-wrap">
          <div
            ref={measurementRef}
            aria-hidden="true"
            className="beta-composer-textarea-mirror"
          >
            {`${value.length > 0 ? value : activeModel.placeholder}\u200b`}
          </div>

          <textarea
            ref={textareaRef}
            rows={MIN_ROWS}
            value={value}
            aria-label="AI 채팅 메시지 입력"
            aria-autocomplete="list"
            aria-controls={slashOpen ? slashListId : undefined}
            aria-activedescendant={activeCommand ? slashOptionId(activeCommand.value) : undefined}
            aria-describedby={budgetNotice ? budgetNoticeId : undefined}
            placeholder={activeModel.placeholder}
            className="beta-composer-textarea"
            onFocus={() => {
              setTextareaFocused(true);
              setOpenMenu(null);
              onComposerPopoverOpen?.();
            }}
            onBlur={() => {
              setTextareaFocused(false);
            }}
            onPaste={(e) => {
              const rawText = e.clipboardData?.getData("text/plain") ?? "";
              if (!rawText) return;
              const normalized = normalizeLineEndings(rawText);
              const el = e.currentTarget;
              const projectedText = projectTextInsertion(
                value,
                el.selectionStart,
                el.selectionEnd,
                normalized
              );
              const projectedTotal = computeComposerCharCount(projectedText, attachedChips);
              if (projectedTotal > BETA_CHAT_MAX_LENGTH) {
                e.preventDefault();
                const overBy = projectedTotal - BETA_CHAT_MAX_LENGTH;
                setBudgetNotice(
                  `첨부 컨텍스트를 포함해 2,000자 제한을 ${overBy.toLocaleString()}자 초과해 붙여넣기를 취소했어요.`
                );
              }
            }}
            onChange={(e) => {
              const nextValue = e.target.value;
              const nativeInput = e.nativeEvent as InputEvent;
              const isComposingNow = Boolean(composingRef.current || nativeInput?.isComposing);

              if (!isComposingNow) {
                const projected = computeComposerCharCount(nextValue, attachedChips);
                if (projected > BETA_CHAT_MAX_LENGTH && nextValue.length > value.length) {
                  const overBy = projected - BETA_CHAT_MAX_LENGTH;
                  setBudgetNotice(
                    `첨부 컨텍스트를 포함해 최대 2,000자까지 입력할 수 있어요. (${overBy.toLocaleString()}자 초과)`
                  );
                  return;
                }
                setBudgetNotice(null);
              }

              setTextareaFocused(true);
              setOpenMenu(null);
              onComposerPopoverOpen?.();
              onValueChange(nextValue);
              setCaret(e.target.selectionStart ?? nextValue.length);
              if (dismissedAt !== -1) {
                setDismissedAt(-1);
              }
            }}
            onSelect={(e) => {
              setCaret(e.currentTarget.selectionStart ?? value.length);
            }}
            onClick={(e) => {
              setCaret(e.currentTarget.selectionStart ?? value.length);
            }}
            onKeyUp={(e) => {
              setCaret(e.currentTarget.selectionStart ?? value.length);
            }}
            onKeyDown={handleKeyDown}
            onCompositionStart={(e) => {
              composingRef.current = true;
              preCompositionSnapshotRef.current = {
                value,
                selectionStart: e.currentTarget.selectionStart ?? value.length,
                selectionEnd: e.currentTarget.selectionEnd ?? value.length,
              };
            }}
            onCompositionEnd={(e) => {
              composingRef.current = false;
              const finalValue = e.currentTarget.value;
              const snapshot = preCompositionSnapshotRef.current;
              preCompositionSnapshotRef.current = null;
              const projectedTotal = computeComposerCharCount(finalValue, attachedChips);

              if (projectedTotal > BETA_CHAT_MAX_LENGTH && snapshot) {
                const overBy = projectedTotal - BETA_CHAT_MAX_LENGTH;
                onValueChange(snapshot.value);
                setCaret(snapshot.selectionStart);
                setBudgetNotice(
                  `첨부 컨텍스트를 포함해 최대 2,000자까지 입력할 수 있어요. (${overBy.toLocaleString()}자 초과)`
                );
                requestAnimationFrame(() => {
                  const el = textareaRef.current;
                  if (!el) return;
                  try {
                    el.setSelectionRange(snapshot.selectionStart, snapshot.selectionEnd);
                  } catch {
                    /* ignore */
                  }
                });
                return;
              }

              setBudgetNotice(null);
              setCaret(e.currentTarget.selectionStart ?? finalValue.length);
            }}
          />
        </div>

        {budgetNotice && (
          <p
            id={budgetNoticeId}
            role="status"
            aria-live="polite"
            className="beta-budget-notice"
          >
            {budgetNotice}
          </p>
        )}

        <div className="beta-composer-bar">
          <div className="beta-composer-left">
            {/* Left `+` action menu trigger & popover */}
            <div className="beta-composer-menu-anchor">
              <button
                ref={plusTriggerRef}
                type="button"
                className={`beta-plus-btn${actionsOpen ? " is-open" : ""}`}
                aria-label="프롬프트에 추가"
                title="프롬프트에 추가"
                aria-haspopup="menu"
                aria-expanded={actionsOpen}
                aria-controls={actionsOpen ? actionsMenuId : undefined}
                data-state={actionsOpen ? "open" : "closed"}
                disabled={isStreaming}
                onClick={handleToggleActions}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                    event.preventDefault();
                    if (!actionsOpen) {
                      // Pass -1 on ArrowUp so focusMenuItems wraps to the true last unified menu item (Non-blocking #2).
                      openActionsMenu(event.key === "ArrowUp" ? -1 : 0);
                    }
                  }
                }}
              >
                <motion.span
                  aria-hidden="true"
                  className="beta-plus-icon"
                  animate={{ rotate: actionsOpen ? 45 : 0 }}
                  transition={reduce ? { duration: 0 } : SPRING_SWAP}
                >
                  <Plus size={16} strokeWidth={2.2} />
                </motion.span>
              </button>

              <AnimatePresence>
                {actionsOpen && (
                  <motion.div
                    ref={actionsMenuRef}
                    id={actionsMenuId}
                    role="menu"
                    aria-label="프롬프트 추가 작업"
                    className={`beta-composer-menu beta-actions-menu${menuLayout.placement === "bottom" ? " is-bottom" : ""}`}
                    initial={
                      reduce
                        ? { opacity: 0 }
                        : { opacity: 0, y: menuLayout.placement === "bottom" ? -6 : 6, scale: 0.97 }
                    }
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={
                      reduce
                        ? { opacity: 0, transition: MENU_OUT }
                        : {
                            opacity: 0,
                            y: menuLayout.placement === "bottom" ? -4 : 4,
                            scale: 0.97,
                            transition: MENU_OUT,
                          }
                    }
                    transition={MENU_IN}
                    style={{
                      transformOrigin: menuLayout.placement === "bottom" ? "top left" : "bottom left",
                      maxHeight: `${menuLayout.maxHeight}px`,
                    }}
                    onKeyDown={(event) =>
                      handleMenuListKeyDown(
                        event,
                        actionsMenuRef,
                        plusTriggerRef,
                        '[role="menuitem"], [role="menuitemcheckbox"]',
                        setActionsGlide
                      )
                    }
                  >
                    <div className="beta-menu-section-label" role="presentation">
                      컨텍스트 · 템플릿
                    </div>
                    {PROMPT_ACTIONS.map((action) => {
                      const ActionIcon = action.icon;
                      const isChipActive = Boolean(
                        action.chipId && attachedChips.some((c) => c.id === action.chipId)
                      );
                      const highlighted = actionsHoverId === action.value;
                      return (
                        <button
                          key={action.value}
                          type="button"
                          role="menuitem"
                          tabIndex={-1}
                          className={`beta-menu-item beta-action-item${isChipActive ? " is-selected" : ""}`}
                          onPointerMove={() => {
                            if (actionsHoverId !== action.value) {
                              setActionsGlide(true);
                              setActionsHoverId(action.value);
                            }
                          }}
                          onFocus={() => setActionsHoverId(action.value)}
                          onClick={() => handleSelectAction(action.value)}
                        >
                          {highlighted && (
                            <motion.span
                              aria-hidden="true"
                              layoutId={`${baseId}-actions-highlight`}
                              transition={reduce || !actionsGlide ? { duration: 0 } : SPRING_LAYOUT}
                              className="beta-menu-highlight"
                            />
                          )}
                          <span className="beta-menu-item-icon" aria-hidden="true">
                            <ActionIcon size={15} />
                          </span>
                          <span className="beta-menu-item-copy">
                            <span className="beta-menu-item-label">{action.label}</span>
                            <span className="beta-menu-item-desc">{action.description}</span>
                          </span>
                          {isChipActive && (
                            <span className="beta-menu-item-check" aria-hidden="true">
                              <Check size={14} />
                            </span>
                          )}
                        </button>
                      );
                    })}

                    <div className="beta-menu-divider" role="separator" />
                    <div className="beta-menu-section-label" role="presentation">
                      작업 도구 ({enabledTools.length}/{AGENT_TRAY_TOOLS.length})
                    </div>
                    {AGENT_TRAY_TOOLS.map((tool) => {
                      const Icon = tool.icon;
                      const checked = enabledTools.includes(tool.id);
                      return (
                        <button
                          key={tool.id}
                          type="button"
                          role="menuitemcheckbox"
                          aria-checked={checked}
                          tabIndex={-1}
                          className={`beta-menu-item${checked ? " is-selected" : ""}`}
                          onClick={() => toggleAgentTool(tool.id)}
                        >
                          <span className="beta-menu-item-icon" aria-hidden="true">
                            <Icon size={15} />
                          </span>
                          <span className="beta-menu-item-copy">
                            <span className="beta-menu-item-label">{tool.label}</span>
                            <span className="beta-menu-item-desc">{tool.description}</span>
                          </span>
                          <span className="beta-menu-item-check" aria-hidden="true">
                            {checked ? <Check size={14} /> : null}
                          </span>
                        </button>
                      );
                    })}

                    <div className="beta-menu-divider" role="separator" />
                    <div className="beta-menu-section-label" role="presentation">
                      연결 앱 ({connectedApps.length}/{AGENT_CONNECTED_APPS.length})
                    </div>
                    {AGENT_CONNECTED_APPS.map((app) => {
                      const Icon = app.icon;
                      const checked = connectedApps.includes(app.id);
                      return (
                        <button
                          key={app.id}
                          type="button"
                          role="menuitemcheckbox"
                          aria-checked={checked}
                          tabIndex={-1}
                          className={`beta-menu-item${checked ? " is-selected" : ""}`}
                          onClick={() => toggleConnectedApp(app.id)}
                        >
                          <span className={`beta-tray-app-badge is-${app.tone} is-on`} aria-hidden="true">
                            <Icon size={12} />
                          </span>
                          <span className="beta-menu-item-copy">
                            <span className="beta-menu-item-label">{app.label}</span>
                            <span className="beta-menu-item-desc">{app.description}</span>
                          </span>
                          <span className="beta-menu-item-check" aria-hidden="true">
                            {checked ? <Check size={14} /> : null}
                          </span>
                        </button>
                      );
                    })}

                    <div className="beta-menu-divider" role="separator" />
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={approvalMode}
                      tabIndex={-1}
                      className={`beta-menu-item${approvalMode ? " is-selected" : ""}`}
                      onClick={toggleApprovalMode}
                    >
                      <span className="beta-menu-item-icon" aria-hidden="true">
                        <Hand size={15} />
                      </span>
                      <span className="beta-menu-item-copy">
                        <span className="beta-menu-item-label">승인 요청</span>
                        <span className="beta-menu-item-desc">
                          도구·변경 작업 실행 전 사용자 확인을 요청
                        </span>
                      </span>
                      <span className="beta-menu-item-check" aria-hidden="true">
                        {approvalMode ? <Check size={14} /> : null}
                      </span>
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Approval guard toggle (agent-chat 1:1 left placement next to `+`) */}
            <button
              type="button"
              className={`beta-approval-pill${approvalMode ? " is-active" : ""}`}
              aria-pressed={approvalMode}
              disabled={isStreaming}
              title="실행 전 확인 단계 포함"
              onClick={toggleApprovalMode}
            >
              <Hand size={13} aria-hidden="true" />
              <span>승인 요청</span>
            </button>
          </div>

          <div className="beta-composer-right">
            {showCharCounter && (
              <span
                className={`beta-char-count${isOverBudget ? " is-over" : ""}`}
                aria-live="off"
              >
                {`${totalCharCount.toLocaleString()} / ${BETA_CHAT_MAX_LENGTH.toLocaleString()}`}
              </span>
            )}

            {/* Universal Model Selector dropdown (agent-chat 1:1 right placement before Send) */}
            <div className="beta-composer-menu-anchor">
              <button
                ref={modelTriggerRef}
                type="button"
                className={`beta-mode-trigger${modelMenuOpen ? " is-open" : ""}`}
                aria-label="모델 선택"
                aria-haspopup="menu"
                aria-expanded={modelMenuOpen}
                aria-controls={modelMenuOpen ? modelMenuId : undefined}
                data-state={modelMenuOpen ? "open" : "closed"}
                disabled={isStreaming}
                onClick={handleToggleModelMenu}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                    event.preventDefault();
                    if (!modelMenuOpen) {
                      const idx =
                        event.key === "ArrowUp"
                          ? AGENT_MODELS.length - 1
                          : Math.max(0, AGENT_MODELS.findIndex((m) => m.id === activeModel.id));
                      openModelDropdown(idx);
                    }
                  }
                }}
              >
                <span className="beta-mode-trigger-label">{activeModel.shortLabel}</span>
                <motion.span
                  aria-hidden="true"
                  className="beta-mode-trigger-chevron"
                  animate={{ rotate: modelMenuOpen ? 180 : 0 }}
                  transition={reduce ? { duration: 0 } : SPRING_SWAP}
                >
                  <ChevronDown size={13} />
                </motion.span>
              </button>

              <AnimatePresence>
                {modelMenuOpen && (
                  <motion.div
                    ref={modelMenuRef}
                    id={modelMenuId}
                    role="menu"
                    aria-label="에이전트 모델 선택"
                    className={`beta-composer-menu beta-mode-menu is-right${menuLayout.placement === "bottom" ? " is-bottom" : ""}`}
                    initial={
                      reduce
                        ? { opacity: 0 }
                        : { opacity: 0, y: menuLayout.placement === "bottom" ? -6 : 6, scale: 0.97 }
                    }
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={
                      reduce
                        ? { opacity: 0, transition: MENU_OUT }
                        : {
                            opacity: 0,
                            y: menuLayout.placement === "bottom" ? -4 : 4,
                            scale: 0.97,
                            transition: MENU_OUT,
                          }
                    }
                    transition={MENU_IN}
                    style={{
                      transformOrigin: menuLayout.placement === "bottom" ? "top right" : "bottom right",
                      maxHeight: `${menuLayout.maxHeight}px`,
                    }}
                    onKeyDown={(event) =>
                      handleMenuListKeyDown(
                        event,
                        modelMenuRef,
                        modelTriggerRef,
                        '[role="menuitemradio"]',
                        setModelGlide
                      )
                    }
                  >
                    {AGENT_MODELS.map((option) => {
                      const OptionIcon = option.icon;
                      const selected = option.id === activeModel.id;
                      const highlighted = modelHoverId === option.id;
                      return (
                        <button
                          key={option.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={selected}
                          tabIndex={-1}
                          className={`beta-menu-item beta-mode-menu-item${selected ? " is-selected" : ""}`}
                          onPointerMove={() => {
                            if (modelHoverId !== option.id) {
                              setModelGlide(true);
                              setModelHoverId(option.id);
                            }
                          }}
                          onFocus={() => setModelHoverId(option.id)}
                          onClick={() => handleSelectModel(option)}
                        >
                          {highlighted && (
                            <motion.span
                              aria-hidden="true"
                              layoutId={`${baseId}-model-highlight`}
                              transition={reduce || !modelGlide ? { duration: 0 } : SPRING_LAYOUT}
                              className="beta-menu-highlight"
                            />
                          )}
                          <span className="beta-menu-item-icon" aria-hidden="true">
                            <OptionIcon size={15} />
                          </span>
                          <span className="beta-menu-item-copy">
                            <span className="beta-menu-item-label">{option.label}</span>
                            <span className="beta-menu-item-desc">{option.description}</span>
                          </span>
                          <span className="beta-menu-item-check" aria-hidden="true">
                            {selected ? <Check size={14} /> : null}
                          </span>
                        </button>
                      );
                    })}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <span className="beta-send-slot">
              <button
                type={isStreaming ? "button" : "submit"}
                className={`beta-send-btn${isStreaming ? " is-stop" : ""}`}
                aria-label={isStreaming ? "응답 중단" : "메시지 전송"}
                title={isStreaming ? "응답 중단" : "메시지 전송"}
                disabled={!isStreaming && !canSend}
                onClick={isStreaming ? handleStopClick : undefined}
              >
                <AnimatePresence initial={false} mode="popLayout">
                  <motion.span
                    key={isStreaming ? "stop" : "send"}
                    initial={
                      reduce
                        ? { opacity: 1 }
                        : { opacity: 0, y: 3, scale: 0.8, filter: "blur(2px)" }
                    }
                    animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
                    exit={
                      reduce
                        ? { opacity: 0 }
                        : { opacity: 0, y: -3, scale: 0.8, filter: "blur(2px)" }
                    }
                    transition={reduce ? { duration: 0 } : SPRING_SWAP}
                    className="beta-send-icon"
                  >
                    {isStreaming ? (
                      <Square size={11} fill="currentColor" />
                    ) : (
                      <ArrowUp size={16} strokeWidth={2.4} />
                    )}
                  </motion.span>
                </AnimatePresence>
              </button>

              {isStreaming && (
                <motion.svg
                  aria-hidden="true"
                  viewBox="0 0 42 42"
                  className="beta-send-orbit"
                  animate={reduce ? undefined : { rotate: 360 }}
                  transition={
                    reduce
                      ? { duration: 0 }
                      : { duration: 1.2, ease: "linear", repeat: Infinity }
                  }
                >
                  <circle
                    cx="21"
                    cy="21"
                    r="19.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeDasharray="34 90"
                  />
                </motion.svg>
              )}
            </span>
          </div>
        </div>
      </form>
    </div>
  );
}
