import type {
  AgentCitation,
  AgentCodeBlockData,
  AgentModelId,
  AgentStreamOptions,
  AgentTaskPlan,
  AgentToolResultData,
  AiChatStreamRequest,
  AiChatTransport,
} from "./types";

export interface MockTransportConfig {
  /** Delay before each reasoning step transitions. */
  stepDelayMs?: number;
  /** Delay between streamed text chunks. */
  tokenDelayMs?: number;
  /** Approximate characters per streamed chunk. */
  chunkSize?: number;
}

interface MockScenario {
  statusText: string;
  steps: Array<{ id: string; label: string; detail: string }>;
  plan?: AgentTaskPlan;
  tools?: AgentToolResultData[];
  codeBlocks?: AgentCodeBlockData[];
  sources?: AgentCitation[];
  answer: string;
  /** When true, approval checkpoint stays in-progress and held follow-up plan items stay pending. */
  holdExecutionForApproval?: boolean;
}

const STREAMING_SOURCES: AgentCitation[] = [
  {
    id: "src-mdn-sse",
    title: "MDN Web Docs — Server-sent events",
    section: "EventSource & HTTP/2 단방향 스트리밍",
    domain: "developer.mozilla.org",
    href: "https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events",
    snippet: "표준 HTTP 연결을 통해 서버에서 클라이언트로 텍스트 이벤트 스트림을 자동 재연결하며 푸시합니다.",
  },
  {
    id: "src-rfc-websocket",
    title: "RFC 6455 — The WebSocket Protocol",
    section: "전이중(Full-duplex) 양방향 프레임 전송",
    domain: "datatracker.ietf.org",
    href: "https://datatracker.ietf.org/doc/html/rfc6455",
    snippet: "단일 TCP 연결 위에서 낮은 오버헤드로 양방향 실시간 메시지 교환을 지원합니다.",
  },
  {
    id: "src-fetch-streams",
    title: "WHATWG Streams Standard",
    section: "ReadableStream & AbortController 취소 패턴",
    domain: "streams.spec.whatwg.org",
    href: "https://streams.spec.whatwg.org/",
    snippet: "POST 본문과 커스텀 인증 헤더를 유지하면서 점진적 청크 파싱과 즉시 중단을 제어합니다.",
  },
];

const ARCHITECTURE_SOURCES: AgentCitation[] = [
  {
    id: "src-web-vitals",
    title: "web.dev — Core Web Vitals & Code Splitting",
    section: "초기 번들 축소 및 지연 로딩 전략",
    domain: "web.dev",
    href: "https://web.dev/articles/reduce-javascript-payloads-with-code-splitting",
    snippet: "라우트 단위 동적 import로 초기 TTI와 메인 스레드 블로킹 시간을 크게 단축할 수 있습니다.",
  },
  {
    id: "src-react-perf",
    title: "React Docs — Performance & Transitions",
    section: "렌더 격리 및 비동기 상태 전이",
    domain: "react.dev",
    href: "https://react.dev/reference/react/useTransition",
    snippet: "긴급 입력 업데이트와 비긴급 리스트 렌더링을 분리해 체감 응답성을 유지합니다.",
  },
];

// Non-blocking #9: non-retryable 4xx errors throw a distinct error type and are never retried.
// Highlighted lines correspond to actual meaningful code lines (17: timeout controller, 24: 4xx non-retryable throw, 37: exponential backoff).
const FETCH_CLIENT_CODE = `export interface RetryFetchOptions extends RequestInit {
  retries?: number;
  timeoutMs?: number;
  baseDelayMs?: number;
}

class NonRetryableHttpError extends Error {}

export async function fetchWithRetry<T>(
  url: string,
  options: RetryFetchOptions = {}
): Promise<T> {
  const { retries = 3, timeoutMs = 8000, baseDelayMs = 250, ...init } = options;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, { ...init, signal: controller.signal });
      if (!response.ok) {
        const retryable = response.status >= 500 || response.status === 429;
        if (!retryable) {
          throw new NonRetryableHttpError(\`HTTP \${response.status}: \${response.statusText}\`);
        }
        if (attempt === retries) {
          throw new Error(\`HTTP \${response.status}: \${response.statusText}\`);
        }
      } else {
        return (await response.json()) as T;
      }
    } catch (error) {
      if (error instanceof NonRetryableHttpError || attempt === retries) throw error;
    } finally {
      clearTimeout(timer);
    }

    const jitter = Math.round(Math.random() * 120);
    await new Promise((r) => setTimeout(r, baseDelayMs * 2 ** attempt + jitter));
  }

  throw new Error("Unreachable retry loop exit");
}`;

const DIAGNOSTIC_TERMINAL_OUTPUT = `# [로컬 시뮬레이션 예시 출력 — 실제 빌드/네트워크 실행 결과가 아닙니다]
$ npm run build -- --stats && node scripts/check-budget.mjs
✔ Compiled successfully in 14.2s (sample)

Bundle Breakdown (gzip, simulated):
  main.8f4c12.js          148.4 kB  (budget: 180 kB)  OK
  vendor-charts.31a9.js    92.1 kB  (lazy loaded)     OK
  agent-chat.a90e.js       34.6 kB  (lazy loaded)     OK

API P95 Latency Probe (simulated 10 samples):
  GET  /api/sessions       42 ms    200 OK
  POST /api/agent/stream   118 ms   TTFB (target < 250 ms)
  WARN /api/search/index   684 ms   (> 400 ms threshold — cache recommended)`;

