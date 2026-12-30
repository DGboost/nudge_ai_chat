import type {
  BudgetRow,
  ChecklistItem,
  SuggestedArtifactItem,
  WorkAreaToolItem,
} from "./workAreaTypes";

export const MAX_BUDGET_WEEKLY = 1_000_000_000;
export const MAX_BUDGET_WEEKS = 10_000;

export const WORK_AREA_TOOLS: readonly WorkAreaToolItem[] = [
  {
    id: "tool-terminal",
    title: "터미널",
    description: "명령 실행 및 빠른 계산·진단 샌드박스",
    tabKind: "tool-terminal",
    tabTitle: "terminal",
    keywords: ["terminal", "터미널", "cli", "shell", "진단", "계산"],
  },
  {
    id: "tool-notes",
    title: "노트",
    description: "작업 중 아이디어를 기록하는 스크래치패드",
    tabKind: "tool-notes",
    tabTitle: "quick-notes.md",
    keywords: ["notes", "노트", "메모", "스크래치패드", "문서"],
  },
  {
    id: "tool-checklist",
    title: "체크리스트",
    description: "실행 항목을 추적하는 인터랙티브 체크리스트",
    tabKind: "checklist",
    tabTitle: "launch-checklist.md",
    keywords: ["checklist", "체크리스트", "할일", "todo", "계획"],
  },
];

export const SUGGESTED_ARTIFACTS: readonly SuggestedArtifactItem[] = [
  {
    id: "suggested-naming-guide",
    badge: "N",
    badgeTone: "neutral",
    title: "Design tokens – naming guide",
    source: "docs.workspace · 가이드",
    tabKind: "naming-guide",
    tabTitle: "naming-guide.md",
    keywords: ["design", "tokens", "naming", "guide", "네이밍", "가이드", "토큰", "디자인"],
  },
  {
    id: "suggested-launch-checklist",
    badge: "L",
    badgeTone: "blue",
    title: "Launch Checklist",
    source: "linear.workspace · 문서",
    tabKind: "checklist",
    tabTitle: "launch-checklist.md",
    keywords: ["launch", "checklist", "런칭", "체크리스트", "배포", "점검"],
  },
  {
    id: "suggested-launch-budget",
    badge: "S",
    badgeTone: "green",
    title: "Launch Budget",
    source: "sheets.workspace · 시트",
    tabKind: "budget-sheet",
    tabTitle: "launch-budget.csv",
    keywords: ["launch", "budget", "sheet", "csv", "예산", "시트", "수식", "합계"],
  },
];

export const INITIAL_CHECKLIST_ITEMS: readonly ChecklistItem[] = [
  { id: "chk-1", text: "핵심 요구사항 및 릴리스 범위 최종 확정", done: true },
  { id: "chk-2", text: "변경 로그(Changelog) 초안 작성 및 검토", done: true },
  { id: "chk-3", text: "온보딩 안내 및 주요 공지 일정 예약", done: false },
  { id: "chk-4", text: "접근성(WCAG AA) · 모바일 320px 반응형 확인", done: false },
  { id: "chk-5", text: "프로덕션 빌드 및 롤백 절차 리허설", done: false },
];

export const INITIAL_BUDGET_ROWS: readonly BudgetRow[] = [
  { id: "row-1", channel: "Search", weekly: 1200, weeks: 6 },
  { id: "row-2", channel: "Social", weekly: 800, weeks: 6 },
  { id: "row-3", channel: "Newsletter", weekly: 300, weeks: 4 },
  { id: "row-4", channel: "Events", weekly: 2500, weeks: 1 },
];

export interface NamingTokenEntry {
  token: string;
  light: string;
  dark: string;
  role: string;
}

export const NAMING_GUIDE_TOKENS: readonly NamingTokenEntry[] = [
  { token: "--surface-canvas", light: "#F5F5F6", dark: "#0E0E10", role: "앱 셸 외곽 배경" },
  { token: "--surface-pane", light: "#FFFFFF", dark: "#161618", role: "중앙·우측 인셋 패널" },
  { token: "--surface-subtle", light: "#F2F2F4", dark: "#1E1E22", role: "트레이·활성 필 표면" },
  { token: "--ink-primary", light: "#111214", dark: "#F3F4F6", role: "본문·제목 기본 텍스트" },
  { token: "--ink-muted", light: "#52555C", dark: "#A7ACB5", role: "보조 라벨·메타 텍스트" },
  { token: "--border-hairline", light: "rgba(0,0,0,0.08)", dark: "rgba(255,255,255,0.09)", role: "1px 패널·카드 경계선" },
];

export function sanitizeBudgetWeekly(raw: number): number {
  if (!Number.isFinite(raw) || raw < 0) return 0;
  return Math.min(raw, MAX_BUDGET_WEEKLY);
}

export function sanitizeBudgetWeeks(raw: number): number {
  if (!Number.isFinite(raw) || raw < 0) return 0;
  return Math.min(raw, MAX_BUDGET_WEEKS);
}

export function computeBudgetRowTotal(row: BudgetRow): number {
  const safeWeekly = sanitizeBudgetWeekly(row.weekly);
  const safeWeeks = sanitizeBudgetWeeks(row.weeks);
  const product = safeWeekly * safeWeeks;
  return Number.isFinite(product) ? product : 0;
}

export function computeBudgetSummary(rows: readonly BudgetRow[]): {
  totalWeekly: number;
  grandTotal: number;
} {
  let totalWeekly = 0;
  let grandTotal = 0;
  for (const row of rows) {
    const safeWeekly = sanitizeBudgetWeekly(row.weekly);
    const nextWeekly = totalWeekly + safeWeekly;
    if (Number.isFinite(nextWeekly)) totalWeekly = nextWeekly;
    const rowTotal = computeBudgetRowTotal(row);
    const nextGrand = grandTotal + rowTotal;
    if (Number.isFinite(nextGrand)) grandTotal = nextGrand;
  }
  return { totalWeekly, grandTotal };
}

export function formatUsd(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `$${safe.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
