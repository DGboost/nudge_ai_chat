# nudge_ai_chat (`@nudge-ai/chat-ui`)

외부 웹 서비스에 **React 컴포넌트** 또는 **독립 3단 워크스페이스 셸 / iframe** 형태로 손쉽게 임베드할 수 있는 AI 에이전트 채팅 UI 패키지 및 데모 워크스페이스입니다.

- **패키지명**: `@nudge-ai/chat-ui` (`packages/ui`)
- **데모/호스트 임베드 앱**: `apps/demo` (Vite + React 18)
- **의존성 원칙**: React 18+ peerDependency + 최소 런타임(`lucide-react`, `motion`, `react-markdown`, `remark-gfm`), **MUI / axios / zustand / react-router 의존성 0개**.
- **CSS 스코프 격리**: 모든 스타일을 `.ai-chat-root` 하위에 격리하여 호스트 앱 CSS와 충돌하지 않습니다.

## 주요 기능

- **임베드 가능한 채팅 컴포넌트 (`<AiChat />`)**: `userId`, `transport`, `storage`, `theme`, `labels`, `locale`, `suggestions`, `onSessionChange`, `onError` props 기반.
- **3단 통합 워크스페이스 셸 (`<AiChatShell />`)**: 좌측 최근 대화 사이드바(접힘 시 로고 호버/포커스 펼치기 버튼 전환 + 모바일 오프캔버스 드로어), 중앙 `<AiChat />`, 우측 `<WorkAreaPanel />` 멀티탭(코드/계획/도구 아티팩트, 터미널/노트/체크리스트/예산 시트).
- **표준 HTTP SSE Transport (`createHttpSseTransport`)**: 외부 HTTP 라이브러리 없이 Web `fetch` + `ReadableStream` 기반 SSE 스트리밍(`status`, `reasoning`, `plan`, `tool`, `code`, `token`, `sources`, `done`, `error`), 멀티바이트 UTF-8 청크 분할 대응, HTTP 401 1회 토큰 갱신 재시도, `AbortSignal` 즉시 취소 지원.
- **로컬 시뮬레이션 Transport (`mockAiChatTransport`)**: 백엔드 없이도 즉시 UI/UX와 스트리밍·도구·코드·승인 흐름을 검증 가능.
- **교체 가능한 세션 저장소 (`SessionStorageAdapter`)**: 기본 `localStorage`(`createLocalStorageSessionAdapter`) 및 메모리 어댑터(`createMemorySessionAdapter`), 커스텀 원격 저장소 주입 지원.
- **접근성 및 모션 품질**: `@beui/agent-progress` (MIT) 3×3 WAAPI 매트릭스 + 100ms `tabular-nums` 타이머, `prefers-reduced-motion` 대응, 사용자 질문 전용 스크롤 탐색 레일(`MessageScroller`), Light/Dark WCAG AA 대비.

## 워크스페이스 구조

```text
nudge_ai_chat/
├── README.md
├── THIRD_PARTY_LICENSES.txt      # @beui/agent-progress (MIT) 서드파티 라이선스 전문
├── package.json                  # npm workspaces (packages/ui, apps/demo)
├── docs/
│   └── integration-react.md      # 호스트 서비스 연동 상세 가이드
├── packages/
│   └── ui/                       # @nudge-ai/chat-ui (ESM + CJS + .d.ts + styles.css)
└── apps/
    └── demo/                     # 독립 실행 및 호스트 임베드 검증 데모 앱
```

## 빠른 시작

```bash
npm install
npm run build
npm run dev
```

브라우저에서 `http://localhost:4173`을 열면 상단 컨트롤 바에서 아래 조합을 바로 테스트할 수 있습니다.
- **레이아웃**: `3단 셸 (AiChatShell)` ↔ `호스트 임베드 (AiChat)`
- **Transport**: `Mock` ↔ `HTTP SSE` (`?sseUrl=http://127.0.0.1:4174` 쿼리 지정 가능)
- **테마**: `Light` ↔ `Dark`
- **임베드 전용 모드**: `?embed=1` 쿼리를 붙이면 상단 컨트롤 바가 숨겨져 iframe 임베드 화면으로 동작합니다.

## 기본 사용 예시

### 1) 단독 채팅 컴포넌트 임베드 (`<AiChat />`)

```tsx
import { AiChat, createHttpSseTransport } from "@nudge-ai/chat-ui";
import "@nudge-ai/chat-ui/styles.css";

const transport = createHttpSseTransport({
  baseUrl: "/api/ai-chat",
  endpointPath: "/chat/stream",
  getAuthToken: () => localStorage.getItem("access_token"),
  onUnauthorized: async () => {
    const res = await fetch("/api/auth/refresh", { method: "POST" });
    if (!res.ok) return null;
    const data = (await res.json()) as { accessToken?: string };
    return data.accessToken ?? null;
  },
});

export function HostAiPanel({ userId }: { userId: string }) {
  return (
    <div style={{ height: "640px", border: "1px solid #e5e7eb", borderRadius: 12, overflow: "hidden" }}>
      <AiChat userId={userId} transport={transport} theme="light" />
    </div>
  );
}
```

### 2) 3단 워크스페이스 셸 통합 (`<AiChatShell />`)

```tsx
import { AiChatShell, mockAiChatTransport } from "@nudge-ai/chat-ui";
import "@nudge-ai/chat-ui/styles.css";

export function WorkspacePage({ userId }: { userId: string }) {
  return (
    <div style={{ width: "100vw", height: "100vh" }}>
      <AiChatShell
        userId={userId}
        transport={mockAiChatTransport}
        brandMark="A"
        brandName="AI Workspace"
        theme="system"
      />
    </div>
  );
}
```

자세한 연동 패턴(커스텀 SSE 이벤트 매핑, 인증 브리지, iframe 임베드, CSS 토큰 오버라이드)은 [docs/integration-react.md](./docs/integration-react.md)를 참고하세요.

## 스크립트 (테스트 · 타입검사 · 린트 · 빌드)

```bash
npm run typecheck        # TypeScript 정적 타입 검사 (클린 체크아웃에서도 선행 실행 가능)
npm run lint             # ESLint (--max-warnings=0)
npm test                 # Jest 단위·통합·회귀 테스트
npm run build            # packages/ui (ESM/CJS/d.ts/CSS) + apps/demo 프로덕션 빌드
npm run licenses:generate # dist/index.cjs.map 기준 서드파티 라이선스 전문 자동 생성
npm run test:exports     # npm pack tarball 기반 CJS/ESM/NodeNext TS/SSR 경고 0/라이선스 검증
npm run preview          # 빌드된 데모 앱 로컬 미리보기 (:4173)
```

## 서드파티 라이선스 고지

이 저장소는 `@beui/agent-progress` (MIT License, Copyright (c) 2026 Saurabh Chauhan)의 패턴·구현과 CommonJS 빌드에 인라인된 마크다운·유틸리티 전이 의존성(MIT, ISC 등)을 포함합니다. 모든 인라인 의존성의 실제 저작권 및 허가문 전문은 [THIRD_PARTY_LICENSES.txt](./THIRD_PARTY_LICENSES.txt), `packages/ui/THIRD_PARTY_LICENSES.txt`, `apps/demo/public/THIRD_PARTY_LICENSES.txt`에 바이트 단위로 동일하게 보존되어 있습니다.