const DIAGNOSTIC_REQUEST_OUTPUT = `{
  "mode": "simulation_example",
  "service": "edge-gateway (sample)",
  "p50_ms": 58,
  "p95_ms": 684,
  "bottleneck": "/api/search/index",
  "recommendation": [
    "Add 60s stale-while-revalidate cache header",
    "Split heavy icon & syntax modules via dynamic import"
  ]
}`;

const LAUNCH_PLAN: AgentTaskPlan = {
  title: "실행 계획",
  items: [
    { id: "p1", title: "핵심 요구사항 및 범위 확정", status: "completed", detail: "D-14" },
    { id: "p2", title: "API 계약 · 에러 복구 및 인증 경로 검증", status: "completed", detail: "D-10" },
    { id: "p3", title: "접근성(WCAG AA) · 반응형 · 성능 부하 점검", status: "completed", detail: "D-5" },
    { id: "p4", title: "관측성(로그·알림·롤백 플래그) 최종 리허설", status: "completed", detail: "D-1" },
  ],
};

const DIAGNOSTIC_PLAN: AgentTaskPlan = {
  title: "진단 및 최적화 체크리스트",
  items: [
    { id: "d1", title: "프로덕션 번들 크기 및 청크 분리 현황 측정", status: "completed", detail: "275 kB" },
    { id: "d2", title: "주요 API 엔드포인트 P95 지연 프로파일링", status: "completed", detail: "3 endpoints" },
    { id: "d3", title: "병목 구간 우선순위 및 실행 패치 정리", status: "completed", detail: "P0~P2" },
  ],
};

function extractPromptParts(rawPrompt: string): {
  contextTags: string[];
  userBody: string;
} {
  const trimmed = rawPrompt.trim();
  const lines = trimmed.split("\n");
  const firstLine = lines[0] ?? "";
  const tagMatches = firstLine.match(/\[컨텍스트:[^\]]+\]/g);

  if (tagMatches && firstLine.replace(/\[컨텍스트:[^\]]+\]/g, "").trim() === "") {
    const userBody = lines.slice(1).join("\n").trim();
    const contextTags = tagMatches.map((tag) =>
      tag.replace(/^\[컨텍스트:\s*/, "").replace(/\]$/, "").trim()
    );
    return { contextTags, userBody: userBody || trimmed };
  }

  return { contextTags: [], userBody: trimmed };
}

