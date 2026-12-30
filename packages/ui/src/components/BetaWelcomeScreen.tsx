import React from "react";
import {
  BarChart3,
  BookOpen,
  Code2,
  FileText,
  Globe,
  ListTodo,
  Terminal,
} from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { EASE_OUT, SPRING_PRESS } from "../tokens/motionTokens";
import type { AgentModelId } from "../transport/types";

export interface BetaSuggestionItem {
  id: string;
  category: string;
  label: string;
  prompt: string;
  recommendedModel?: AgentModelId;
  icon: typeof ListTodo;
}

export const BETA_STARTER_SUGGESTIONS: readonly BetaSuggestionItem[] = [
  {
    id: "task-plan",
    category: "계획 · 분석",
    label: "작업 계획 및 일정 분석",
    prompt: "신규 서비스 런칭 전 체크리스트와 단계별 실행 계획을 세워 주세요.",
    icon: ListTodo,
  },
  {
    id: "code-review",
    category: "코드 · 리뷰",
    label: "타입 안전한 코드 작성",
    prompt: "재시도(backoff)와 타임아웃을 지원하는 TypeScript fetch 클라이언트를 작성하고 리뷰해 주세요.",
    icon: Code2,
  },
  {
    id: "tool-diagnose",
    category: "도구 · 진단",
    label: "빌드 및 성능 진단",
    prompt: "프론트엔드 번들 크기와 API 응답 지연을 점검하고 최적화 우선순위를 진단해 주세요.",
    icon: Terminal,
  },
  {
    id: "research-cite",
    category: "조사 · 요약",
    label: "아키텍처 비교 조사",
    prompt: "SSE와 WebSocket의 장단점을 비교하고 실시간 AI 스트리밍에 적합한 구조를 출처와 함께 요약해 주세요.",
    icon: Globe,
  },
  {
    id: "doc-summary",
    category: "문서 · 정리",
    label: "핵심 문서 요약",
    prompt: "긴 기술 제안서를 의사결정용 핵심 3줄과 다음 실행 항목으로 간결하게 요약해 주세요.",
    icon: FileText,
  },
  {
    id: "deep-analysis",
    category: "심층 · 리서치",
    label: "심층 구조 분석",
    prompt: "대규모 웹 앱의 상태 관리와 코드 스플리팅 전략을 비교 분석하고 체크리스트를 만들어 주세요.",
    recommendedModel: "deep",
    icon: BookOpen,
  },
  {
    id: "data-metrics",
    category: "데이터 · 지표",
    label: "지표 시각화 설계",
    prompt: "API 지연 지표와 번들 크기 추이를 모니터링하기 위한 핵심 대시보드 지표 구성을 제안해 주세요.",
    icon: BarChart3,
  },
];

export interface BetaWelcomeHeroProps {
  model: AgentModelId;
  isMock?: boolean;
  title?: string;
}

export function BetaWelcomeHero({
  isMock = false,
  title = "무엇을 함께 해결할까요?",
}: BetaWelcomeHeroProps) {
  return (
    <div className="beta-welcome-hero">
      <h2>{title}</h2>
      {isMock && (
        <p className="beta-welcome-subtitle">
          로컬 시뮬레이션 · 실제 AI API 미연결
        </p>
      )}
    </div>
  );
}

export interface BetaWelcomeSuggestionsProps {
  disabled?: boolean;
  suggestions?: readonly BetaSuggestionItem[];
  onSelectSuggestion: (item: BetaSuggestionItem) => void;
}

export function BetaWelcomeSuggestions({
  disabled = false,
  suggestions = BETA_STARTER_SUGGESTIONS,
  onSelectSuggestion,
}: BetaWelcomeSuggestionsProps) {
  const reduce = useReducedMotion() ?? false;

  return (
    <div className="beta-suggestion-chips" role="group" aria-label="추천 작업 프롬프트">
      {suggestions.map((item, index) => {
        const Icon = item.icon;
        return (
          <motion.button
            key={item.id}
            type="button"
            disabled={disabled}
            className="beta-suggestion-chip"
            title={item.prompt}
            onClick={() => onSelectSuggestion(item)}
            initial={reduce ? { opacity: 1 } : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            whileTap={reduce ? undefined : { scale: 0.98 }}
            transition={
              reduce
                ? { duration: 0 }
                : {
                    opacity: { duration: 0.2, delay: index * 0.03, ease: EASE_OUT },
                    y: { duration: 0.2, delay: index * 0.03, ease: EASE_OUT },
                    scale: SPRING_PRESS,
                  }
            }
          >
            <span className="beta-suggestion-chip-icon" aria-hidden="true">
              <Icon size={14} strokeWidth={1.75} />
            </span>
            <span className="beta-suggestion-chip-label">{item.label}</span>
          </motion.button>
        );
      })}
    </div>
  );
}

export interface BetaWelcomeScreenProps {
  model: AgentModelId;
  isMock?: boolean;
  disabled?: boolean;
  composerSlot?: React.ReactNode;
  onSelectSuggestion: (item: BetaSuggestionItem) => void;
}

export function BetaWelcomeScreen({
  model,
  isMock = false,
  disabled = false,
  composerSlot,
  onSelectSuggestion,
}: BetaWelcomeScreenProps) {
  return (
    <div className="beta-welcome">
      <BetaWelcomeHero model={model} isMock={isMock} />
      {composerSlot && <div className="beta-welcome-composer-slot">{composerSlot}</div>}
      <BetaWelcomeSuggestions disabled={disabled} onSelectSuggestion={onSelectSuggestion} />
    </div>
  );
}