function buildBaseScenario(
  userBody: string,
  historyCount: number,
  hasCompactedSummary: boolean
): MockScenario {
  const normalized = userBody.trim();
  const lower = normalized.toLowerCase();

  // 1. Diagnostics / Tool Execution scenario
  if (/(진단|번들|성능|지연|로그|빌드|도구|프로파일|최적화|latency|bundle|debug)/.test(lower)) {
    return {
      statusText: "진단 시뮬레이션 도구를 실행하고 병목 지표를 분석하고 있어요…",
      steps: [
        { id: "intent", label: "진단 범위 파악", detail: "번들 크기 · API 지연 · 병목 탐지" },
        { id: "exec", label: "프로덕션 번들 크기 및 API P95 응답 지연 진단 시뮬레이션 실행", detail: "샘플 build stats + P95 latency probe" },
        { id: "synthesize", label: "우선순위 리포트 작성", detail: "영향도 기반 P0~P2 정리" },
      ],
      plan: DIAGNOSTIC_PLAN,
      tools: [
        {
          id: "tool-bundle-check",
          tool: "terminal.sim",
          title: "번들 예산 및 API 지연 진단 (시뮬레이션 예시)",
          kind: "terminal",
          status: "success",
          meta: "예시 · exit 0",
          language: "bash",
          output: DIAGNOSTIC_TERMINAL_OUTPUT,
        },
        {
          id: "tool-trace-json",
          tool: "metrics.sim",
          title: "게이트웨이 P95 병목 요약 (시뮬레이션 예시)",
          kind: "request",
          status: "success",
          meta: "예시 · 200 OK",
          language: "json",
          output: DIAGNOSTIC_REQUEST_OUTPUT,
        },
      ],
      sources: ARCHITECTURE_SOURCES,
      answer: [
        "### 프론트엔드 번들 및 API 지연 진단 결과 (시뮬레이션 예시)",
        "",
        "로컬 시뮬레이션 진단 로그 기준으로 **초기 번들 예산은 정상**(148.4 kB gzip)이나, `/api/search/index` 엔드포인트의 P95 지연(`684ms`)이 기준치(`400ms`)를 초과하는 시나리오입니다.",
        "",
        "| 우선순위 | 대상 | 시뮬레이션 상태 | 권장 조치 |",
        "| --- | --- | --- | --- |",
        "| **P0** | `/api/search/index` | P95 `684ms` | 60초 `stale-while-revalidate` 캐시 및 응답 필드 슬림화 |",
        "| **P1** | 차트·에디터 청크 | 92.1 kB | 뷰 진입 시점 `React.lazy` 프리페치 유지 |",
        "| **P2** | 스트리밍 TTFB | `118ms` | 현재 기준 충족 — keep-alive 커넥션 모니터링 |",
        "",
        "실제 프로젝트 메트릭을 연결하면 동일한 형식으로 실시간 진단 리포트를 확인할 수 있습니다.",
      ].join("\n"),
    };
  }

  // 2. Code writing / review scenario
  if (/(코드|typescript|fetch|클라이언트|리뷰|함수|리팩터|api|code|review|backoff|타입)/.test(lower)) {
    return {
      statusText: "타입 안전한 구현과 리뷰 포인트를 정리하고 있어요…",
      steps: [
        { id: "intent", label: "요구사항 및 인터페이스 설계", detail: "재시도(backoff) · 타임아웃 · AbortSignal" },
        { id: "draft", label: "구현 코드 생성", detail: "src/lib/fetchWithRetry.ts 작성" },
        { id: "review", label: "에지 케이스 및 안정성 리뷰", detail: "4xx 즉시 실패 · 지터 · 타이머 해제 검증" },
      ],
      codeBlocks: [
        {
          id: "code-fetch-retry",
          filename: "src/lib/fetchWithRetry.ts",
          language: "typescript",
          code: FETCH_CLIENT_CODE,
          status: "complete",
          highlightLines: [17, 24, 33],
        },
      ],
      answer: [
        "### 타입 안전한 재시도 `fetch` 클라이언트 및 리뷰 포인트",
        "",
        "지수 백오프(exponential backoff)와 지터(jitter), 요청별 타임아웃(`AbortController`)을 안전하게 결합한 구현입니다.",
        "",
        "#### 핵심 설계 및 리뷰 체크포인트",
        "1. **비재시도 오류 즉시 전파**: `400`/`401`/`404` 같은 `4xx` 클라이언트 오류는 `NonRetryableHttpError`로 구분해 `catch`에서 재시도 없이 즉시 rethrow합니다.",
        "2. **타이머 누수 방지**: `finally` 블록에서 `clearTimeout(timer)`를 항상 실행해 미완료 타이머가 메모리에 남지 않게 합니다.",
        "3. **지터 추가**: 동시 재시도 폭주(thundering herd)를 완화하기 위해 백오프 간격에 짧은 무작위 지연을 더했습니다.",
        "",
        "사용 예시:",
        "",
        "```typescript",
        "const profile = await fetchWithRetry<{ id: string; name: string }>(\"/api/me\", {",
        "  retries: 2,",
        "  timeoutMs: 5000,",
        "});",
        "```",
        "",
        "외부 호출자의 `AbortSignal`과 병합(`AbortSignal.any`)하는 확장이나 단위 테스트 코드도 이어서 추가할 수 있습니다.",
      ].join("\n"),
    };
  }

  // 3. Research / Comparison / Citations scenario
  if (/(조사|비교|sse|websocket|스트리밍|아키텍처|출처|근거|research|compare|문서)/.test(lower)) {
    return {
      statusText: "기술 문서를 비교하고 참고 출처를 정리하고 있어요…",
      steps: [
        { id: "intent", label: "비교 기준 도출", detail: "전송 방향 · 프록시 호환 · 재연결 · 취소" },
        { id: "search", label: "표준 스펙 및 문서 대조", detail: "MDN SSE · RFC 6455 · WHATWG Streams" },
        { id: "compose", label: "권장 아키텍처 요약", detail: "비교표 및 출처 링크 첨부" },
      ],
      sources: STREAMING_SOURCES,
      answer: [
        "### 실시간 AI 스트리밍 구조 비교: SSE vs WebSocket",
        "",
        "단방향 토큰 스트리밍이 중심인 AI 에이전트 채팅에서는 **HTTP 기반 `fetch` + SSE** 방식이 운영 단순성과 호환성 면에서 유리합니다.",
        "",
        "| 비교 항목 | SSE (`fetch` + `ReadableStream`) | WebSocket (RFC 6455) |",
        "| --- | --- | --- |",
        "| **통신 방향** | 서버 → 클라이언트 단방향 스트림 | 양방향 전이중(Full-duplex) |",
        "| **인증 · 방화벽** | 표준 HTTP 헤더 · 프록시 친화적 | 업그레이드 핸드셰이크 필요 |",
        "| **중단 제어** | `AbortController`로 즉시 스트림 중단 | 커스텀 cancel 프레임 프로토콜 필요 |",
        "| **적합한 워크로드** | LLM 토큰·도구 이벤트 스트리밍 | 음성·협업 편집·초저지연 양방향 게임 |",
        "",
        "#### 권장 패턴",
        "- 요청 본문(대화 이력·모델 선택)과 `Authorization` 헤더를 그대로 전달할 수 있는 **`POST` + `text/event-stream`** 조합을 권장합니다.",
        "- 아래 **참고 출처**를 펼치면 관련 표준 문서 링크를 바로 확인할 수 있습니다.",
      ].join("\n"),
    };
  }

  // 4. Planning / Checklist / Refactoring scenario
  if (/(계획|체크리스트|런칭|로드맵|일정|분석|단계|plan|roadmap|checklist|리팩터링)/.test(lower)) {
    return {
      statusText: "단계별 실행 계획과 리스크 체크리스트를 구성하고 있어요…",
      steps: [
        { id: "intent", label: "목표 및 제약 조건 분석", detail: "일정·품질·롤백 기준 구조화" },
        { id: "plan", label: "마일스톤 및 작업 항목 분해", detail: "4단계 실행 계획 생성" },
        { id: "compose", label: "우선순위 및 검증 기준 정리", detail: "담당 항목·완료 조건 명시" },
      ],
      plan: LAUNCH_PLAN,
      answer: [
        "### 신규 서비스 런칭 전 단계별 실행 계획",
        "",
        "릴리스 리스크를 줄이기 위해 **범위 고정 → 계약 검증 → 품질 게이트 → 관측성 리허설** 4단계로 구성했습니다.",
        "",
        "1. **D-14 · 범위 및 Go/No-Go 기준 고정**",
        "   - 핵심 사용자 시나리오(Happy Path + 오류 복구)와 필수 성능 예산을 문서화합니다.",
        "2. **D-10 · API 계약 및 장애 격리 점검**",
        "   - 타임아웃, 재시도 정책, 인증 만료 시 안전한 폴백을 통합 테스트로 검증합니다.",
        "3. **D-5 · 접근성 · 반응형 · 부하 검증**",
        "   - WCAG AA 명도 대비, 모바일 `320px` 레이아웃, 피크 트래픽 기준 지연 시간을 확인합니다.",
        "4. **D-1 · 점진적 배포 및 롤백 리허설**",
        "   - 피처 플래그 기반 카나리(5% → 25% → 100%) 전환 절차와 즉시 롤백 커맨드를 리허설합니다.",
        "",
        "특정 서비스 도메인이나 목표 배포일을 알려주시면 담당자별 일정표로 구체화해 드리겠습니다.",
      ].join("\n"),
    };
  }

  // 5. Summarize scenario
  if (/(요약|정리|핵심|summarize|tldr|간결)/.test(lower)) {
    return {
      statusText: "핵심 내용을 구조화해 간결하게 요약하고 있어요…",
      steps: [
        { id: "intent", label: "핵심 주제 추출", detail: "요약 대상 및 우선순위 식별" },
        { id: "compose", label: "구조화 요약 생성", detail: "핵심 3줄 + 실행 항목 정리" },
      ],
      answer: [
        `### 핵심 요약: "${normalized.slice(0, 44)}${normalized.length > 44 ? "…" : ""}"`,
        "",
        "- **핵심 결론**: 불필요한 단계를 줄이고 가장 영향도가 큰 실행 항목부터 순차 검증하는 접근이 가장 효율적입니다.",
        "- **주요 고려사항**: 입력 검증, 오류 복구 경로, 그리고 사용자 피드백 지표를 함께 설계해야 재작업을 줄일 수 있습니다.",
        "- **다음 액션**: 원문 텍스트나 문서를 붙여넣어 주시면 목적(의사결정/공유/체크리스트)에 맞춰 3~5개 항목으로 압축해 드립니다.",
      ].join("\n"),
    };
  }

  // 5b. Simple greeting / short conversational ping (e.g. "hi", "안녕")
  if (/^(hi|hello|hey|안녕|안녕하세요|반가워|반갑습니다|하이|ㅎㅇ|헬로)[!.?~\s]*$/i.test(normalized)) {
    return {
      statusText: "인사를 확인하고 있어요…",
      steps: [{ id: "intent", label: "간단한 인사 확인", detail: "대화 시작 응답 구성" }],
      answer: [
        "안녕하세요! 무엇을 함께 진행할까요?",
        "",
        "원하시는 작업을 편하게 입력하거나 `/plan`, `/code`, `/review`, `/research`, `/summarize` 명령으로 바로 시작할 수 있습니다.",
      ].join("\n"),
    };
  }

  // 6. Universal fallback scenario
  const followUpNote = hasCompactedSummary
    ? "압축된 이전 대화 요약과 최근 활성 맥락을 이어서 답변을 구성했습니다."
    : historyCount > 0
      ? `이전 대화(${Math.ceil(historyCount / 2)}턴)의 맥락을 이어서 답변을 구성했습니다.`
      : "요청하신 주제를 실행 가능한 구조로 정리했습니다.";

  return {
    statusText: "메시지 맥락을 살피고 있어요…",
    steps: [
      { id: "intent", label: "메시지 내용 확인 중", detail: "핵심 목표 및 출력 형식 판단" },
      {
        id: "context",
        label: hasCompactedSummary
          ? "이전 요약과 최근 대화 맥락 검토"
          : historyCount > 0
            ? "이전 대화 맥락과 요구사항 검토"
            : "현재 작업 맥락과 요구사항 검토",
        detail: hasCompactedSummary
          ? `압축 요약 + 활성 메시지 ${Math.max(0, historyCount - 1)}건 반영`
          : historyCount > 0
            ? `이전 메시지 ${historyCount}건 반영`
            : "핵심 요구사항 구조화",
      },
      { id: "compose", label: "우선순위와 진행 방향 정리", detail: "단계별 제안 및 다음 액션 정리" },
    ],
    answer: [
      `"${normalized.slice(0, 50)}${normalized.length > 50 ? "…" : ""}"에 대해 바로 이어서 진행할 수 있는 방향을 정리해 드릴게요.`,
      "",
      `1. **목표와 맥락 구체화** — ${followUpNote}`,
      "2. **실행 가능한 단위로 분해** — 필요한 산출물(계획, 코드, 비교표, 요약)을 알려주시면 단계별로 바로 작성해 드립니다.",
      "3. **빠른 명령 활용** — `/plan`, `/code`, `/review`, `/research`, `/summarize` 명령으로 원하는 형식을 바로 지정할 수 있습니다.",
      "",
      "이 중 어떤 방향으로 초안을 만들어 드릴까요?",
    ].join("\n"),
  };
}

function applyContextAndModel(
  base: MockScenario,
  model: AgentModelId,
  contextTags: string[]
): MockScenario {
  const scenario: MockScenario = {
    ...base,
    steps: base.steps.map((s) => ({ ...s })),
    plan: base.plan
      ? { ...base.plan, items: base.plan.items.map((item) => ({ ...item })) }
      : undefined,
    tools: base.tools ? base.tools.map((t) => ({ ...t })) : undefined,
    codeBlocks: base.codeBlocks ? base.codeBlocks.map((c) => ({ ...c })) : undefined,
    sources: base.sources ? [...base.sources] : undefined,
  };

  if (contextTags.length > 0 && scenario.steps.length > 0) {
    const tagSummary = contextTags.join(" · ");
    const targetIdx = Math.min(1, scenario.steps.length - 1);
    scenario.steps[targetIdx] = {
      ...scenario.steps[targetIdx],
      detail: `${scenario.steps[targetIdx].detail} (${tagSummary})`,
    };
  }

  const wantsPlan = contextTags.some((t) => t.includes("계획"));
  const wantsCode = contextTags.some((t) => t.includes("코드"));
  const wantsSources = contextTags.some((t) => t.includes("출처"));
  const wantsConcise = contextTags.some((t) => t.includes("요약") || t.includes("간결"));

  if (wantsPlan && !scenario.plan) {
    scenario.plan = LAUNCH_PLAN;
  }
  if (wantsCode && !scenario.codeBlocks) {
    scenario.codeBlocks = [
      {
        id: "code-context-snippet",
        filename: "src/lib/fetchWithRetry.ts",
        language: "typescript",
        code: FETCH_CLIENT_CODE,
        status: "complete",
        highlightLines: [17, 24, 33],
      },
    ];
  }
  if (wantsSources && !scenario.sources) {
    scenario.sources = STREAMING_SOURCES;
  }

  if (model === "fast") {
    const lines = scenario.answer.split("\n").filter((l) => l.trim().length > 0);
    const heading = lines[0] ?? "### 빠른 응답";
    const summaryLines = lines.slice(1, 5);
    scenario.steps = scenario.steps.slice(0, 2).map((step, idx) =>
      idx === 1 ? { ...step, detail: "Fast 모델 · 핵심 요약 생성" } : step
    );
    scenario.answer = [heading, "", "**[Fast]** 핵심만 빠르게 정리했습니다.", "", ...summaryLines].join(
      "\n"
    );
  } else if (model === "deep") {
    scenario.steps.push({
      id: "verify-deep",
      label: "심층 교차 검증",
      detail: "Deep reasoning · 리스크·대안·검증 기준 보강",
    });
    if (!scenario.plan) {
      scenario.plan = DIAGNOSTIC_PLAN;
    }
    if (!scenario.tools) {
      scenario.tools = [
        {
          id: "tool-deep-verify",
          tool: "verify.sim",
          title: "제약 조건 및 리스크 교차 점검 (시뮬레이션 예시)",
          kind: "terminal",
          status: "success",
          meta: "예시 · pass",
          language: "bash",
          output: DIAGNOSTIC_TERMINAL_OUTPUT,
        },
      ];
    }
    if (!scenario.codeBlocks) {
      scenario.codeBlocks = [
        {
          id: "code-deep-ref",
          filename: "src/lib/fetchWithRetry.ts",
          language: "typescript",
          code: FETCH_CLIENT_CODE,
          status: "complete",
          highlightLines: [17, 24, 33],
        },
      ];
    }
    if (!scenario.sources) {
      scenario.sources = ARCHITECTURE_SOURCES;
    }
    scenario.answer = [
      scenario.answer,
      "",
      "#### Deep reasoning 보강 메모",
      "- **트레이드오프**: 초기 단순성과 장기 확장성 사이의 균형을 위해 인터페이스 경계를 먼저 고정하세요.",
      "- **검증 체크**: 실패 시나리오(타임아웃·중단·빈 상태)를 자동화 테스트로 고정해 회귀를 방지합니다.",
    ].join("\n");
  }

  if (wantsConcise && model !== "fast") {
    const lines = scenario.answer.split("\n").filter((l) => l.trim().length > 0);
    scenario.answer = [lines[0] ?? "### 간결 요약", "", ...lines.slice(1, 6)].join("\n");
  }

  return scenario;
}

const TOOL_DISPLAY_LABELS: Record<string, string> = {
  "web-search": "웹 검색",
  "code-runner": "코드 실행",
  "doc-builder": "문서 작성",
  "workspace-folder": "워크스페이스 폴더",
};

const APP_DISPLAY_LABELS: Record<string, string> = {
  docs: "Docs",
  sheets: "Sheets",
  github: "GitHub",
  messaging: "Team Chat",
};

function requiredTrayToolIdFor(tool: AgentToolResultData): string {
  if (
    tool.tool === "terminal.sim" ||
    tool.tool === "metrics.sim" ||
    tool.tool === "verify.sim"
  ) {
    return "code-runner";
  }
  if (tool.tool === "web.search.sim" || tool.kind === "search") {
    return "web-search";
  }
  return "code-runner";
}

function applyTrayOptions(
  scenario: MockScenario,
  options?: AgentStreamOptions
): MockScenario {
  if (!options) return scenario;

  const next: MockScenario = {
    ...scenario,
    steps: scenario.steps.map((s) => ({ ...s })),
    plan: scenario.plan
      ? { ...scenario.plan, items: scenario.plan.items.map((item) => ({ ...item })) }
      : undefined,
    tools: scenario.tools ? scenario.tools.map((t) => ({ ...t })) : undefined,
    codeBlocks: scenario.codeBlocks ? scenario.codeBlocks.map((c) => ({ ...c })) : undefined,
    sources: scenario.sources ? [...scenario.sources] : undefined,
  };

  const notes: string[] = [];

  // 1. Approval-first guard (checked BEFORE adding completed-action option memos so
  //    web-search ON + requireApproval ON and all other combinations NEVER emit
  //    execution-completed phrasing alongside approval-waiting text, C6 Blocking #1).
  if (options.requireApproval) {
    next.holdExecutionForApproval = true;
    next.statusText = "실행 전 승인 요청 확인 단계를 준비하고 있어요…";
    next.steps = [
      {
        id: "approval-gate",
        label: "실행 전 승인 요청 확인",
        detail: "승인 요청 모드 활성 · 도구/변경 실행 전 사용자 확인 대기",
      },
      {
        id: "approval-plan",
        label: "승인 대기 실행 계획 정리",
        detail: "자동 도구 실행 보류 · 승인 후 진행할 단계만 구성",
      },
    ];
    const basePlanItems = next.plan
      ? next.plan.items.map((item) => ({
          ...item,
          status: "pending" as const,
          detail: item.detail ? `${item.detail} (승인 후 실행)` : "승인 후 실행",
        }))
      : [
          {
            id: "approval-followup",
            title: "승인 후 후속 작업 및 도구 실행 진행",
            status: "pending" as const,
            detail: "승인 후 실행",
          },
        ];
    next.plan = {
      title: next.plan?.title ?? "승인 대기 실행 계획",
      items: [
        {
          id: "approval-checkpoint",
          title: "사용자 실행 승인 확인 (승인 요청 모드)",
          status: "in-progress",
          detail: "승인 대기",
        },
        ...basePlanItems,
      ],
    };
    next.tools = undefined;
    next.codeBlocks = undefined;
    next.sources = undefined;
    next.answer = [
      "### 실행 전 승인 대기 안내",
      "",
      "승인 요청 모드가 활성화되어 **자동 도구 실행 및 진단·변경 작업을 보류**하고 사용자 확인을 기다리고 있습니다.",
      "",
      `- **계획 범위**: ${next.plan.title} (승인 후 실행 예정 단계 ${basePlanItems.length}건)`,
      "- **현재 상태**: 실행 보류 · 사용자 승인 대기 중 (도구 및 진단 작업은 아직 실행되지 않았습니다)",
      "- **진행 방법**: 실행 계획을 확인하신 뒤 승인 의사를 알려주시거나, 승인 요청 모드를 해제하고 다시 요청해 주세요.",
    ].join("\n");

    if (Array.isArray(options.enabledTools)) {
      if (options.enabledTools.length === 0) {
        notes.push(
          "- **작업 도구 설정**: 모든 작업 도구가 비활성화되어 있어 승인 후에도 자동 도구 실행 없이 텍스트 분석으로 진행 예정입니다."
        );
      } else {
        const toolNames = options.enabledTools.map((id) => TOOL_DISPLAY_LABELS[id] ?? id).join(", ");
        const codeRunnerNote = !options.enabledTools.includes("code-runner")
          ? " (코드 실행 도구 비활성 · `terminal.sim`/`metrics.sim` 제외 예정)"
          : "";
        notes.push(
          `- **승인 후 실행 예정 도구**: 활성 도구(${toolNames}) 기준으로 승인 확인 후 진행 예정입니다.${codeRunnerNote}`
        );
      }
    }

    if (Array.isArray(options.connectedApps)) {
      if (options.connectedApps.length > 0) {
        const appNames = options.connectedApps.map((id) => APP_DISPLAY_LABELS[id] ?? id).join(", ");
        notes.push(`- **승인 후 참조 예정 앱**: ${appNames} 연동 컨텍스트를 승인 후 함께 반영할 예정입니다.`);
      } else {
        notes.push(
          "- **승인 후 참조 범위**: 연결된 외부 앱이 해제되어 승인 후 워크스페이스 로컬 맥락만 사용할 예정입니다."
        );
      }
    }

    notes.push(
      "- **승인 요청 안내**: 승인 요청 모드가 켜져 있어 자동 도구 실행을 보류했습니다. 진행을 원하시면 승인 후 다시 요청해 주세요."
    );

    next.answer = [next.answer, "", "#### 실행 옵션 반영 상태", ...notes].join("\n");
    return next;
  }

  // 2. Agent tools toggle reflection: strictly gate each tool by its required tool ID.
  if (Array.isArray(options.enabledTools)) {
    const enabledSet = new Set(options.enabledTools);
    if (enabledSet.size === 0) {
      next.tools = undefined;
      next.steps = next.steps.map((step) =>
        step.id === "exec" || step.id === "verify-deep"
          ? { ...step, label: `${step.label} (도구 비활성)`, detail: "작업 도구 꺼짐 · 정적 분석으로 대체" }
          : step
      );
      notes.push("- **작업 도구 상태**: 모든 작업 도구가 비활성화되어 도구 실행을 생략하고 텍스트 분석 기준으로 응답했습니다.");
    } else {
      const toolNames = options.enabledTools.map((id) => TOOL_DISPLAY_LABELS[id] ?? id).join(", ");
      if (next.steps.length > 0) {
        next.steps[0] = {
          ...next.steps[0],
          detail: `${next.steps[0].detail} · 활성 도구: ${toolNames}`,
        };
      }

      if (next.tools && next.tools.length > 0) {
        const originalCount = next.tools.length;
        const allowedTools = next.tools.filter((tool) => enabledSet.has(requiredTrayToolIdFor(tool)));
        const skippedCodeTools = originalCount > allowedTools.length && !enabledSet.has("code-runner");

        if (skippedCodeTools) {
          next.steps = next.steps.map((step) =>
            step.id === "exec" || step.id === "verify-deep"
              ? {
                  ...step,
                  label: `${step.label} (코드 실행 제외)`,
                  detail: `코드 실행 도구 비활성 · 활성 도구(${toolNames}) 기준 분석`,
                }
              : step
          );
          if (enabledSet.has("web-search")) {
            allowedTools.push({
              id: "tool-web-search",
              tool: "web.search.sim",
              title: "공개 문서 및 성능 벤치마크 웹 검색 (시뮬레이션 예시)",
              kind: "search",
              status: "success",
              meta: "예시 · 3건 참조",
              language: "text",
              output: [
                "[web.search.sim] query: frontend bundle budget & API P95 optimization",
                "1. Web Vitals & Core Performance Budgets — web.dev",
                "2. HTTP stale-while-revalidate Caching Guide — MDN",
                "3. Code Splitting with React.lazy — react.dev",
              ].join("\n"),
            });
          }
          notes.push(
            `- **작업 도구 제한**: 코드 실행(code-runner) 도구가 꺼져 있어 \`terminal.sim\`/\`metrics.sim\` 실행을 생략하고 활성 도구(${toolNames}) 기준으로 분석했습니다.`
          );
        }

        next.tools = allowedTools.length > 0 ? allowedTools : undefined;
      }

      if (!enabledSet.has("web-search") && next.sources) {
        next.sources = next.sources.map((src) => ({
          ...src,
          section: src.section ? `${src.section} (내부 캐시)` : "내부 캐시",
        }));
      }
    }
  }

  // 3. Connected apps toggle reflection: surface active/inactive connected apps in metadata & answer.
  if (Array.isArray(options.connectedApps)) {
    if (options.connectedApps.length > 0) {
      const appNames = options.connectedApps.map((id) => APP_DISPLAY_LABELS[id] ?? id).join(", ");
      notes.push(`- **연결 앱 컨텍스트**: ${appNames} 연동 상태를 반영했습니다.`);
      if (next.tools) {
        next.tools = next.tools.map((tool) => ({
          ...tool,
          meta: tool.meta ? `${tool.meta} · 앱: ${appNames}` : `앱: ${appNames}`,
        }));
      }
    } else {
      notes.push("- **연결 앱 컨텍스트**: 연결된 외부 앱이 해제되어 워크스페이스 로컬 맥락만 사용했습니다.");
    }
  }

  if (notes.length > 0) {
    next.answer = [
      next.answer,
      "",
      "#### 실행 옵션 반영 상태",
      ...notes,
    ].join("\n");
  }

  return next;
}

function splitIntoChunks(text: string, chunkSize: number): string[] {
  const safeSize = Math.max(1, chunkSize);
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += safeSize) {
    chunks.push(text.slice(i, i + safeSize));
  }
  return chunks;
}

function waitAbortable(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  if (ms <= 0) return Promise.resolve(true);
  return new Promise((resolve) => {
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve(false);
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(!signal.aborted);
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export function createMockAiChatTransport(config: MockTransportConfig = {}): AiChatTransport {
  const baseStepDelay = config.stepDelayMs ?? 700;
  const baseTokenDelay = config.tokenDelayMs ?? 14;
  const baseChunkSize = config.chunkSize ?? 8;

  return {
    id: "mock-agent-stream-v2",
    isMock: true,
    async streamReply({
      model,
      prompt,
      history,
      compactedSummary,
      options,
      signal,
      onEvent,
    }: AiChatStreamRequest): Promise<void> {
      const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
      const speedMultiplier = model === "fast" ? 0.55 : model === "deep" ? 1.2 : 1;
      const stepDelayMs = Math.round(baseStepDelay * speedMultiplier);
      const tokenDelayMs = Math.round(baseTokenDelay * speedMultiplier);
      const chunkSize = model === "fast" ? Math.round(baseChunkSize * 1.6) : baseChunkSize;

      const { contextTags, userBody } = extractPromptParts(prompt);
      const baseScenario = buildBaseScenario(userBody, history.length, Boolean(compactedSummary));
      const scenario = applyTrayOptions(
        applyContextAndModel(baseScenario, model, contextTags),
        options
      );

      if (signal.aborted) return;
      onEvent({ type: "status", status: scenario.statusText });

      if (scenario.plan) {
        onEvent({
          type: "plan",
          plan: {
            title: scenario.plan.title,
            items: scenario.plan.items.map((item, idx) => ({
              ...item,
              status: idx === 0 ? "in-progress" : "pending",
            })),
          },
        });
      }

      for (let i = 0; i < scenario.steps.length; i += 1) {
        const step = scenario.steps[i];
        const isLastStep = i === scenario.steps.length - 1;
        if (signal.aborted) return;
        onEvent({ type: "reasoning", step: { ...step, status: "active" } });

        if (i === 1 && scenario.tools && scenario.tools.length > 0) {
          for (const tool of scenario.tools) {
            if (signal.aborted) return;
            onEvent({
              type: "tool",
              tool: { ...tool, status: "running", output: "실행 중…" },
            });
            const okTool = await waitAbortable(Math.round(stepDelayMs * 0.65), signal);
            if (!okTool || signal.aborted) return;
            onEvent({ type: "tool", tool });
          }
        }

        const ok = await waitAbortable(stepDelayMs, signal);
        if (!ok || signal.aborted) return;

        // Keep the final reasoning step active during code/token streaming so the
        // pulsing blue pixel and active-step shimmer stay alive until `done`.
        if (!isLastStep) {
          onEvent({ type: "reasoning", step: { ...step, status: "complete" } });
        }

        if (scenario.plan) {
          if (scenario.holdExecutionForApproval) {
            // Never auto-complete the approval checkpoint or held follow-up tasks without user approval.
            onEvent({
              type: "plan",
              plan: {
                title: scenario.plan.title,
                items: scenario.plan.items.map((item, idx) => ({
                  ...item,
                  status: idx === 0 ? "in-progress" : "pending",
                })),
              },
            });
          } else {
            const completedUpTo = Math.min(
              scenario.plan.items.length,
              Math.ceil(((i + 1) / scenario.steps.length) * scenario.plan.items.length)
            );
            onEvent({
              type: "plan",
              plan: {
                title: scenario.plan.title,
                items: scenario.plan.items.map((item, idx) => ({
                  ...item,
                  status:
                    idx < completedUpTo
                      ? "completed"
                      : idx === completedUpTo
                        ? "in-progress"
                        : "pending",
                })),
              },
            });
          }
        }
      }

      if (signal.aborted) return;

      if (scenario.codeBlocks && scenario.codeBlocks.length > 0) {
        for (const block of scenario.codeBlocks) {
          if (signal.aborted) return;
          onEvent({ type: "code", block: { ...block, status: "streaming" } });
          const okCode = await waitAbortable(Math.round(stepDelayMs * 0.45), signal);
          if (!okCode || signal.aborted) return;
          onEvent({ type: "code", block: { ...block, status: "complete" } });
        }
      }

      if (scenario.sources && scenario.sources.length > 0) {
        onEvent({ type: "sources", sources: scenario.sources });
      }

      onEvent({ type: "status", status: "응답을 작성하고 있어요…" });

      const chunks = splitIntoChunks(scenario.answer, chunkSize);
      for (const chunk of chunks) {
        if (signal.aborted) return;
        onEvent({ type: "token", content: chunk });
        const ok = await waitAbortable(tokenDelayMs, signal);
        if (!ok || signal.aborted) return;
      }

      if (signal.aborted) return;
      if (scenario.holdExecutionForApproval && scenario.plan) {
        // Settle the approval checkpoint to `pending` (awaiting user approval) before `done`
        // so reload restoration preserves `complete` + `pending` items instead of downgrading to `interrupted`/`cancelled`.
        onEvent({
          type: "plan",
          plan: {
            title: scenario.plan.title,
            items: scenario.plan.items.map((item) => ({
              ...item,
              status: "pending",
            })),
          },
        });
      }
      const endedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
      onEvent({
        type: "done",
        durationMs: Math.max(100, Math.round(endedAt - startedAt)),
        awaitingApproval: Boolean(scenario.holdExecutionForApproval),
      });
    },
  };
}

export const mockAiChatTransport: AiChatTransport = createMockAiChatTransport();
